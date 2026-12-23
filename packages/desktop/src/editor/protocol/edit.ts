import { createUniqueAnchor, type RevisionItem } from "@aidoc-collab/shared";
import { humanWorking, type Patch } from "../../revisions";

export const conflict = "修订与原文冲突，已保留原稿和已有理由。请核对相关修订。";

// 来自一次事务的精确源区间。只改动实际相交的提议，不按文字相似度重配 ID。
export function revise(base: string, items: RevisionItem[], edit: Patch, previousId?: string) {
  const view = humanWorking(base, items);
  if (view.conflicts.length) throw new Error(conflict);
  const { start, end, text } = edit;
  if (start < 0 || end < start || end > view.display.length) throw new Error(conflict);
  const point = start === end;
  const target = view.displayToBase(edit);
  const touched: RevisionItem[] = [];
  let prefix = "", suffix = "";
  let cleanStart = start, cleanEnd = end;
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const [id, span] of view.spans) {
    const { removed, added } = span;
    const item = byId.get(id)!;
    const cut = (pos: number) => Math.max(0, Math.min(pos, removed.end) - removed.start);
    cleanStart -= cut(start);
    cleanEnd -= cut(end);
    const inside = start < added.end && end > added.start;
    const wasDeleted = start < removed.end && end > removed.start;
    const continuation = id === previousId && !item.note &&
      (point ? start === added.end : !text && !item.proposedText && (end === removed.start || start === removed.end));
    const sameInsertion = point && !item.originalText && (start === added.start || start === added.end);
    if (!inside && !wasDeleted && !continuation && !sameInsertion) continue;
    touched.push(item);
    target.start = Math.min(target.start, span.base.start);
    target.end = Math.max(target.end, span.base.end);
    if (start > added.start) prefix += item.proposedText.slice(0, start - added.start);
    if (end < added.end) suffix += item.proposedText.slice(Math.max(0, end - added.start));
  }
  const originalText = base.slice(target.start, target.end);
  const proposedText = prefix + text + suffix;
  const next = items.filter((item) => !touched.includes(item));
  const withNote = touched.filter((item) => item.note);
  if (withNote.length > 1) throw new Error(conflict);
  const owner = withNote[0] ?? touched[0];
  const id = owner?.id ?? "human-" + crypto.randomUUID();
  if (originalText !== proposedText) {
    next.push({
      ...owner, id, author: "human", status: "pending", originalText, proposedText,
      kind: !originalText ? "insert" : proposedText ? "edit" : "delete",
      anchor: createUniqueAnchor(base, target.start, target.end),
      createdAt: owner?.createdAt ?? new Date().toISOString(),
    });
  }
  const after = humanWorking(base, next);
  const expected = view.markdown.slice(0, cleanStart) + text + view.markdown.slice(cleanEnd);
  if (after.conflicts.length || after.markdown !== expected) throw new Error(conflict);
  const span = after.spans.get(id);
  const caret = span
    ? (proposedText ? span.added.start + prefix.length + text.length : span.removed.start)
    : after.toDisplay(target).start + prefix.length + text.length;
  return { items: next, view: after, caret, id };
}
