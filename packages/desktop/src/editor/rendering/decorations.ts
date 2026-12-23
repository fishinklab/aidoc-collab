import { Extension, type Editor } from "@tiptap/core";
import { DOMSerializer } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { GroupColorToken, ReasonGroup, RevisionItem } from "@aidoc-collab/shared";
import { revisionRange, type humanWorking, type Range } from "../../revisions";
import { sourceIndex } from "../markdown/source";

export interface ReviewProps {
  base: string;
  markdown: string;
  items: RevisionItem[];
  groups: ReasonGroup[];
  humanView: ReturnType<typeof humanWorking> | undefined;
  feedbackAnchors: { id: string; range: Range }[];
  active: string | null;
  linked: ReadonlySet<string>;
}

type ReasonTone = GroupColorToken | "human" | "rejection";

export const revisionKey = new PluginKey<DecorationSet>("aidoc-revisions");
export const Revisions = Extension.create({
  name: "aidocRevisions",
  addProseMirrorPlugins() {
    return [new Plugin({
      key: revisionKey,
      state: {
        init: () => DecorationSet.empty,
        apply(transaction, current) {
          return transaction.getMeta(revisionKey) ?? current.map(transaction.mapping, transaction.doc);
        },
      },
      props: { decorations: (state) => revisionKey.getState(state) },
    })];
  },
});

export function decorations(editor: Editor, props: ReviewProps) {
  const doc = editor.state.doc;
  const summaries = new Map<string, string>();
  if (!props.items.length && !props.feedbackAnchors.length) return { set: DecorationSet.empty, summaries };
  const map = sourceIndex(doc, props.markdown, editor.markdown!);
  const list: Decoration[] = [];
  function inline(span: Range, kind: string, id: string, tone: ReasonTone) {
    const spans = map.spans(span);
    for (const { from, to } of spans) {
      const leaf = doc.nodeAt(from)?.type.name === "horizontalRule";
      const decorate = leaf ? Decoration.node : Decoration.inline;
      list.push(decorate(from, to, {
        class: "revision " + kind + (props.active === id ? " hot" : props.linked.has(id) ? " linked" : ""),
        "data-reason-tone": tone,
        "data-revision": id,
      }));
      if (!leaf && kind === "removed" && props.humanView) {
        list.push(Decoration.inline(from, to, { nodeName: "span", "data-revision": id, "data-reason-tone": tone }));
      }
    }
    return spans.length > 0;
  }
  function removal(span: Range, item: RevisionItem, tone: ReasonTone) {
    const blocks = map.blocks.filter(b => b.start < span.end && b.end > span.start && b.node.textContent);
    const whole = blocks.filter(b => b.start >= span.start && b.end <= span.end);
    if (item.kind !== "delete" || !blocks.length || (blocks.length === 1 && !whole.length)) {
      inline(span, "removed", item.id, tone);
      return;
    }
    // 节点装饰只覆盖完整块。跨段选区两端未选中的正文不能染色。
    inline(span, "removed block-text", item.id, tone);
    const state = props.active === item.id ? " hot" : props.linked.has(item.id) ? " linked" : "";
    for (const block of whole) {
      list.push(Decoration.node(block.from, block.to, {
        class: "block-removal" + state,
        "data-revision": item.id, "data-reason-tone": tone,
      }));
    }
    const text = map.spans(span).map(({ from, to }) => doc.textBetween(from, to)).join("");
    const count = Array.from(text.replace(/\s/gu, "")).length;
    const prefix = whole.length === blocks.length ? "删除 " : "跨段删除 · ";
    summaries.set(item.id, prefix + blocks.length + " 段 · " + count + " 字");
  }
  for (const [index, item] of props.items.entries()) {
    const range = revisionRange(props.base, item);
    if (!range) continue;
    const group = item.author === "ai" ? props.groups.find(({ id }) => id === item.groupId) : undefined;
    const tone = group?.color ?? "human";
    const label = group?.label ?? String(index + 1);
    const widget = (point: number, text = "") => {
      const content = document.createElement("span");
      content.className = "revision-widget";
      content.dataset.revision = item.id;
      content.dataset.reasonTone = tone;
      if (text) {
        const fragment = document.createElement("span");
        fragment.className = "revision added";
        const parsed = editor.markdown!.parse(text);
        const serializer = DOMSerializer.fromSchema(editor.schema);
        const suggestion = editor.schema.nodeFromJSON(parsed);
        suggestion.descendants((node) => {
          if (!node.isTextblock) return;
          if (fragment.hasChildNodes()) fragment.append("\n");
          if (node.type.spec.code || doc.resolve(point).parent.type.spec.code) fragment.append(node.textContent);
          else fragment.append(serializer.serializeFragment(node.content));
          return false;
        });
        if (!fragment.hasChildNodes()) fragment.textContent = text;
        content.append(fragment);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "revision-badge";
      button.setAttribute("aria-label", "定位原因 " + label);
      button.textContent = label;
      content.append(button);
      list.push(Decoration.widget(point, content, {
        side: 1,
        key: item.id + ":" + text + ":" + label + ":" + tone,
      }));
    };

    if (item.kind === "comment") {
      const selected = props.humanView?.toDisplay(range) ?? range;
      inline(selected, "commented", item.id, tone);
      widget(map.point(selected.end, -1));
    } else if (props.humanView) {
      const span = props.humanView.spans.get(item.id);
      if (!span) continue;
      if (item.originalText) removal(span.removed, item, tone);
      if (item.proposedText) inline(span.added, "added", item.id, tone);
      widget(map.point(span.added.end, -1));
    } else {
      if (item.kind !== "insert") removal(range, item, tone);
      widget(map.point(range.end, -1), item.proposedText);
    }
  }
  for (const { id, range } of props.feedbackAnchors) {
    if (inline(range, "rejected-anchor", id, "rejection")) continue;
    const marker = document.createElement("button");
    marker.type = "button";
    marker.className = "revision-widget rejection-marker";
    marker.dataset.revision = id;
    marker.dataset.reasonTone = "rejection";
    marker.setAttribute("aria-label", "定位拒绝反馈");
    list.push(Decoration.widget(map.point(range.start, 1), marker, { key: id, side: 1 }));
  }
  return { set: DecorationSet.create(doc, list), summaries };
}

export function drawOutlines(layer: HTMLDivElement, editor: HTMLElement) {
  const origin = layer.getBoundingClientRect();
  const lines: { id: string; tone: string; linked: boolean; top: number; bottom: number; left: number; right: number }[] = [];
  for (const node of editor.querySelectorAll<HTMLElement>(".revision.hot, .revision.linked")) {
    if (node.classList.contains("block-text")) continue;
    const owner = node.closest<HTMLElement>("[data-revision]");
    const id = owner?.dataset.revision;
    const tone = owner?.dataset.reasonTone;
    if (!id || !tone) continue;
    for (const rect of node.getClientRects()) {
      if (rect.width === 0 || rect.height === 0) continue;
      const line = lines.find((candidate) => candidate.id === id && Math.abs(candidate.top - rect.top) < 2
        && rect.left <= candidate.right + 4 && rect.right >= candidate.left - 4);
      if (line) {
        line.left = Math.min(line.left, rect.left);
        line.right = Math.max(line.right, rect.right);
        line.bottom = Math.max(line.bottom, rect.bottom);
      } else {
        lines.push({ id, tone, linked: node.classList.contains("linked"), top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right });
      }
    }
  }
  const borders = document.createDocumentFragment();
  for (const { tone, linked, top, bottom, left, right } of lines) {
    const outline = document.createElement("span");
    if (linked) outline.className = "linked";
    outline.dataset.reasonTone = tone;
    Object.assign(outline.style, {
      top: top - origin.top + "px",
      left: left - origin.left + "px",
      width: right - left + "px",
      height: bottom - top + "px",
    });
    borders.append(outline);
  }
  layer.replaceChildren(borders);
}

export function revisionId(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>("[data-revision]")?.dataset.revision : undefined;
}
