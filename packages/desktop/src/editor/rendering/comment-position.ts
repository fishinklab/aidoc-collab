// 按文档顺序找第一条可见行，反向拖选和选区起点滚出视口时也适用。
export function commentPosition(article: HTMLElement, range: Range) {
  const viewport = article.closest(".workspace")!.getBoundingClientRect();
  const shell = article.closest(".editor-shell")!.getBoundingClientRect();
  const page = article.getBoundingClientRect();
  const size = 34;
  const visible = [...range.getClientRects()].filter(rect =>
    rect.width > 0 && rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom);
  // 跨块选择时浏览器可能先返回一整个段落的外框，跳过包住多行的矩形。
  const line = visible.find(rect => rect.height <= 44) ?? visible[0];
  if (!line) return null;
  const top = Math.min(viewport.bottom - size, Math.max(viewport.top, (line.top + line.bottom - size) / 2));
  const right = Math.min(shell.right, viewport.right) - size - 4;
  if (right >= page.right + 4) return { top, left: Math.min(page.right + 22, right) };

  // 极窄布局才检查全文行盒。优先选行尾空白，无空位时退到标题栏的弹性空白。
  const content = document.createRange();
  const lines: DOMRect[] = [];
  const text = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  for (let node = text.nextNode(); node; node = text.nextNode()) {
    content.selectNodeContents(node);
    for (const rect of content.getClientRects()) {
      if (rect.width && rect.height && rect.bottom > viewport.top && rect.top < viewport.bottom) lines.push(rect);
    }
  }
  for (const item of article.querySelectorAll("hr, button, img")) lines.push(item.getBoundingClientRect());
  const candidates = [top, ...lines.flatMap(rect => [rect.top - size - 2, rect.bottom + 2])]
    .filter(y => y >= viewport.top && y + size <= viewport.bottom)
    .sort((a, b) => Math.abs(a - top) - Math.abs(b - top));
  for (const y of candidates) {
    if (!lines.some(rect => rect.right > right - 2 && rect.top < y + size && rect.bottom > y)) {
      return { top: y, left: right };
    }
  }
  const spare = document.querySelector(".title-spacer")?.getBoundingClientRect();
  return spare && spare.width >= size ? { left: spare.right - size, top: spare.top - size / 2 } : null;
}
