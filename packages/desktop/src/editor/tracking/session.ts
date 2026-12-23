import { Extension, type Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { EditorState, Plugin, type Transaction } from "@tiptap/pm/state";
import type { RevisionItem } from "@aidoc-collab/shared";
import { humanWorking } from "../../revisions";
import { parseDocument } from "../markdown/source";
import { recordChange, replaceDifference, RevisionStep, track } from "./transaction";

interface Input {
  base: string;
  markdown: string;
  items: RevisionItem[];
  preview: boolean;
  editable: boolean;
  onChange: (items: RevisionItem[]) => void;
  onError: (error: unknown) => void;
}

// 仅在当前编辑器内持有状态。纯净稿和历史版本使用独立的只读 EditorState。
export function createSession(read: () => Input) {
  let saved: { state: EditorState; scroll: number } | undefined;
  let composition: EditorState | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let previousId: string | undefined;
  let raw = read().markdown;
  let items = read().items;
  const notes = new Map<string, string>();
  function publish(next: RevisionItem[]) {
    items = next;
    raw = humanWorking(read().base, items).display;
    read().onChange(items);
  }
  function commit(editor: Editor, input: Transaction, dispatch: (transaction: Transaction) => void) {
    try {
      const result = track(editor.state, input, editor.markdown!, read().base, items, previousId);
      previousId = result.id;
      dispatch(result.tr);
      publish(result.items);
    } catch (error) {
      editor.view.updateState(editor.state);
      read().onError(error);
    }
  }
  function finish(editor: Editor) {
    clearTimeout(timer);
    if (!composition || editor.isDestroyed) return;
    const initial = composition;
    const final = editor.state;
    composition = undefined;
    editor.view.updateState(initial);
    if (final.doc.eq(initial.doc)) return;
    const tr = replaceDifference(initial.tr, final.doc);
    editor.view.dispatch(tr.setMeta("aidocComposed", true));
  }
  function settle(editor: Editor) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (editor.isDestroyed || !composition) return;
      if (editor.view.composing) settle(editor);
      else finish(editor);
    }, 16);
  }
  const extension = Extension.create({
    name: "aidocTracking",
    onDestroy() { clearTimeout(timer); },
    addProseMirrorPlugins() {
      const start = () => {
        if (read().editable) composition ??= this.editor.state;
        return false;
      };
      return [new Plugin({
        props: {
          handleDOMEvents: {
            compositionstart: start,
            compositionupdate: start,
            compositionend: () => { settle(this.editor); return false; },
          },
          handlePaste(view, event) {
            const text = event.clipboardData?.getData("text/plain");
            if (!text || !read().editable || view.composing) return false;
            const normalized = text.replace(/\r\n?/gu, "\n");
            view.dispatch(view.state.tr.insertText(normalized).setMeta("aidocPaste", normalized));
            return true;
          },
        },
      })];
    },
    dispatchTransaction({ transaction, next }) {
      if (!transaction.docChanged) {
        next(transaction);
        return;
      }
      if (!read().editable) return;
      const history = transaction.steps.findLast((step) => step instanceof RevisionStep);
      if (history instanceof RevisionStep) {
        next(transaction);
        if (!transaction.getMeta("aidocExternal")) {
          previousId = undefined;
          const changes = history.after.filter((item) => item.kind !== "comment")
            .map((item) => notes.has(item.id) ? { ...item, note: notes.get(item.id)! } : item);
          publish([...changes, ...items.filter((item) => item.kind === "comment")]);
        }
        return;
      }
      if (!transaction.getMeta("aidocComposed") && (this.editor.view.composing || composition)) {
        composition ??= this.editor.state;
        next(transaction.setMeta("addToHistory", false));
        return;
      }
      commit(this.editor, transaction, next);
    },
  });

  function sync(editor: Editor) {
    if (composition || editor.view.composing) return;
    const props = read();
    const workspace = editor.view.dom.closest(".workspace");
    if (props.preview) {
      saved ??= { state: editor.state, scroll: workspace?.scrollTop ?? 0 };
      editor.view.updateState(EditorState.create({
        plugins: editor.state.plugins, doc: parseDocument(editor.markdown!, editor.state.doc, props.markdown),
      }));
      return;
    }
    if (saved) {
      editor.view.updateState(saved.state);
      if (workspace) workspace.scrollTop = saved.scroll;
      saved = undefined;
    }
    const removed = items.some(item => item.kind !== "comment" && !props.items.some(other => other.id === item.id));
    if (props.markdown !== raw || removed) {
      // 侧栏单独撤销一张卡片也应能被 ⌘Z 恢复。
      if (props.editable && !humanWorking(props.base, props.items).conflicts.length) {
        const tr = recordChange(editor.state, props.base, items, props.items, editor.markdown!);
        editor.view.dispatch(closeHistory(tr).setMeta("aidocExternal", true));
      } else {
        editor.view.updateState(EditorState.create({
          plugins: editor.state.plugins, doc: parseDocument(editor.markdown!, editor.state.doc, props.markdown),
        }));
      }
      previousId = undefined;
      raw = props.markdown;
    }
    items = props.items;
    for (const item of items) if (item.note !== undefined) notes.set(item.id, item.note);
  }
  return { extension, sync, finish, composing: () => !!composition };
}
