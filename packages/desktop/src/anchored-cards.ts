import { useLayoutEffect } from "react";
import type { RefObject } from "react";

interface Card { target: string; anchorTop: number | undefined; height: number }

export function placeCards(cards: Card[], focus?: string, limit = Infinity) {
  const gap = 12;
  const ordered = [...cards].sort((a, b) => (a.anchorTop ?? Infinity) - (b.anchorTop ?? Infinity));
  // 先为前后卡片预留最小空间。总高度超过正文时只延长必需的部分。
  let cursor = 0;
  const floors = ordered.map(({ height }) => {
    const floor = cursor;
    cursor += height + gap;
    return floor;
  });
  const slack = Math.max(0, limit - (cursor - gap));
  const pivot = Math.max(0, ordered.findIndex(card => card.target === focus && card.anchorTop !== undefined));
  const positions = new Array<{ target: string; top: number; bottom: number }>(ordered.length);
  function place(index: number, low: number, high: number) {
    const { target, anchorTop, height } = ordered[index]!;
    const top = Math.min(high, Math.max(low, anchorTop ?? low));
    positions[index] = { target, top, bottom: top + height };
  }
  for (let i = pivot; i < ordered.length; i++) {
    place(i, i === pivot ? floors[i]! : positions[i - 1]!.bottom + gap, floors[i]! + slack);
  }
  for (let i = pivot - 1; i >= 0; i--) {
    place(i, floors[i]!, positions[i + 1]!.top - gap - ordered[i]!.height);
  }
  return positions;
}

export function useAnchoredCards(workspaceRef: RefObject<HTMLDivElement | null>, railRef: RefObject<HTMLDivElement | null>, documentPath?: string) {
  useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    const rail = railRef.current;
    const editor = workspace?.querySelector(".editor-shell > :first-child");
    const header = rail?.previousElementSibling;
    if (!editor || !rail || !header) return;

    let frame = 0;
    const observedCards = new Set<HTMLElement>();
    const resize = new ResizeObserver(() => {
      // 高度变化在同一帧写回位移，展开中的卡片不会覆盖下一张。
      cancelAnimationFrame(frame);
      layout();
    });
    function schedule() {
      if (!frame) frame = requestAnimationFrame(layout);
    }
    const layout = () => {
      frame = 0;
      const cards = new Map([...rail.querySelectorAll<HTMLElement>(":scope > [data-target]")]
        .map((card) => [card.dataset.target!, card]));
      const cardNodes = new Set(cards.values());
      for (const card of observedCards) {
        if (cardNodes.has(card)) continue;
        resize.unobserve(card);
        observedCards.delete(card);
      }
      for (const card of cardNodes) {
        if (observedCards.has(card)) continue;
        resize.observe(card, { box: "border-box" });
        observedCards.add(card);
      }

      const origin = rail.getBoundingClientRect().top;
      const anchors = new Map<string, { top: number; fallback: boolean }>();
      for (const element of editor.querySelectorAll<HTMLElement>("[data-revision]")) {
        const fallback = element.classList.contains("revision-widget") && !element.querySelector(".revision");
        const fragment = element.querySelector(".revision") ?? element;
        const rect = fragment.getClientRects()[0];
        const { revision } = element.dataset;
        if (!rect?.height || !revision) continue;
        const previous = anchors.get(revision);
        if (!previous || (previous.fallback && !fallback) || (previous.fallback === fallback && rect.top < previous.top)) {
          anchors.set(revision, { top: rect.top, fallback });
        }
      }
      // 同一行的卡片沿正文顺序排列，未定位的卡片排在末尾。
      const order = new Set([...anchors.keys(), ...cards.keys()]);
      const focused = rail.querySelector<HTMLElement>("[data-expanded=true]");
      // 输入期间正文末尾可以向下延展，不用不断上移光标来迁就底边。
      const typing = focused?.contains(document.activeElement) && document.activeElement?.matches("textarea, input");
      const positions = placeCards([...order].flatMap((target) => {
        const card = cards.get(target);
        const anchor = anchors.get(target);
        return card ? [{ target, anchorTop: anchor && anchor.top - origin, height: card.getBoundingClientRect().height }] : [];
      }), focused?.dataset.target,
        typing ? Infinity : editor.getBoundingClientRect().bottom - origin - 20);
      for (const { target, top } of positions) {
        const card = cards.get(target)!;
        const value = top + "px";
        if (card.style.top !== value) card.style.top = value;
      }
      const last = positions.at(-1);
      rail.style.minHeight = last ? last.bottom + 20 + "px" : "";
    };
    resize.observe(editor);
    resize.observe(header);
    const content = new MutationObserver(schedule);
    content.observe(editor, { childList: true, characterData: true, subtree: true });
    content.observe(rail, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-expanded"] });
    window.addEventListener("resize", schedule);
    layout();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      content.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [workspaceRef, railRef, documentPath]);
}
