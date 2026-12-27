import type { Editor } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import { articleKit, createLexer } from "./editor/markdown/links";
import { commentPosition } from "./editor/rendering/comment-position";
import { sourceIndex } from "./editor/markdown/source";
import { createSession } from "./editor/tracking/session";
import { EditorContent, useEditor } from "@tiptap/react";
import { MessageSquarePlus } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { decorations, drawOutlines, revisionId, revisionKey, Revisions, type ReviewProps } from "./editor/rendering/decorations";
import type { RevisionItem } from "@aidoc-collab/shared";
import type { Range } from "./revisions";

interface Props extends ReviewProps {
  editable: boolean;
  onHover: (target: string | null) => void;
  onFocus: (id: string | null) => void;
  onSummaries: (summaries: Map<string, string>) => void;
  preview: boolean;
  onChange: (items: RevisionItem[]) => void;
  onError: (error: unknown) => void;
  finishInput: { current: (() => void) | undefined };
  onComment: (range: Range) => void;
}

export function DocEditor(props: Props) {
  const { base, markdown, items, groups, humanView, feedbackAnchors, active, linked } = props;
  const live = useRef(props);
  live.current = props;
  const [session] = useState(() => createSession(() => live.current));
  const outlines = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<ReturnType<typeof commentPosition>>(null);

  const dragging = useRef(false);
  function selectedRange(editor: Editor) {
    const { from, to, empty } = editor.state.selection;
    if (empty || !live.current.editable || dragging.current || editor.view.composing || session.composing()) return;
    const map = sourceIndex(editor.state.doc, live.current.markdown, editor.markdown!);
    if (map.canMap(from, to)) return map.source(from, to);
  }

  function updateSelection(editor: Editor) {
    const range = selectedRange(editor);
    const native = window.getSelection();
    const position = range && native?.rangeCount && editor.view.dom.contains(native.anchorNode)
      ? commentPosition(editor.view.dom, native.getRangeAt(0)) : null;
    setSelection(position);
  }

  function addComment(editor: Editor) {
    const range = selectedRange(editor);
    if (!range) return;
    const current = live.current;
    current.onComment(current.humanView?.displayToBase(range) ?? range);
    editor.commands.setTextSelection(editor.state.selection.to);
    setSelection(null);
    editor.view.dom.blur();
    window.getSelection()?.removeAllRanges();
  }

  const [extensions] = useState(() => [articleKit, Markdown.configure({ marked: createLexer() }), Revisions, session.extension]);
  const editor = useEditor({
    extensions,
    content: props.markdown,
    contentType: "markdown",
    editable: props.editable,
    editorProps: { attributes: { "aria-label": "Markdown 正文", spellcheck: "false", class: "article", tabindex: "0" } },
    onBlur() { setSelection(null); },
    onSelectionUpdate({ editor }) {
      updateSelection(editor);
    },
  }, []);

  useLayoutEffect(() => {
    if (!editor) return;
    props.finishInput.current = () => session.finish(editor);
    session.sync(editor);
    if (editor.isEditable !== props.editable) editor.setEditable(props.editable, false);
    if (!props.editable) setSelection(null);
    return () => { props.finishInput.current = undefined; };
  }, [editor, props.markdown, props.editable, props.preview, items, session]);

  useLayoutEffect(() => {
    if (!editor || session.composing() || editor.view.composing) return;
    const next = decorations(editor, { base, markdown, items, groups, humanView, feedbackAnchors, active, linked });
    editor.view.dispatch(editor.state.tr.setMeta(revisionKey, next.set).setMeta("addToHistory", false));
    live.current.onSummaries(next.summaries);
    for (const widget of editor.view.dom.querySelectorAll<HTMLElement>(".revision-widget")) {
      const id = widget.dataset.revision!;
      const hot = active === id;
      const related = !hot && linked.has(id);
      for (const element of [widget, widget.querySelector(".revision")]) {
        element?.classList.toggle("hot", hot);
        element?.classList.toggle("linked", related);
      }
    }
    const layer = outlines.current;
    if (layer) drawOutlines(layer, editor.view.dom);
  }, [editor, base, markdown, items, groups, humanView, feedbackAnchors, active, linked]);

  useLayoutEffect(() => {
    const layer = outlines.current;
    if (!editor || !layer) return;
    const observer = new ResizeObserver(() => drawOutlines(layer, editor.view.dom));
    observer.observe(editor.view.dom);
    return () => observer.disconnect();
  }, [editor]);

  useLayoutEffect(() => {
    const workspace = outlines.current?.closest(".workspace");
    if (!editor || !workspace) return;
    let frame = 0;
    const reposition = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!editor.isDestroyed && editor.view.hasFocus()) updateSelection(editor);
      });
    };
    const release = () => {
      if (!dragging.current) return;
      dragging.current = false;
      reposition();
    };
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || editor.view.composing) return;
      if (event.key === "Escape") {
        setSelection(null);
        if (live.current.editable && !editor.state.selection.empty) {
          editor.commands.setTextSelection(editor.state.selection.head);
        }
      } else if ((event.metaKey || event.ctrlKey) && event.altKey && event.code === "KeyM" && live.current.editable) {
        event.preventDefault();
        addComment(editor);
      }
    };
    const dom = editor.view.dom;
    dom.addEventListener("keydown", key, true);
    workspace.addEventListener("scroll", reposition);
    window.addEventListener("resize", reposition);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    window.addEventListener("blur", release);
    return () => {
      cancelAnimationFrame(frame);
      dom.removeEventListener("keydown", key, true);
      workspace.removeEventListener("scroll", reposition);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.removeEventListener("blur", release);
    };
  }, [editor]);

  return <div className="editor-shell"
    onPointerDown={(event) => {
      if (event.button === 0 && editor?.view.dom.contains(event.target as Node)) {
        dragging.current = true;
        setSelection(null);
      }
    }}
    onMouseOver={(event) => {
      const id = revisionId(event.target);
      if (id && id !== revisionId(event.relatedTarget)) props.onHover(id);
    }}
    onMouseOut={(event) => {
      const id = revisionId(event.target);
      if (id && id !== revisionId(event.relatedTarget)) props.onHover(null);
    }}
    onMouseDown={(event) => {
      if (event.target instanceof HTMLElement && event.target.closest(".revision-badge, .rejection-marker")) event.preventDefault();
    }}
    onClick={(event) => {
      const id = revisionId(event.target);
      if ((event.target as Element).closest(".selection-comment")) return;
      if ((event.target as Element).closest(".revision-badge") || window.getSelection()?.isCollapsed) {
        props.onFocus(id ?? null);
      }
    }}>
    <EditorContent editor={editor} />
    <div className="revision-outlines" ref={outlines} aria-hidden="true" />
    {selection && props.editable && <button type="button" className="selection-comment"
      style={{ left: selection.left, top: selection.top }}
      onMouseDown={(event) => event.preventDefault()}
      aria-label="仅批注" title="添加批注 ⌘⌥M" aria-keyshortcuts="Meta+Alt+M"
      onClick={() => editor && addComment(editor)}>
      <MessageSquarePlus size={16} />
    </button>}
  </div>;
}
