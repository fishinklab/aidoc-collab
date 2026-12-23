import { resolveQuoteAnchor } from "@aidoc-collab/shared";
import type { ReasonGroup, RevisionItem } from "@aidoc-collab/shared";

export interface Range { start: number; end: number }
export interface Patch extends Range { text: string }

export function revisionRange(markdown: string, item: RevisionItem): Range | null {
  const range = resolveQuoteAnchor(markdown, item.anchor);
  if (!range) return null;
  if (item.kind === "insert") return { start: range.end, end: range.end };
  return range;
}

export function individualHumanItems(items: RevisionItem[], groups: ReasonGroup[]) {
  const reasons = new Map(groups.filter(({ author }) => author === "human").map(({ id, reason }) => [id, reason]));
  return items.map(({ groupId, ...item }) => {
    const reason = groupId ? reasons.get(groupId) : undefined;
    const note = [...new Set([item.note, reason].filter(Boolean))].join("\n");
    return note ? { ...item, note } : item;
  });
}

function projectRange(range: Range, changes: readonly (readonly [Range, Range])[]): Range {
  function project(position: number, edge: "start" | "end") {
    let delta = 0;
    for (const [source, target] of changes) {
      if (position < source.start) break;
      if (position === source.start) {
        // A change at the edge of a selection belongs to the adjacent text.
        if (source.start !== source.end || edge === "end") return target.start;
      } else if (position < source.end) {
        return edge === "start" ? target.start : target.end;
      }
      delta = target.end - source.end;
    }
    return position + delta;
  }
  const start = project(range.start, "start");
  return { start, end: range.end > range.start ? Math.max(start, project(range.end, "end")) : start };
}

export function humanWorking(markdown: string, items: RevisionItem[]) {
  const conflicts: string[] = [];
  const changes = items.flatMap((item) => {
    if (item.kind === "comment") return [];
    const range = revisionRange(markdown, item);
    if (!range || (item.kind !== "insert" && markdown.slice(range.start, range.end) !== item.originalText)) {
      conflicts.push(item.id);
      return [];
    }
    return [{ ...range, text: item.kind === "delete" ? "" : item.proposedText, id: item.id }];
  }).sort((left, right) => left.start - right.start || left.end - right.end);
  const ranges = new Map<string, Range>();
  const forward: [Range, Range][] = [];
  // 审阅稿在每段原文之后插入提议；纯净稿才移除原文。
  const display: string[] = [];
  const additions: [Range, Range][] = [];
  const spans = new Map<string, { removed: Range; added: Range; base: Range }>();
  let shift = 0;
  const parts: string[] = [];
  let cursor = 0;
  let offset = 0;
  for (const change of changes) {
    if (change.start < cursor) {
      conflicts.push(change.id);
      continue;
    }
    const unchanged = markdown.slice(cursor, change.start);
    offset += unchanged.length;
    parts.push(unchanged, change.text);
    display.push(markdown.slice(cursor, change.end), change.text);
    const removed = { start: change.start + shift, end: change.end + shift };
    const added = { start: removed.end, end: removed.end + change.text.length };
    spans.set(change.id, { removed, added, base: { start: change.start, end: change.end } });
    if (change.text) additions.push([{ start: change.end, end: change.end }, added]);
    shift += change.text.length;
    const range = { start: offset, end: offset + change.text.length };
    ranges.set(change.id, range);
    forward.push([change, range]);
    offset += change.text.length;
    cursor = change.end;
  }
  parts.push(markdown.slice(cursor));
  display.push(markdown.slice(cursor));
  const fromDisplay = additions.map(([base, range]) => [range, base] as const);
  const backward = forward.map(([base, working]) => [working, base] as const);
  return {
    markdown: parts.join(""), ranges, conflicts, spans, display: display.join(""),
    toDisplay: (range: Range) => projectRange(range, additions),
    displayToBase: (range: Range) => projectRange(range, fromDisplay),
    toWorking: (range: Range) => projectRange(range, forward),
    toBase: (range: Range) => projectRange(range, backward),
  };
}
