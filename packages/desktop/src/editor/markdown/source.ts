import type { Node } from "@tiptap/pm/model";
import type { MarkdownManager } from "@tiptap/markdown";
import type { Range } from "../../revisions";
import { conflict } from "../protocol/edit";

interface Block extends Range { from: number; to: number; node: Node }
interface Run extends Range { from: number; to: number }

// Marked 会把 CRLF 折成 LF。所有对外位置仍按原文件的 UTF-16 偏移计算。
function boundaries(raw: string, manager: MarkdownManager) {
  const offsets = [0];
  const normalized = raw.replace(/\r\n?/gu, "\n");
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "\r" && raw[i + 1] === "\n") i++;
    offsets.push(i + 1);
  }
  const tokens = manager.instance.lexer(normalized);
  const blocks: Range[] = [];
  let cursor = 0;
  for (const [i, token] of tokens.entries()) {
    const start = normalized.indexOf(token.raw, cursor);
    if (start < 0) throw new Error(conflict);
    cursor = start + token.raw.length;
    if (token.type === "space") {
      const boundary = i === 0 || i === tokens.length - 1;
      const count = Math.floor((token.raw.match(/\n/gu)?.length ?? 0) / 2) - (boundary ? 0 : 1);
      for (let j = 0; j < count; j++) {
        const at = offsets[start + 2 * (j + (i ? 1 : 0))]!;
        blocks.push({ start: at, end: at });
      }
    } else if (token.type !== "def") {
      blocks.push({ start: offsets[start]!, end: offsets[start + token.raw.replace(/\n+$/u, "").length]! });
    }
  }
  return blocks;
}

export function parseDocument(manager: MarkdownManager, doc: Node, raw: string) {
  const json = manager.parse(raw);
  return json.content?.length ? doc.type.schema.nodeFromJSON(json) : doc.type.createAndFill()!;
}

// 每个顶层块单独定位。顺序处理可见文本，跳过显式链接的目标、列表符和围栏。
const cached = new WeakMap<Node, { raw: string; index: ReturnType<typeof buildIndex> }>();

export function sourceIndex(doc: Node, raw: string, manager: MarkdownManager) {
  const previous = cached.get(doc);
  if (previous?.raw === raw) return previous.index;
  const index = buildIndex(doc, raw, manager);
  cached.set(doc, { raw, index });
  return index;
}

function buildIndex(doc: Node, raw: string, manager: MarkdownManager) {
  const ranges = boundaries(raw, manager);
  const blocks: Block[] = [];
  const runs: Run[] = [];
  let valid = ranges.length === doc.childCount || (!ranges.length && !raw.trim());
  doc.forEach((node, from, i) => {
    const range = ranges[i] ?? { start: raw.length, end: raw.length };
    const block = { ...range, node, from, to: from + node.nodeSize };
    blocks.push(block);
    let cursor = range.start;
    if (node.type.name === "heading") cursor += /^ {0,3}#{1,6}[ \t]+/u.exec(raw.slice(cursor))?.[0].length ?? 0;
    if (node.type.name === "codeBlock" && /^ {0,3}(`{3,}|~{3,})/u.test(raw.slice(cursor))) {
      cursor = raw.indexOf("\n", cursor) + 1;
    }
    if (node.isLeaf) runs.push({ ...range, from, to: block.to });
    if (node.isTextblock && !node.content.size) {
      runs.push({ start: cursor, end: cursor, from: from + 1, to: from + 1 });
    }
    let lastLink = "";
    node.descendants((child, offset) => {
      const pos = from + 1 + offset;
      if (child.type.name === "listItem") {
        cursor += /^(?:\s*)(?:[-*+]|\d+[.)])\s+/u.exec(raw.slice(cursor))?.[0].length ?? 0;
      }
      if (!child.isText && child.type.name !== "hardBreak") return;
      const link = child.marks.find((mark) => mark.type.name === "link")?.attrs.href ?? "";
      if (lastLink && link !== lastLink && raw.startsWith("](", cursor)) {
        let depth = 1;
        cursor += 2;
        while (depth && cursor < range.end) {
          const char = raw[cursor++];
          if (char === "(") depth++;
          if (char === ")") depth--;
        }
      }
      lastLink = link;
      const text = child.text ?? "\n";
      if (child.type.name === "hardBreak") {
        const end = raw.indexOf("\n", cursor) + 1;
        if (!end || end > range.end) valid = false;
        else runs.push({ from: pos, to: pos + 1, start: cursor, end });
        cursor = end;
        return;
      }
      // 普通文本整段命中；转义、换行与嵌套引用按实际源位置拆分。
      for (let j = 0; j < text.length;) {
        const escape = raw[cursor] === "\\" && raw[cursor + 1] === text[j] && !node.type.spec.code;
        const entity = raw[cursor] === "&" && !node.type.spec.code && !child.marks.some(mark => mark.type.spec.code)
          ? /^&(?:amp|gt|lt|quot|apos|#39);/u.exec(raw.slice(cursor))?.[0] : undefined;
        if (escape || entity) {
          const end = cursor + (entity?.length ?? 2);
          runs.push({ from: pos + j, to: pos + j + 1, start: cursor, end });
          j++;
          cursor = end;
          continue;
        }
        const start = raw.indexOf(text[j]!, cursor);
        if (start < 0 || start >= range.end) {
          valid = false;
          break;
        }
        let n = 1;
        while (j + n < text.length && start + n < range.end && text[j + n] === raw[start + n] &&
          raw[start + n] !== "&" && raw[start + n] !== "\\") n++;
        const left = text[j] === "\n" && raw[start - 1] === "\r" ? start - 1 : start;
        runs.push({ from: pos + j, to: pos + j + n, start: left, end: start + n });
        cursor = start + n;
        j += n;
      }
    });
  });

  function edge(pos: number, bias: number) {
    const run = bias < 0 ? runs.findLast((part) => part.from < pos) : runs.find((part) => part.to > pos);
    if (!run) return bias < 0 ? 0 : raw.length;
    if (pos <= run.from) return run.start;
    if (pos >= run.to) return run.end;
    return run.end - (run.to - pos);
  }
  function source(from: number, to: number) {
    if (!valid) throw new Error(conflict);
    if (from === to) {
      const empty = runs.find((part) => part.from === from && part.to === from);
      const prev = runs.findLast((part) => part.to === from);
      const next = runs.find((part) => part.from === from);
      let at = empty?.start ?? next?.start ?? prev?.end ?? edge(from, 1);
      if (!next && prev && doc.resolve(from).nodeBefore?.marks.some((mark) => mark.type.name === "link")) {
        const block = blocks.find((part) => part.to === from + 1);
        if (block) at = block.end;
      }
      return { start: at, end: at };
    }
    return { start: edge(from, 1), end: edge(to, -1) };
  }
  function editRange(from: number, to: number, deleting: boolean) {
    const range = source(from, to);
    if (from === to) return range;
    const first = blocks.find((block) => from < block.to);
    const last = blocks.findLast((block) => to > block.from);
    if (!first || !last) throw new Error(conflict);
    const wholeStart = from <= first.from || from === runs.find((r) => r.from >= first.from)?.from;
    const wholeEnd = to >= last.to || to === runs.findLast((r) => r.to <= last.to)?.to;
    if (deleting && wholeStart && wholeEnd) {
      const next = blocks[blocks.indexOf(last) + 1];
      const previous = blocks[blocks.indexOf(first) - 1];
      return { start: next ? first.start : previous?.end ?? first.start, end: next?.start ?? last.end };
    }
    if (deleting && first !== last) {
      if (wholeStart) range.start = first.start;
      if (wholeEnd) range.end = last.end;
    }
    if (deleting) {
      // 删除整段强调、代码或显式链接时连同成对界符一并移除。
      for (const marker of ["***", "___", "**", "__", "~~", "*", "_", "`"]) {
        if (raw.slice(0, range.start).endsWith(marker) && raw.startsWith(marker, range.end)) {
          range.start -= marker.length;
          range.end += marker.length;
          break;
        }
      }
      const link = /^\]\((?:[^()\n]|\([^()]*\))*\)/u.exec(raw.slice(range.end));
      if (link && raw[range.start - 1] === "[") {
        range.start--;
        range.end += link[0].length;
      }
      // 单个列表项从行首移除，保留其余项的原始编号与缩进。
      const line = raw.lastIndexOf("\n", range.start - 1) + 1;
      if (/^\s*(?:[-*+]|\d+[.)])\s+$/u.test(raw.slice(line, range.start)) &&
          /^(?:\r?\n|$)/u.test(raw.slice(range.end))) {
        range.start = line;
        if (range.end < last.end) range.end += raw[range.end] === "\r" ? 2 : 1;
        else if (line > first.start) range.start -= raw[line - 2] === "\r" ? 2 : 1;
      }
    }
    return range;
  }
  function point(offset: number, direction: number) {
    const run = direction < 0 ? runs.findLast((part) => part.start < offset) : runs.find((part) => part.end > offset);
    if (!run) return direction < 0 ? runs[0]?.from ?? 1 : runs.at(-1)?.to ?? 1;
    return Math.max(run.from, Math.min(run.to, run.to + offset - run.end));
  }
  function spans({ start, end }: Range) {
    const result: { from: number; to: number }[] = [];
    for (const run of runs) {
      if (run.start >= end || run.end <= start) continue;
      const from = Math.max(run.from, run.to + start - run.end);
      const to = Math.min(run.to, run.to + end - run.end);
      const last = result.at(-1);
      if (last && last.to === from) last.to = to;
      else if (to > from) result.push({ from, to });
    }
    return result;
  }
  return { source, editRange, point, spans, blocks, valid };
}
