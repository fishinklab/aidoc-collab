import type { Node } from "@tiptap/pm/model";
import type { MarkdownManager } from "@tiptap/markdown";
import type { Range } from "../../revisions";

export const unmapped = "所选内容包含无法安全写回的 Markdown 块。请在该块之外编辑，原文已保留。";
interface Slot extends Range { type: string; safe: boolean }

interface Block extends Slot { from: number; to: number; node: Node }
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
  const blocks: Slot[] = [];
  let cursor = 0;
  function spaces(start: number, text: string, boundary: boolean) {
    const count = Math.floor((text.match(/\n/gu)?.length ?? 0) / 2) - (boundary ? 0 : 1);
    for (let j = 0; j < count; j++) {
      const at = offsets[start + 2 * (j + (start ? 1 : 0))]!;
      blocks.push({ start: at, end: at, type: "paragraph", safe: true });
    }
  }
  for (const [i, token] of tokens.entries()) {
    const start = normalized.indexOf(token.raw, cursor);
    if (start < 0) continue;
    cursor = start + token.raw.length;
    const last = i === tokens.length - 1;
    if (token.type === "space") {
      spaces(start, token.raw, i === 0 || last);
      continue;
    }
    const body = token.raw.replace(/\n+$/u, "");
    const range = { start: offsets[start]!, end: offsets[start + body.length]! };
    switch (token.type) {
      case "heading":
      case "paragraph":
      case "blockquote":
        blocks.push({ ...range, type: token.type, safe: true });
        break;
      case "list":
        blocks.push({ ...range, type: token.ordered ? "orderedList" : "bulletList",
          safe: !token.items.some((item: { task?: boolean }) => item.task) });
        break;
      case "hr":
      case "code":
        blocks.push({ ...range, type: token.type === "hr" ? "horizontalRule" : "codeBlock", safe: true });
        break;
      case "def": break;
      case "table":
        blocks.push({ ...range, type: "table", safe: false });
        break;
      default:
        // 一个 HTML 或扩展 token 可以生成零到多个节点。逐个占位，禁止反序列化改写。
        for (const child of manager.parse(body).content ?? []) {
          blocks.push({ ...range, type: child.type!, safe: false });
        }
    }
    // 与 MarkdownManager 一致，恢复被列表、HTML 等吸收的空行。
    const gap = tokens[i + 1]?.type !== "space" && /\n[^\S\n]*(?:\n[^\S\n]*)+$/u.exec(token.raw);
    if (gap) spaces(start + gap.index, gap[0], last);
  }
  if (!blocks.length && !raw.trim()) blocks.push({ start: raw.length, end: raw.length, type: "paragraph", safe: true });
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
  // 常规路径按类型线性对齐。遇到缺失或额外节点时，再逐块解析核对内容。
  const shifted = ranges.length !== doc.childCount || ranges.some((slot, i) => slot.type !== doc.child(i).type.name);
  const expected = shifted ? ranges.map(slot => {
    if (!slot.safe) return;
    if (slot.start === slot.end) return doc.type.schema.nodes.paragraph!.create();
    const content = manager.parse(raw.slice(slot.start, slot.end)).content;
    return content?.length === 1 ? doc.type.schema.nodeFromJSON(content[0]!) : undefined;
  }) : [];
  // 两端匹配必须一致，否则重复段落可能写到另一处。
  function align(direction: 1 | -1) {
    const slots: (Slot | undefined)[] = [];
    let j = direction === 1 ? 0 : ranges.length - 1;
    for (let i = direction === 1 ? 0 : doc.childCount - 1; i >= 0 && i < doc.childCount; i += direction) {
      const node = doc.child(i);
      let k = j;
      while (ranges[k]) {
        const slot = ranges[k]!;
        if (slot.type === node.type.name && (!shifted || !slot.safe || expected[k]?.eq(node))) break;
        k += direction;
      }
      if (ranges[k]) {
        slots[i] = ranges[k];
        j = k + direction;
      }
    }
    return slots;
  }
  const forward = align(1), backward = align(-1);
  doc.forEach((node, from, i) => {
    const range = forward[i] && forward[i] === backward[i] ? forward[i] :
      { start: raw.length, end: raw.length, type: node.type.name, safe: false };
    const block = { ...range, node, from, to: from + node.nodeSize };
    blocks.push(block);
    if (!block.safe) return;
    const runStart = runs.length;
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
      if (child.type.name === "table") {
        block.safe = false;
        return false;
      }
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
        if (!end || end > range.end) block.safe = false;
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
          block.safe = false;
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
    if (runs.length === runStart || cursor > range.end) block.safe = false;
    if (!block.safe) runs.length = runStart;
  });

  function adjacent(left: Block, right: Block) {
    return left.end <= right.start && !raw.slice(left.end, right.start).trim();
  }
  function canMap(from: number, to: number) {
    let previous: Block | undefined;
    for (const block of blocks) {
      if (block.to <= from || block.from >= to) continue;
      if (!block.safe || (previous && !adjacent(previous, block))) return false;
      previous = block;
    }
    return !!previous;
  }

  function edge(pos: number, bias: number) {
    const run = bias < 0 ? runs.findLast((part) => part.from < pos) : runs.find((part) => part.to > pos);
    if (!run) return bias < 0 ? 0 : raw.length;
    if (pos <= run.from) return run.start;
    if (pos >= run.to) return run.end;
    return run.end - (run.to - pos);
  }
  function source(from: number, to: number) {
    if (!canMap(from, to)) throw new Error(unmapped);
    if (from === to) {
      const empty = runs.find((part) => part.from === from && part.to === from);
      const prev = runs.findLast((part) => part.to === from);
      const next = runs.find((part) => part.from === from);
      const inside = runs.find(part => part.from < from && from < part.to);
      let at = empty?.start ?? next?.start ?? prev?.end ?? (inside && inside.end - (inside.to - from));
      if (at === undefined) throw new Error(unmapped);
      if (!next && prev && doc.resolve(from).nodeBefore?.marks.some((mark) => mark.type.name === "link")) {
        const block = blocks.find((part) => part.to === from + 1);
        if (block) at = block.end;
      }
      return { start: at, end: at };
    }
    const start = edge(from, 1), end = edge(to, -1);
    const first = blocks.find(block => block.to > from)!;
    const last = blocks.findLast(block => block.from < to)!;
    if (Math.min(start, end) < first.start || Math.max(start, end) > last.end) throw new Error(unmapped);
    return { start, end };
  }
  function editRange(from: number, to: number, deleting: boolean) {
    const range = source(from, to);
    if (from === to) return range;
    const first = blocks.find((block) => from < block.to);
    const last = blocks.findLast((block) => to > block.from);
    if (!first || !last) throw new Error(unmapped);
    const wholeStart = from <= first.from || from === runs.find((r) => r.from >= first.from)?.from;
    const wholeEnd = to >= last.to || to === runs.findLast((r) => r.to <= last.to)?.to;
    if (deleting && wholeStart && wholeEnd) {
      const next = blocks[blocks.indexOf(last) + 1];
      const previous = blocks[blocks.indexOf(first) - 1];
      // 未渲染的定义或 HTML 也属于原文，不能随相邻整段一起删掉。
      if (next?.safe && adjacent(last, next)) return { start: first.start, end: next.start };
      if (previous?.safe && adjacent(previous, first)) return { start: previous.end, end: last.end };
      return { start: first.start, end: last.end };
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
  return { source, editRange, point, spans, blocks, canMap };
}
