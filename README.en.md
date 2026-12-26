![aidoc-collab review demo](docs/screenshots/demo-review-loop.gif)

# aidoc-collab

A local desktop Markdown review editor for iterating on the same clean document with AI. [简体中文](README.md)

## Installation

Build and run from source:

```sh
git clone https://github.com/fishinklab/aidoc-collab.git
cd aidoc-collab
npm ci
npm run build
```

Symlink the CLI into your `PATH` to open any Markdown file with `aidoc open`:

```sh
ln -sf "$PWD/packages/mcp-server/dist/cli.js" "$HOME/.local/bin/aidoc"
aidoc open "./draft.md"
```

Or launch the desktop app and built-in demos directly:

```sh
npm start
npm start -- --demo=ai
npm start -- --demo=human
```

## Requirements

- Node.js 22.13 or later
- macOS, Windows, or Linux desktop environment (Electron)
- An AI host that can read and write workspace files (such as T3 Code, Codex CLI, or Claude Code)

## Features

### In-place revisions and two-stage review

When AI sends suggestions, the editor enters review mode first. You accept or reject items individually or by group, with an optional one-line reason when rejecting. Once all AI suggestions are resolved, the editor switches to human editing on the latest clean draft so you never mix pre-edit and post-edit versions.

Multi-paragraph deletions stay in their original paragraph blocks with a thin muted left bar instead of collapsing into neighboring headings, and a single `⌘Z` restores the entire operation. Submitting writes your edits, comments, and rejection reasons to `.aidoc/outbox/` and locks the draft while waiting for the next AI round.

![Light theme human revision view](docs/screenshots/light-human.png)

### Grouped reasoning and anchored margin cards

Edits sharing the same reason use a matching color and superscript badge. Hovering any highlighted text or card highlights the entire group together. Side cards stay aligned with their source lines, remain compact at rest, expand on focus, and shift around the active card without overlapping.

Selecting text reveals a margin comment button (`⌘⌥M`) in the right gutter without covering the line above. Bare URLs followed by CJK punctuation or text terminate cleanly at the URL boundary.

### Light and dark themes

Toggle between the warm paper light theme and dark theme from the top-right title bar icon. Your choice persists across cold launches, and `--theme=light` or `--theme=dark` overrides a single session.

![Dark theme AI suggestions view](docs/screenshots/dark-ai.png)

### Clean Markdown and file-based channel

Accepted changes write straight back to the original `.md` file with zero revision markup; version snapshots, comments, and drafts live in a sibling `<name>.review.json`.

Multi-round collaboration uses `.aidoc/inbox/` and `.aidoc/outbox/` alongside the document. Give [aidoc-collab Skill](skill/aidoc-collab/SKILL.md) to your AI host: the first launch runs `aidoc open` (picking up `T3CODE_THREAD_ID` automatically when launched from T3 Code), subsequent rounds refresh live while the window stays open, and submitting wakes the bound thread via `t3 thread send`. Closing the last window quits the app cleanly with no background daemon.

Three standard stdio MCP tools (`start_review`, `get_review_state`, `get_submission`) are also included for T3 Code and Claude Code.

## FAQ

<details>
<summary>Does aidoc-collab write revision markup into my .md file?</summary>

No. The original `.md` file stays plain Markdown and is only updated when you accept changes. Revisions, comments, reasons, and version history are stored separately in `<name>.review.json`.

</details>

<details>
<summary>How do I connect it to T3 Code or Claude Code?</summary>

For the file channel, add [skill/aidoc-collab/SKILL.md](skill/aidoc-collab/SKILL.md) to your host's skill directory and symlink `aidoc` into your `PATH`.

For MCP, register `aidoc-collab` as a local stdio server in T3 Code, or add this to `.mcp.json` in your project root:

```json
{
  "mcpServers": {
    "aidoc-collab": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/aidoc-collab/packages/mcp-server/dist/cli.js"]
    }
  }
}
```

</details>

<details>
<summary>What keyboard shortcuts are supported?</summary>

- `⌘⌥M`: add a comment on the current selection
- `⌘Enter`: confirm a reason input and return to the document
- `Esc`: dismiss the popover or exit input focus
- `⌘Z` / `⌘⇧Z`: undo / redo (switching preview or viewing history does not pollute the undo stack)

</details>

<details>
<summary>How do I run tests locally?</summary>

```sh
npm run build
npm run typecheck
npm run verify:skill-mcp
npm run eval:agents:dry
AIDOC_HEADLESS=1 npm test
AIDOC_HEADLESS=1 npm run test:e2e
```

If Codex CLI is signed in locally with a ChatGPT subscription, `npm run eval:codex:local` runs three isolated cold-start skill checks using a temporary read-only copy of your credentials.

</details>

<details>
<summary>Does the app stay running in the background after closing the window?</summary>

No. Closing the last window cleans up the local bridge and file watchers and exits completely. Reopening the document restores your saved review state and drafts.

</details>

## License

[MIT](LICENSE)
