# AI 协作文档（aidoc-collab）

专为**与 AI 持续协作改稿**打造的本地桌面 Markdown 审阅编辑器（Electron + TipTap/ProseMirror + 标准 MCP Server）。

你和 AI 始终围绕同一份干净的 `.md` 文件协作：行内红绿修订、同因同色联动、页边批注与理由卡片、模型 C 两步走审阅；采纳后原 `.md` 永远保持干净纯文本，修订历史与理由单独存放在同目录的 `<文件名>.review.json` 中。

### 暖白纸感 & 暗色双主题（v2.0）

| 暖白纸感 · AI 同因建议与联动 | 暖白纸感 · 人工修订、批注与拒绝反馈 |
|---|---|
| ![暖白纸感 AI 建议态](docs/screenshots/light-ai.png) | ![暖白纸感人工修订态](docs/screenshots/light-human.png) |

| 暗色模式 · AI 同因建议与联动 | 暗色模式 · 人工修订、批注与拒绝反馈 |
|---|---|
| ![暗色模式 AI 建议态](docs/screenshots/dark-ai.png) | ![暗色模式人工修订态](docs/screenshots/dark-human.png) |

---

## v2.0 核心特性

- **原位事务级修订内核**：基于 ProseMirror 事务直接捕获增删改，待审删除原位保留原始段落与块级结构——跨多段删除绝不掉进标题、绝不粘连段落，整次跨段删除合并为 1 张卡片并支持一次 `⌘Z` 完整还原。
- **源位置保留 Markdown 回写**：仅重建实际改动片段，未改动部分原样保留原始 Markdown 语法（分隔线、粗体、列表符、空白），彻底告别回写乱码与重复段落静默丢失；完整保护中文 IME 拼字输入。
- **中文括号 URL 精准断链**：统一修复 Markdown 导入、实时输入、粘贴与 AI 建议四条链路，全角/半角括号紧跟中文不再被误吞进超链接。
- **纸面级长文排版与克制修订视觉**：`740px` 黄金阅读行宽（每行 36–42 汉字）；整段/多段删除改用「左侧 2px 低饱和红竖线 + 极轻雾红底」，告别满屏刺眼粗红横线；暖白纸感 / 暗色双主题一键切换并记住偏好。
- **页边不遮挡批注 & 双向避让卡片**：选中文字后在正文右侧页边留白浮现 `[+]` 批注按钮（支持 `⌘⌥M`），绝不遮挡上一行文字；右侧卡片静息态轻盈紧凑、聚焦态平滑展开，以当前聚焦卡片为中心双向避让不漂移。
- **零弹窗多轮协作闭环**：支持通过 `aidoc open` 按需冷启动、关窗即彻底退出（0 后台常驻），后续轮次走 `.aidoc/inbox|outbox` 文件通道 + T3 原生自动唤醒，同时保留精简的 3 个标准 MCP 工具。

---

## 安装与快速启动（源码构建）

> 当前版本通过源码克隆构建运行（尚未发布 npm 全局包，**请勿使用 `npx aidoc-collab`**）。

环境要求：**Node.js >= 22.13**，以及支持 Electron 的图形桌面（macOS / Windows / Linux）。

```sh
git clone https://github.com/imfishink/aidoc-collab.git
cd aidoc-collab
npm ci
npm run build
```

### 方式一：注册 `aidoc` 命令，从任意 AI 会话一键打开（推荐）

将构建好的 CLI 软链到已在 `PATH` 中的目录（例如 `~/.local/bin/aidoc`），或把 `packages/mcp-server/bin` 加入 `PATH`：

```sh
ln -sf "$PWD/packages/mcp-server/dist/cli.js" "$HOME/.local/bin/aidoc"
```

配置完成后：
- 在 T3 Code（`auto` 模式）等具备本地命令执行能力的 AI 宿主中，只需把 [aidoc-collab Skill](skill/aidoc-collab/SKILL.md) 提供给 AI，对话里说一句「打开这篇稿子」，AI 即可静默执行 `aidoc open` 直接弹出窗口并自动绑定当前会话；
- 也可以手动在终端运行：

```sh
aidoc open "./文稿.md"
aidoc open --request b7b19511-ff75-49dd-8fff-c02dd5597dd0
```

`aidoc open` 会按需冷启动桌面端，自动读取环境中的 `T3CODE_THREAD_ID` 绑定原会话（顶栏亮起「已连 AI」），收到打开确认后立即退出。关掉最后一个窗口即彻底退出应用、无后台常驻，重开同一文档会自动恢复审阅进度与草稿。

### 方式二：直接启动桌面端或内置演示

```sh
npm start                  # 启动桌面端，点击「打开本地 Markdown」离线修订
npm start -- --demo=ai     # 打开内置演示：AI 同因建议与联动
npm start -- --demo=human  # 打开内置演示：人工改字、纯批注与拒绝反馈
```

切换演示前请先退出正在运行的应用。

---

## 主题切换与快捷键

- **双主题切换**：点击标题栏右上角的太阳 / 月亮图标即可切换暖白亮色与暗色主题，偏好自动保存并在冷启动时恢复。也可通过 `--theme=light` 或 `--theme=dark` 临时覆盖本次启动主题。
- **常用快捷键**：
  - `⌘⌥M`：为当前选区添加批注
  - `⌘Enter`：在理由/批注输入框内确认并返回正文
  - `Esc`：关闭浮层或退出输入焦点
  - `⌘Z` / `⌘⇧Z`：撤销 / 重做（纯净预览与历史版本切换不污染撤销栈）

---

## 审阅工作流

1. **先审 AI 建议**：有待审的 AI 建议时，每处建议在对应原文右侧各有一张贴边卡片，可逐条采纳或拒绝；同因建议使用同色上标与组徽章，悬停任意一处同步点亮整组，组内 ≥2 处待审时提供「整组采纳 / 整组拒绝」。拒绝时可就地选填一句理由（回车直接跳过）。
2. **自动进入人工修订**：审完最后一处 AI 建议后，自动无缝开放基于最新干净稿的人工改字、删除、插入与纯批注。点击卡片上的「撤销」恢复原文，「删除」移除纯批注与高亮；刚才附了理由的拒绝反馈会一并攒入待提交列表，纯拒绝反馈也可单独提交。
3. **提交与等待 AI**：点击右上角「提交给 AI」写入不可变 `.aidoc/outbox/<submissionId>.json` 快照，正文进入只读「等待 AI 回复中…」状态（随时可点「继续编辑」解锁），并自动通知已绑定的 T3 会话；收到 AI 下一轮建议后自动解锁进入审阅。

---

## 协作协议与 MCP 接入

### 文件通道（推荐，零审批弹窗）

将 [aidoc-collab Skill](skill/aidoc-collab/SKILL.md) 提供给 T3 Code、Codex CLI、Claude Code 或其他可读写工作区的 AI 宿主：
- AI 按协议将同因建议原子写入原稿同目录 `.aidoc/inbox/<requestId>.json`，桌面端自动消费并移入 `inbox/processed/`（当前轮未审完时自动排队防覆盖）；
- 创作者点击「提交给 AI」后写入 `.aidoc/outbox/<submissionId>.json`（含 `submission.ungrouped` 与 `submission.rejectedSuggestions`），通过本机 `t3 thread send` 自动唤醒已绑定的原会话；
- 绑定配置独立保存在 `~/.aidoc-collab/bindings.json`，工作区内任何 `.aidoc/inbox/` 或 `.aidoc/open/` 文件均严禁携带或篡改绑定字段。

### MCP 通道（精简 3 工具）

- `start_review`：打开桌面审阅并可选投递建议（默认 `waitForUser: false` 立即返回，可透传受信任的 `t3ThreadId` 自动绑定）；
- `get_review_state`：只读查询当前版本、历史、修订与理由；
- `get_submission`：只读查询正式提交记录（默认返回最新一份）。

#### T3 Code 配置

添加名为 `aidoc-collab` 的本地 stdio MCP（将 `/绝对路径/aidoc-collab` 替换为你的实际克隆路径）：

```json
{
  "command": "node",
  "args": ["/绝对路径/aidoc-collab/packages/mcp-server/dist/cli.js"]
}
```

#### Claude Code 配置

合并到项目根目录 `.mcp.json`（或运行 `claude mcp add --transport stdio --scope project aidoc-collab -- node "/绝对路径/aidoc-collab/packages/mcp-server/dist/cli.js"`）：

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

---

## 验证与跨平台 CI

本地全量验证（覆盖 **92 项单元测试 + 14 条真实 Electron E2E**、Skill 格式与 MCP `stdio` 冷启动校验、6 项多 Agent 离线自测）：

```sh
npm run build
npm run typecheck
npm run verify:skill-mcp
npm run eval:agents:dry
AIDOC_HEADLESS=1 npm test
AIDOC_HEADLESS=1 npm run test:e2e
```

### GitHub Actions 多平台与多 Agent 评测

- **多平台回归**（`.github/workflows/ci-cross-platform.yml`）：在 `push` / `pull_request` 到 `main` 时自动执行 Skill/MCP 校验，并在 **Ubuntu（Xvfb）+ Windows + macOS** 三系统矩阵上跑通全量构建、类型检查、92 项单测与 14 条真实 Electron E2E。
- **多 Agent 冷启动评测**（`.github/workflows/eval-multi-agent.yml`）：仅支持手动触发（`workflow_dispatch`）以控制模型调用费用，支持在空白隔离环境中实测 Codex CLI（`CODEX_API_KEY` / `OPENAI_API_KEY`）与 Claude Code（`ANTHROPIC_API_KEY`）的自然触发、读拒绝反馈续轮与负例防误触。
- **本机订阅态 Codex 评测**：本机已在 Codex CLI 登录 ChatGPT 订阅账号时，可直接运行 `npm run eval:codex:local`（只读拷贝凭据至临时隔离目录并自动清理，零污染主力配置、零额外 API 费用）。

## License

[MIT](LICENSE)
