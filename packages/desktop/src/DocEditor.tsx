import type { Editor } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import { articleKit, createLexer } from "./editor/markdown/links";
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
  onFocus: (id: string) => void;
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
  const [selection, setSelection] = useState<(Range & { left: number; top: number }) | null>(null);

  function updateSelection(editor: Editor) {
    const { from, to, head, empty } = editor.state.selection;
    if (empty || !live.current.editable) {
      setSelection(null);
      return;
    }
    if (editor.view.composing || session.composing()) return;
    const map = sourceIndex(editor.state.doc, live.current.markdown, editor.markdown!);
    if (!map.valid) return setSelection(null);
    const range = map.source(from, to);
    const viewport = editor.view.dom.closest(".workspace")?.getBoundingClientRect();
    const start = editor.view.coordsAtPos(from);
    const coordinates = viewport && start.top < viewport.top ? editor.view.coordsAtPos(head) : start;
    const top = viewport?.top ?? 0;
    const bottom = viewport?.bottom ?? window.innerHeight;
    setSelection(range && coordinates.bottom >= top && coordinates.top < bottom
      ? { ...range, left: Math.min(coordinates.left, window.innerWidth - 122), top: Math.max(coordinates.top - 39, top + 4) }
      : null);
  }

  const [extensions] = useState(() => [articleKit, Markdown.configure({ marked: createLexer() }), Revisions, session.extension]);
  const editor = useEditor({
    extensions,
    content: props.markdown,
    contentType: "markdown",
    editable: props.editable,
    editorProps: { attributes: { "aria-label": "Markdown 正文", spellcheck: "false", class: "article" } },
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
    editor.view.dispatch(editor.state.tr.setMeta(revisionKey, next).setMeta("addToHistory", false));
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
    const reposition = () => {
      if (editor.isFocused) updateSelection(editor);
    };
    workspace.addEventListener("scroll", reposition);
    return () => workspace.removeEventListener("scroll", reposition);
  }, [editor]);

  return <div className="editor-shell"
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
      if (id) props.onFocus(id);
    }}>
    <EditorContent editor={editor} />
    <div className="revision-outlines" ref={outlines} aria-hidden="true" />
    {selection && props.editable && <button type="button" className="selection-comment"
      style={{ left: selection.left, top: selection.top }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        props.onComment(props.humanView?.displayToBase(selection) ?? selection);
        setSelection(null);
        editor?.view.dom.blur();
        window.getSelection()?.removeAllRanges();
      }}>
      <MessageSquarePlus size={15} /> 仅批注
    </button>}
  </div>;
}
