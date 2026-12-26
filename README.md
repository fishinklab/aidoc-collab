![aidoc-collab 审阅演示](docs/screenshots/demo-review-loop.gif)

# aidoc-collab

和 AI 围绕同一份本地 Markdown 持续改稿的桌面审阅工具。[English](README.en.md)

## 安装

当前版本通过源码构建运行：

```sh
git clone https://github.com/fishinklab/aidoc-collab.git
cd aidoc-collab
npm ci
npm run build
```

把 CLI 软链到 `PATH` 目录，就能直接用 `aidoc open` 打开文稿：

```sh
ln -sf "$PWD/packages/mcp-server/dist/cli.js" "$HOME/.local/bin/aidoc"
aidoc open "./文稿.md"
```

也可以直接启动桌面端或内置演示：

```sh
npm start
npm start -- --demo=ai
npm start -- --demo=human
```

## 环境要求

- Node.js 22.13 及以上
- macOS、Windows 或 Linux 图形桌面（基于 Electron）
- 可读写工作区的 AI 宿主（如 T3 Code、Codex CLI、Claude Code）

## 功能

### 原位修订与两步走审阅

AI 推来修改建议后，窗口先进入审阅态。你逐条或整组点采纳、拒绝，拒绝时可以顺手写一句原因，留空直接回车就跳过。所有 AI 建议处理完，窗口自动切到人工修订态，直接在拍板后的最新正文里改字、删段或加批注。

整次跨段删除会留在原本的段落结构里，左侧用细红竖线和浅底标出范围，不再掉进相邻标题，按一次 `⌘Z` 就能完整还原。点右上角提交后，人工改动、批注和带理由的拒绝反馈会打包进 `.aidoc/outbox/`，窗口进入只读等待态，收到 AI 下一轮建议后自动解锁。

![暖白纸感人工修订界面](docs/screenshots/light-human.png)

### 同因同色与贴边卡片

同一原因触发的多处修改共用一种颜色和字母上标，鼠标移到句子或卡片上，整组位置同步点亮。右侧卡片跟着对应原文行平齐排列，未聚焦时收成紧凑状态，点开才展开输入框和撤销、删除按钮，围绕当前聚焦项向两侧避让不重叠。

选中正文后，右侧页边留白处会出现批注入口（快捷键 `⌘⌥M`），不挡上一行字。中文括号紧跟网址时自动截断在链接末尾，不把括号和后面的中文吞进超链接。

### 暖白与暗色双主题

点击标题栏右上角图标即可切换暖白纸感与暗色模式，偏好保存在本机，下次启动自动恢复。也可以在命令行附加 `--theme=light` 或 `--theme=dark` 临时指定当次主题。

![暗色模式 AI 建议界面](docs/screenshots/dark-ai.png)

### 干净原稿与零弹窗文件通道

采纳后的改动直接写回原 `.md` 文件，不混入任何修订标记；版本历史、批注和未提交草稿单独存放在同目录的 `<文件名>.review.json`。

日常协作走原稿同目录下的 `.aidoc/inbox/` 与 `.aidoc/outbox/` 文件通道。将 [aidoc-collab Skill](skill/aidoc-collab/SKILL.md) 提供给 AI 宿主后，首次由 AI 或终端运行 `aidoc open` 拉起窗口，自动读取 `T3CODE_THREAD_ID` 绑定当前会话；窗口开着时后续轮次自动刷新，提交时通过 `t3 thread send` 自动唤醒原会话。关掉最后一个窗口即退出应用，不留后台常驻。

同时提供 3 个标准 stdio MCP 工具（`start_review`、`get_review_state`、`get_submission`），可按需接入 T3 Code 或 Claude Code。

## 常见问题

<details>
<summary>原稿 .md 会被写入批注或修订标记吗？</summary>

不会。原 `.md` 始终保持干净纯文本，只有你明确点击采纳的修改才会落进原稿。所有修订状态、批注、理由和历史版本都保存在同目录的 `<文件名>.review.json` 中。

</details>

<details>
<summary>怎么接入 T3 Code 或 Claude Code？</summary>

文件通道方式：把仓库内的 [skill/aidoc-collab/SKILL.md](skill/aidoc-collab/SKILL.md) 放进对应宿主的 Skill 目录，并把 `aidoc` 软链到 `PATH`。

MCP 方式：在 T3 Code 添加名为 `aidoc-collab` 的本地 stdio MCP，或在项目根目录 `.mcp.json` 中加入：

```json
{
  "mcpServers": {
    "aidoc-collab": {
      "type": "stdio",
      "command": "node",
      "args": ["/绝对路径/aidoc-collab/packages/mcp-server/dist/cli.js"]
    }
  }
}
```

</details>

<details>
<summary>常用快捷键有哪些？</summary>

- `⌘⌥M`：为当前选区添加纯批注
- `⌘Enter`：在理由输入框中确认并返回正文
- `Esc`：关闭浮层或退出输入焦点
- `⌘Z` / `⌘⇧Z`：撤销 / 重做（切换纯净预览或查看历史版本不会污染撤销栈）

</details>

<details>
<summary>如何在本地运行测试和跨平台校验？</summary>

```sh
npm run build
npm run typecheck
npm run verify:skill-mcp
npm run eval:agents:dry
AIDOC_HEADLESS=1 npm test
AIDOC_HEADLESS=1 npm run test:e2e
```

如果本机已在 Codex CLI 登录 ChatGPT 订阅账号，还可以运行 `npm run eval:codex:local`，在临时隔离目录里跑 3 条冷启动用例，用完自动清理凭据。

</details>

<details>
<summary>关闭窗口后还会在后台常驻吗？</summary>

不会。关闭最后一个窗口时应用会清理本地桥接和文件监听并直接退出；再次打开同一篇文稿时，会从伴生文件恢复上次的审阅进度与草稿。

</details>

## 开源许可

[MIT](LICENSE)
