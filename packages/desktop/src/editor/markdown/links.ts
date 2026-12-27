import { Marked, type marked } from "marked";
import { articleTable } from "./table";
import StarterKit from "@tiptap/starter-kit";

// 裸链仅识别 ASCII URI。非 ASCII 路径可用尖括号或显式链接消除歧义。
export function bareUrl(source: string) {
  let url = /^https?:\/\/[a-z0-9._~:/?#@!$&'()*+,;=%-]+/iu.exec(source)?.[0];
  if (!url) return;
  let depth = 0;
  for (let i = 0; i < url.length; i++) {
    if (url[i] === "(") depth++;
    if (url[i] === ")" && --depth < 0) {
      url = url.slice(0, i);
      break;
    }
  }
  url = url.replace(/[.,!?;:'*]+$/u, "");
  try {
    if (new URL(url).hostname) return url;
  } catch { /* 尚未输完域名 */ }
}

export function createLexer() {
  const lexer = new Marked({
    tokenizer: {
      url(src) {
        if (!/^https?:\/\//iu.test(src)) return false;
        const raw = bareUrl(src);
        if (!raw) return;
        return { type: "link", raw, href: raw, text: raw, tokens: [{ type: "text", raw, text: raw }] };
      },
    },
  });
  // MarkdownManager 的类型要求可调用的 marked 单例，实际只使用实例方法与 Lexer。
  return lexer as unknown as typeof marked;
}

export const articleKit = StarterKit.extend({
  addExtensions() { return [...(this.parent?.() ?? []), articleTable]; },
}).configure({
  link: { openOnClick: false, autolink: false, linkOnPaste: false, shouldAutoLink: () => false },
  trailingNode: false,
});
