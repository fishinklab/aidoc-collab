import type { MarkdownManager } from "@tiptap/markdown";
import { closeHistory } from "@tiptap/pm/history";
import type { Node } from "@tiptap/pm/model";
import { Selection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep, Step, StepResult } from "@tiptap/pm/transform";
import type { RevisionItem } from "@aidoc-collab/shared";
import { humanWorking, type Patch } from "../../revisions";
import { conflict, revise } from "../protocol/edit";
import { parseDocument, sourceIndex, unmapped } from "../markdown/source";

// 删除时文档节点无需变动。这个可逆步骤使修订本身也参加 PM 的选区恢复和 undo/redo。
export class RevisionStep extends Step {
  constructor(readonly before: RevisionItem[], readonly after: RevisionItem[]) { super(); }
  apply(doc: Node) { return StepResult.ok(doc); }
  invert() { return new RevisionStep(this.after, this.before); }
  map() { return this; }
  toJSON() { return { stepType: "aidocRevision", before: this.before, after: this.after }; }
  static fromJSON(_: unknown, json: { before: RevisionItem[]; after: RevisionItem[] }) {
    return new RevisionStep(json.before, json.after);
  }
}
Step.jsonID("aidocRevision", RevisionStep);

export function replaceDifference(tr: Transaction, doc: Node) {
  const start = tr.doc.content.findDiffStart(doc.content);
  const end = tr.doc.content.findDiffEnd(doc.content);
  if (start !== null && end) {
    const overlap = Math.max(0, start - Math.min(end.a, end.b));
    tr.replace(start, end.a + overlap, doc.slice(start, end.b + overlap));
    if (!tr.doc.eq(doc)) throw new Error(conflict);
  }
  return tr;
}

function structuralPatch(state: EditorState, tr: Transaction, index: ReturnType<typeof sourceIndex>, manager: MarkdownManager, raw: string) {
  // 只重新序列化被格式命令替换的块，不触及前后原始 Markdown。
  const old = state.doc, next = tr.doc;
  let left = 0, a = old.childCount, b = next.childCount;
  while (left < a && left < b && old.child(left) === next.child(left)) left++;
  while (a > left && b > left && old.child(a - 1) === next.child(b - 1)) { a--; b--; }
  const first = index.blocks[left], last = index.blocks[a - 1];
  if (!first || !last || a <= left || !index.canMap(first.from, last.to)) throw new Error(unmapped);
  const original = raw.slice(first.start, last.end);
  const text = manager.serialize({ type: "doc", content: next.toJSON().content.slice(left, b) });
  let prefix = 0, suffix = 0;
  while (prefix < original.length && original[prefix] === text[prefix]) prefix++;
  while (suffix < Math.min(original.length, text.length) - prefix && original.at(-1 - suffix) === text.at(-1 - suffix)) suffix++;
  return { start: first.start + prefix, end: last.end - suffix, text: text.slice(prefix, text.length - suffix) };
}

export function transactionPatch(state: EditorState, tr: Transaction, raw: string, manager: MarkdownManager): Patch {
  const index = sourceIndex(state.doc, raw, manager);
  const step = tr.steps[0];
  const pasted = tr.getMeta("aidocPaste") as string | undefined;
  if (tr.steps.length === 1 && step instanceof ReplaceStep) {
    let { from, to } = step;
    const slice = step.slice;
    const simple = !slice.size || (!slice.openStart && !slice.openEnd && slice.content.childCount === 1 && slice.content.firstChild?.isText);
    const split = slice.openStart === 1 && slice.openEnd === 1 && slice.content.size === 4;
    if (simple || split || pasted !== undefined) {
      const selection = state.selection;
      if (!selection.empty && !slice.size && from <= selection.from && to >= selection.to) {
        ({ from, to } = selection);
      }
      const eol = raw.includes("\r\n") ? "\r\n" : "\n";
      const text = pasted ?? (split ? eol + eol : slice.content.firstChild?.text ?? "");
      const range = index.editRange(from, to, !text);
      if (from !== to && range.end < range.start) {
        // 在段首退格合并两段，删除的恰好是两段之间的分隔。
        return { start: range.end, end: range.start, text };
      }
      return { ...range, text };
    }
  }
  return structuralPatch(state, tr, index, manager, raw);
}

export function recordChange(state: EditorState, base: string, before: RevisionItem[], after: RevisionItem[],
  manager: MarkdownManager, caret?: number) {
  const view = humanWorking(base, after);
  if (view.conflicts.length) throw new Error(conflict);
  const raw = humanWorking(base, before).display;
  const doc = raw === view.display ? state.doc : parseDocument(manager, state.doc, view.display);
  const tr = replaceDifference(state.tr, doc);
  tr.step(new RevisionStep(before, after));
  if (caret !== undefined) {
    const map = sourceIndex(tr.doc, view.display, manager);
    const empty = map.blocks.find((b) => b.start === caret && b.node.isTextblock && !b.node.content.size);
    const atStart = map.blocks.some((block) => block.start === caret);
    const pos = empty ? empty.from + 1 : map.point(caret, atStart ? 1 : -1);
    tr.setSelection(Selection.near(tr.doc.resolve(pos)));
    tr.scrollIntoView();
  }
  return tr;
}

export function track(state: EditorState, input: Transaction, manager: MarkdownManager,
  base: string, items: RevisionItem[], previousId?: string) {
  const raw = humanWorking(base, items).display;
  const patch = transactionPatch(state, input, raw, manager);
  const result = revise(base, items, patch, previousId);
  const step = input.steps[0];
  const forward = !patch.text && state.selection.empty && step instanceof ReplaceStep && state.selection.from === step.from;
  const caret = forward ? result.view.spans.get(result.id)?.removed.end ?? result.caret : result.caret;
  const tr = recordChange(state, base, items, result.items, manager, caret);
  if (!state.selection.empty || result.id !== previousId) closeHistory(tr);
  return { tr, ...result };
}
