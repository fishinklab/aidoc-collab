import { Node } from "@tiptap/core";
import type { Tokens } from "marked";

// 只读展示 Marked 已解析的表格。保留行内标记，不引入表格编辑命令或重排原文。
const cell = (name: string, tag: string) => Node.create({
  name,
  content: "inline*",
  addAttributes: () => ({ align: { default: null } }),
  renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0],
});

export const articleTable = Node.create({
  name: "table",
  group: "block",
  content: "tableRow+",
  isolating: true,
  addExtensions: () => [
    Node.create({
      name: "tableRow",
      content: "(tableHeader | tableCell)+",
      renderHTML: () => ["tr", 0],
    }),
    cell("tableHeader", "th"),
    cell("tableCell", "td"),
  ],
  renderHTML: () => ["table", ["tbody", 0]],
  parseMarkdown(token, helpers) {
    const { header, rows } = token as Tokens.Table;
    return {
      type: "table",
      content: [header, ...rows].map((row, i) => ({
        type: "tableRow",
        content: row.map(({ tokens, align }) => ({
          type: i === 0 ? "tableHeader" : "tableCell",
          attrs: { align },
          content: helpers.parseInline(tokens),
        })),
      })),
    };
  },
});
