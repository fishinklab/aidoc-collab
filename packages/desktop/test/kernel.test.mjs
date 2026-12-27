import assert from "node:assert/strict";
import { test } from "node:test";
import { getSchema } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { history, undo, redo } from "@tiptap/pm/history";
import { applyAcceptedRevisions, resolveQuoteAnchor, createQuoteAnchor } from "@aidoc-collab/shared";
import { articleKit, createLexer } from "../src/editor/markdown/links.ts";
import { sourceIndex } from "../src/editor/markdown/source.ts";
import { track, RevisionStep } from "../src/editor/tracking/transaction.ts";
import { revise } from "../src/editor/protocol/edit.ts";
import { humanWorking } from "../src/revisions.ts";

const manager = new MarkdownManager({ extensions: [articleKit], marked: createLexer() });
const schema = getSchema([articleKit]);
function documentOf(raw) { return schema.nodeFromJSON(manager.parse(raw)); }
function original(raw) { return EditorState.create({ doc: documentOf(raw), plugins: [history()] }); }
function select(state, from, to) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
}
function accepted(base, items) {
  const result = applyAcceptedRevisions(base, items.map(item => ({ ...item, status: "accepted" })));
  assert.deepEqual(result.failedIds, []);
  return result.markdown;
}
function links(doc) {
  const found = [];
  doc.descendants(node => {
    const link = node.marks.find(mark => mark.type.name === "link");
    if (link) found.push([node.text, link.attrs.href]);
  });
  return found;
}

const url = "https://devdojo.com/inspiration";
const cue = "【画面：（" + url + "/diabrowser），按区块看首屏拼贴】";
const incident = [cue, "第一段", "第二段", "第三段", "---", "## 02 标题"].join("\n\n");
test("真实事故：删除三段只留一个修订，原位保留 p、hr、h2，采纳与纯净稿相同，一步撤销恢复选区", () => {
  const start = original(incident);
  const { blocks } = sourceIndex(start.doc, incident, manager);
  const state = select(start, blocks[1].from + 1, blocks[3].to - 1);
  const { tr, items, view } = track(state, state.tr.deleteSelection(), manager, incident, []);
  const after = state.apply(tr);
  assert.equal(items.length, 1);
  assert.equal(after.doc, state.doc);
  assert.deepEqual(after.doc.content.content.map(node => node.type.name),
    ["paragraph", "paragraph", "paragraph", "paragraph", "horizontalRule", "heading"]);
  assert.equal(after.doc.lastChild.textContent, "02 标题");
  assert.equal(view.markdown, [cue, "---", "## 02 标题"].join("\n\n"));
  assert.equal(accepted(incident, items), view.markdown);
  let restored;
  assert.ok(undo(after, transaction => {
    restored = after.apply(transaction);
    assert.deepEqual(transaction.steps.find(step => step instanceof RevisionStep).after, []);
  }));
  assert.ok(restored.doc.eq(state.doc));
  assert.ok(restored.selection.eq(state.selection));
  assert.ok(redo(restored, transaction => assert.equal(transaction.steps.at(-1).after[0].id, items[0].id)));
});

for (const block of ["***", "___", "__粗体__", "* 列表项", "> 引用", "## 标题", "```js\nconst x = 1\n```"]) {
  test("删除完整块不残留语法并保留 CRLF 和邻块写法 " + block.split("\n")[0], () => {
    const base = ["__甲__", block, "乙"].join("\n\n").replaceAll("\n", "\r\n");
    const state = original(base);
    const span = sourceIndex(state.doc, base, manager).blocks[1];
    const { tr, items } = track(state, state.tr.delete(span.from, span.to), manager, base, []);
    assert.equal(accepted(base, items), "__甲__\r\n\r\n乙");
    assert.ok(tr.doc.eq(state.doc));
  });
}
test("三十个相同段落中间的原始位置可从 JSON 唯一回放", () => {
  const base = Array(30).fill("完全相同的重复句。").join("\n\n");
  const state = original(base);
  const span = sourceIndex(state.doc, base, manager).blocks[15];
  const { items } = track(state, state.tr.delete(span.from + 1, span.to - 1), manager, base, []);
  const saved = JSON.parse(JSON.stringify(items));
  assert.equal(resolveQuoteAnchor(base, saved[0].anchor).start, span.start);
  assert.equal(accepted(base, saved), Array(29).fill("完全相同的重复句。").join("\n\n"));
});
test("只覆盖跨段部分选区，不把同句前后缀吸入修订", () => {
  const base = "甲留下开头\n\n第二段\n\n留住结尾乙";
  const state = original(base);
  const { items, tr } = track(state, state.tr.delete(2, state.doc.content.size - 2), manager, base, []);
  assert.equal(accepted(base, items), "甲乙");
  assert.ok(tr.doc.eq(state.doc));
});
test("两张相邻的卡片已填理由时，在间隔里改字仍保留两个原 ID 和理由", () => {
  const base = "甲乙丙丁戊";
  const first = revise(base, [], { start: 1, end: 2, text: "一" });
  first.items[0].note = "理由一";
  const second = revise(base, first.items, { start: 4, end: 5, text: "二" }, first.id);
  second.items[1].note = "理由二";
  const third = revise(base, second.items, { start: 3, end: 4, text: "三" }, second.id);
  assert.deepEqual(third.items.slice(0, 2).map(item => [item.id, item.note]), [[first.id, "理由一"], [second.id, "理由二"]]);
  assert.equal(accepted(base, third.items), "甲一三二戊");
  assert.throws(() => revise(base, second.items, { start: 0, end: 6, text: "" }), /冲突/u);
});
test("连续新增沿用 ID，退格先缩短，再取消新增", () => {
  const base = "甲乙";
  const first = revise(base, [], { start: 1, end: 1, text: "新" });
  const next = revise(base, first.items, { start: 2, end: 2, text: "增" }, first.id);
  assert.equal(next.id, first.id);
  const back = revise(base, next.items, { start: 2, end: 3, text: "" }, next.id);
  assert.equal(back.view.markdown, "甲新乙");
  assert.deepEqual(revise(base, back.items, { start: 1, end: 2, text: "" }, back.id).items, []);
});
test("无法唯一定位的旧草稿列入冲突，禁止再写", () => {
  const base = "甲旧乙 甲旧乙";
  const item = { id: "lost", kind: "delete", originalText: "旧", proposedText: "", anchor: createQuoteAnchor(base, 1, 2, 1) };
  assert.deepEqual(humanWorking(base, [item]).conflicts, ["lost"]);
  assert.throws(() => revise(base, [item], { start: 0, end: 0, text: "新" }), /冲突/u);
});
for (const [text, expected] of [
  ["(" + url + ") 展示站内搜出", url], ["（" + url + "）展示站内搜出", url],
  [cue, url + "/diabrowser"], ["中文" + url + "紧跟正文", url], ["【" + url + "】后文", url],
  ["(" + url + "/a(b)?q=1&k=2)后文", url + "/a(b)?q=1&k=2"],
]) {
  test("导入、输入和粘贴使用相同的 URL 边界 " + text, () => {
    assert.deepEqual(links(documentOf(text)), [[expected, expected]]);
    for (const paste of [false, true]) {
      const state = original("正文");
      const edit = state.tr.insertText(text, 3);
      if (paste) edit.setMeta("aidocPaste", text);
      const result = track(state, edit, manager, "正文", []);
      assert.deepEqual(links(result.tr.doc), [[expected, expected]]);
      assert.equal(accepted("正文", result.items), "正文" + text);
    }
  });
}
test("显式链接和尖括号保留，行内代码、围栏代码不加链接", () => {
  const raw = "[文字](" + url + ") <" + url + "/中文> `" + url + "`\n\n```\n" + url + "\n```";
  assert.deepEqual(links(documentOf(raw)), [["文字", url], [url + "/中文", url + "/中文"]]);
});
test("网址之后继续键入中文不继承链接", () => {
  const state = original(url);
  const { tr } = track(state, state.tr.insertText("继续", url.length + 1), manager, url, []);
  assert.deepEqual(links(tr.doc), [[url, url]]);
});

test("纯净预览和历史快照独立，回到审阅稿后撤销真实替换并恢复滚动位置", async () => {
  const { createSession } = await import("../src/editor/tracking/session.ts");
  const base = "原来的一句。保留后文。";
  const state = select(original(base), 1, 7);
  const change = track(state, state.tr.insertText("换一句。"), manager, base, []);
  const draft = { base, items: change.items, markdown: change.view.display, preview: false, editable: true };
  let props = draft;
  const session = createSession(() => props);
  const workspace = { scrollTop: 273 };
  const editor = { state: state.apply(change.tr), markdown: manager, view: {
    dom: { closest: () => workspace }, updateState(value) { editor.state = value; },
  } };
  const snapshot = editor.state;
  for (const markdown of [change.view.markdown, "## 旧版"]) {
    props = { ...draft, preview: true, editable: false, items: [], markdown };
    session.sync(editor);
    workspace.scrollTop = 0;
    assert.equal(undo(editor.state), false);
  }
  props = draft;
  session.sync(editor);
  assert.equal(editor.state, snapshot);
  assert.equal(workspace.scrollTop, 273);
  assert.ok(undo(editor.state, tr => {
    assert.ok(tr.doc.eq(state.doc));
    assert.ok(tr.selection.eq(state.selection));
  }));
});

test("连续向前删除按实际光标前进，原来的节点和同一修订 ID 保留", () => {
  const base = "甲乙丙丁";
  let state = original(base);
  const first = track(state, state.tr.delete(1, 2), manager, base, []);
  state = state.apply(first.tr);
  const at = state.selection.from;
  const second = track(state, state.tr.delete(at, at + 1), manager, base, first.items, first.id);
  assert.equal(second.id, first.id);
  assert.equal(second.items.length, 1);
  assert.equal(accepted(base, second.items), "丙丁");
  assert.equal(second.tr.doc.textContent, base);
});

test("单字替换不改变标题、列表、引用、代码块及原始强调符", () => {
  const base = "## 标题\n\n* 甲\n* 乙\n\n> 引用\n\n```js\n代码\n```\n\n__粗体__\n";
  for (const word of ["题", "甲", "乙", "引", "码", "粗"]) {
    const state = original(base);
    const map = sourceIndex(state.doc, base, manager);
    const at = map.point(base.indexOf(word), 1);
    const { items } = track(state, state.tr.insertText("新", at, at + 1), manager, base, []);
    assert.equal(accepted(base, items), base.replace(word, "新"));
  }
});

test("完整选中行内强调、列表中间项和带括号的显式链接时没有残留语法", () => {
  for (const [base, word, clean] of [
    ["前 __粗体__ 后", "粗体", "前  后"],
    ["* 甲\n* 乙\n* 丙", "乙", "* 甲\n* 丙"],
    ["前[链接](https://example.org/a(b))后", "链接", "前后"],
  ]) {
    const state = original(base);
    const map = sourceIndex(state.doc, base, manager);
    const at = map.point(base.indexOf(word), 1);
    const { items } = track(state, state.tr.delete(at, at + word.length), manager, base, []);
    assert.equal(accepted(base, items), clean);
  }
});

test("同段重复句按源位置移除，不会改动前后相同文本", () => {
  const sentence = "一样的句子。";
  const base = sentence.repeat(40);
  const state = original(base);
  const start = sentence.length * 18;
  const { items } = track(state, state.tr.delete(start + 1, start + 1 + sentence.length), manager, base, []);
  assert.equal(resolveQuoteAnchor(base, items[0].anchor).start, start);
  assert.equal(accepted(base, items), sentence.repeat(39));
});

const appendix = "| 名称  | 依据 |\r\n| :--- | ---: |\r\n| **示例** | `a` \\| b |\r\n";
test("零修订文末表格：正文改删、跨段删除、批注、撤销重做和采纳保留原始字节", () => {
  const base = ["# 稿件", "正文甲", "正文乙", "正文丙", "- 清单", appendix].join("\r\n\r\n");
  const initial = original(base);
  initial.doc.check();
  const map = sourceIndex(initial.doc, base, manager);
  const [, a, b, c, , table] = map.blocks;
  assert.equal(table.node.type.name, "table");
  assert.equal(table.node.textContent, "名称依据示例a | b");
  assert.equal(table.node.lastChild.firstChild.firstChild.marks[0].type.name, "bold");
  const { start, end } = map.source(c.from + 1, c.to - 1);
  const anchor = createQuoteAnchor(base, start, end);
  assert.equal(anchor.exact, "正文丙");
  const comment = { id: "note", kind: "comment", anchor, originalText: anchor.exact, proposedText: "" };
  for (const [from, to, text, expected] of [
    [a.from + 2, a.from + 2, "插入", base.replace("正文甲", "正插入文甲")],
    [a.from + 3, a.to - 1, "改", base.replace("甲", "改")],
    [a.from + 3, a.to - 1, "", base.replace("甲", "")],
    [a.from + 1, b.to - 1, "", base.replace("正文甲\r\n\r\n正文乙\r\n\r\n", "")],
  ]) {
    const state = select(initial, from, to);
    const result = track(state, text ? state.tr.insertText(text) : state.tr.deleteSelection(), manager, base, []);
    assert.deepEqual(result.view.conflicts, []);
    let current = state.apply(result.tr);
    assert.ok(undo(current, tr => { current = current.apply(tr); }));
    assert.ok(current.doc.eq(initial.doc));
    assert.ok(redo(current, tr => {
      current = current.apply(tr);
      const items = tr.steps.find(step => step instanceof RevisionStep).after;
      assert.equal(accepted(base, [...items, comment]), expected);
    }));
    assert.ok(current.doc.eq(result.tr.doc));
  }
});

for (const block of [appendix.trimEnd(), "<div>原始 HTML</div>", "- [x] 待办", "[^1]: 注释"]) {
  test("仅隔离不安全块，前后同文段落可分别修改 " + block.split("\n")[0], () => {
    const base = ["相同段落", block, "相同段落"].join("\n\n");
    const state = original(base);
    const map = sourceIndex(state.doc, base, manager);
    for (const part of [map.blocks[0], map.blocks.at(-1)]) {
      const at = part.from + 1;
      const offset = part === map.blocks[0] ? 0 : base.lastIndexOf("相同段落");
      const { items } = track(state, state.tr.insertText("新", at, at + 1), manager, base, []);
      assert.equal(accepted(base, items), base.slice(0, offset) + "新" + base.slice(offset + 1));
      const removed = track(state, state.tr.delete(part.from, part.to), manager, base, []);
      assert.ok(accepted(base, removed.items).includes(block));
    }
    assert.throws(() => map.editRange(1, state.doc.content.size - 1, true), /无法安全写回/u);
    if (map.blocks.length > 2) {
      const middle = map.blocks[1];
      assert.throws(() => map.source(middle.from + 1, middle.to - 1), /无法安全写回/u);
    }
  });
}

test("同类型块缺失或额外展开时按内容重新对齐，禁止跨过不可见原文", () => {
  for (const [base, rendered] of [
    ["前段\n\n隐藏\n\n后段", "前段\n\n后段"],
    ["前段\n\n后段", "前段\n\n多出\n\n后段"],
  ]) {
    const doc = documentOf(rendered);
    const map = sourceIndex(doc, base, manager);
    assert.deepEqual(map.source(1, 3), { start: 0, end: 2 });
    assert.deepEqual(map.source(doc.content.size - 3, doc.content.size - 1), { start: base.length - 2, end: base.length });
    assert.throws(() => map.editRange(1, doc.content.size - 1, true), /无法安全写回/u);
  }
});
