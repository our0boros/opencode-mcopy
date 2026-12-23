# opencode-mcopy

Multi-select copy popup for [OpenCode](https://opencode.ai) TUI.

OpenCode's built-in `messages.copy` (`<leader>y`) only copies the latest assistant text. `mcopy` opens a checkbox picker so you can copy any combination of user and assistant messages, in session order.

## Install

Clone directly into your global OpenCode plugins directory:

```sh
git clone https://github.com/our0boros/opencode-mcopy.git ~/.config/opencode/plugins/mcopy
```

Then run `/reload` in the OpenCode TUI (a restart also works). Tested with OpenCode v2.3.2.

## Usage

Open the picker with any of:

- slash command `/mcopy`
- command palette: **Multi-select copy messages (mcopy)**
- shortcut `<leader>shift+y` — `Ctrl+X` then `Shift+Y` by default

| Key | Action |
| --- | --- |
| `↑` / `↓` / `k` / `j` | Move cursor |
| `PageUp` / `PageDown` / `Home` / `End` | Page / jump |
| `Space` | Toggle checkbox on current message |
| `a` | Select all / clear all |
| `u` | Select only user messages |
| `i` | Invert selection |
| `Enter` | Copy selected messages (if none are checked, copies the highlighted message) |
| `Esc` / `q` | Cancel |

Notes:

- The cursor starts on the newest assistant (or compaction summary) message. With no checkboxes set, `<leader>shift+y` then `Enter` copies just that message, matching the old copy-latest behavior.
- One selected message is copied as plain text; multiple messages are joined as Markdown sections with `## User` / `## Assistant` headings.
- The list shows user messages, non-empty assistant text blocks, and completed compaction summaries. Tool calls and reasoning blocks are not included.

## Clipboard support

The plugin tries native clipboard tools first and falls back to terminal OSC 52:

1. WSL: `clip.exe` (UTF-16LE, safe for Chinese/Unicode)
2. Linux: `wl-copy`, `xclip`, `xsel`
3. macOS: `pbcopy`
4. Windows: `clip`
5. `.renderer.copyToClipboardOSC52(...)`

## Configuration

Change the shortcut in `tui.tsx`:

```ts
bind: "<leader>shift+y",
```

OpenCode's TUI plugin context (v2.3.2) does not expose an i18n API, so the UI strings are in English in `tui.tsx`.

## Built-in alternatives

- `messages.copy` (`<leader>y`): copy the last assistant text only
- `session.copy` (unbound by default): copy the whole session transcript; bind it in `cli.json` under `keybinds`
- `/export`: choose format, thinking/tools, and copy or save the transcript
