// opencode-mcopy — multi-select copy for OpenCode TUI
// https://github.com/our0boros/opencode-mcopy
//
// Install: place this file at ~/.config/opencode/plugins/mcopy/tui.tsx
// Usage:   /mcopy, command palette "Multi-select copy messages (mcopy)",
//          or <leader>shift+y (Ctrl+X then Shift+Y by default).

import { Plugin, usePlugin } from "@opencode/plugin/tui"
import type { KeyEvent } from "@opentui/core"
import { useKeyboard, useTerminalDimensions } from "@opentui/solid"
import { createMemo, createSignal, For } from "solid-js"
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"

type Role = "user" | "assistant" | "summary"

type Item = {
  messageID: string
  role: Role
  text: string
  time: number
}

const ROLE_LABEL: Record<Role, string> = {
  user: "User",
  assistant: "Asst",
  summary: "Sum ",
}

function pad2(n: number) {
  return n < 10 ? `0${n}` : String(n)
}

function formatTime(ms: number) {
  const d = new Date(ms)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function charWidth(ch: string) {
  const cp = ch.codePointAt(0)!
  if (
    cp >= 0x1100 &&
    (cp <= 0x115f ||
      cp === 0x2329 ||
      cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1faff) ||
      (cp >= 0x20000 && cp <= 0x3fffd))
  ) {
    return 2
  }
  return 1
}

function truncate(text: string, maxCols: number) {
  if (maxCols <= 0) return ""
  let width = 0
  let out = ""
  for (const ch of text) {
    const w = charWidth(ch)
    if (width + w > maxCols - 1) return out + "…"
    out += ch
    width += w
  }
  return out
}

function oneLine(text: string, maxCols: number) {
  return truncate(text.replace(/\s+/g, " ").trim(), maxCols)
}

function previewLines(text: string, maxCols: number, maxLines: number) {
  const lines = text
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  const out = lines.slice(0, maxLines).map((line) => truncate(line, maxCols))
  return out.length > 0 ? out : [""]
}

function collectItems(messages: any[]): Item[] {
  const items: Item[] = []
  for (const msg of messages ?? []) {
    if (msg.type === "user") {
      const text = String(msg.text ?? "").trim()
      if (text) items.push({ messageID: msg.id, role: "user", text, time: msg.time?.created ?? 0 })
      continue
    }
    if (msg.type === "assistant") {
      const text = (msg.content ?? [])
        .filter((part: any) => part.type === "text" && typeof part.text === "string")
        .map((part: any) => part.text)
        .join("\n")
        .trim()
      if (text) items.push({ messageID: msg.id, role: "assistant", text, time: msg.time?.created ?? 0 })
      continue
    }
    if (msg.type === "compaction" && msg.status === "completed" && String(msg.summary ?? "").trim()) {
      items.push({
        messageID: msg.id,
        role: "summary",
        text: String(msg.summary).trim(),
        time: msg.time?.created ?? 0,
      })
    }
  }
  return items
}

function buildText(items: Item[], selected: Set<number>) {
  const chosen = items.filter((_, index) => selected.has(index))
  if (chosen.length === 1) return chosen[0]!.text
  return chosen
    .map((item) => `## ${item.role === "user" ? "User" : "Assistant"}\n\n${item.text}`)
    .join("\n\n")
}

function runClipboardCommand(cmd: string, args: string[], input?: string | Buffer) {
  try {
    const result = spawnSync(cmd, args, { input: input ?? "", timeout: 4000 })
    return result.status === 0
  } catch {
    return false
  }
}

function writeSystemClipboard(text: string) {
  if (process.platform === "linux") {
    const clipExe = ["/mnt/c/Windows/System32/clip.exe", "/mnt/c/WINDOWS/System32/clip.exe"].find(existsSync)
    if (clipExe) return runClipboardCommand(clipExe, [], Buffer.from(text, "utf16le"))
    if (process.env.WAYLAND_DISPLAY && runClipboardCommand("wl-copy", [], text)) return true
    if (runClipboardCommand("xclip", ["-selection", "clipboard"], text)) return true
    if (runClipboardCommand("xsel", ["--clipboard", "--input"], text)) return true
  }
  if (process.platform === "darwin" && runClipboardCommand("pbcopy", [], text)) return true
  if (process.platform === "win32" && runClipboardCommand("clip", [], text)) return true
  return false
}

async function copyToClipboard(context: any, text: string) {
  if (writeSystemClipboard(text)) return true
  try {
    const renderer = context.renderer
    if (typeof renderer?.copyToClipboardOSC52 === "function") {
      const supported = typeof renderer.isOsc52Supported === "function" ? renderer.isOsc52Supported() : true
      if (!supported) return false
      return renderer.copyToClipboardOSC52(text) === true
    }
  } catch {
    return false
  }
  return false
}

function currentSessionID(context: any): string | undefined {
  const route = context.ui.router.current()
  if (route?.type === "session") return route.sessionID
  try {
    const active = context.ui.tabs.list().find((tab: any) => tab.active)
    if (active?.sessionID) return active.sessionID
  } catch {}
  return undefined
}

function initialCursor(items: Item[]) {
  for (let i = items.length - 1; i >= 0; i--) {
    const role = items[i]!.role
    if (role === "assistant" || role === "summary") return i
  }
  return Math.max(0, items.length - 1)
}

function Picker(props: { items: Item[] }) {
  const context = usePlugin()
  const theme = context.theme
  const dims = useTerminalDimensions()
  const total = props.items.length

  const [cursor, setCursor] = createSignal(initialCursor(props.items))
  const [selected, setSelected] = createSignal<Set<number>>(new Set<number>())
  const [status, setStatus] = createSignal("")
  const [busy, setBusy] = createSignal(false)

  const maxCols = () => Math.max(40, Math.min(104, dims().width - 12))
  const visibleRows = () => Math.max(4, Math.min(16, dims().height - 15))

  const top = createMemo(() => {
    const rows = visibleRows()
    const c = cursor()
    if (total <= rows) return 0
    return Math.max(0, Math.min(total - rows, c - Math.floor(rows / 2)))
  })

  const rows = createMemo(() => {
    const start = top()
    const end = Math.min(total, start + visibleRows())
    const out: number[] = []
    for (let i = start; i < end; i++) out.push(i)
    return out
  })

  const selectedItems = createMemo(() => props.items.filter((_, index) => selected().has(index)))
  const selectedText = createMemo(() => buildText(props.items, selected()))

  function toggle(index: number) {
    const next = new Set(selected())
    if (next.has(index)) next.delete(index)
    else next.add(index)
    setSelected(next)
    setStatus("")
  }

  function moveTo(index: number) {
    setCursor(Math.max(0, Math.min(total - 1, index)))
  }

  function selectAll() {
    if (selected().size === total) setSelected(new Set<number>())
    else setSelected(new Set(props.items.map((_, index) => index)))
    setStatus("")
  }

  function selectUsers() {
    const next = new Set<number>()
    props.items.forEach((item, index) => {
      if (item.role === "user") next.add(index)
    })
    setSelected(next)
    setStatus("")
  }

  function invert() {
    const next = new Set<number>()
    props.items.forEach((_, index) => {
      if (!selected().has(index)) next.add(index)
    })
    setSelected(next)
    setStatus("")
  }

  async function submit() {
    if (busy()) return
    const chosen = selectedItems()
    const single = chosen.length === 0
    const text = single ? (props.items[cursor()]?.text ?? "") : selectedText()
    if (!text) return
    setBusy(true)
    const ok = await copyToClipboard(context, text)
    setBusy(false)
    if (!ok) {
      setStatus("Copy failed: no clipboard tool available")
      context.ui.toast.show({ message: "Copy failed: no clipboard tool available", variant: "error" })
      return
    }
    const count = single ? 1 : chosen.length
    context.ui.dialog.clear()
    context.ui.toast.show({
      message: `Copied ${count} ${count === 1 ? "message" : "messages"} (${text.length} chars)`,
      variant: "success",
    })
  }

  useKeyboard((key: KeyEvent) => {
    const name = key.name
    if (name === "escape" || (name === "q" && !key.ctrl)) {
      key.preventDefault()
      context.ui.dialog.clear()
      return
    }
    if (name === "up" || (name === "k" && !key.ctrl)) {
      key.preventDefault()
      moveTo(cursor() - 1)
      return
    }
    if (name === "down" || (name === "j" && !key.ctrl)) {
      key.preventDefault()
      moveTo(cursor() + 1)
      return
    }
    if (name === "pageup") {
      key.preventDefault()
      moveTo(cursor() - visibleRows())
      return
    }
    if (name === "pagedown") {
      key.preventDefault()
      moveTo(cursor() + visibleRows())
      return
    }
    if (name === "home") {
      key.preventDefault()
      moveTo(0)
      return
    }
    if (name === "end") {
      key.preventDefault()
      moveTo(total - 1)
      return
    }
    if (name === "space" || name === " " || key.sequence === " ") {
      key.preventDefault()
      toggle(cursor())
      return
    }
    if (name === "return" || name === "enter") {
      key.preventDefault()
      void submit()
      return
    }
    if (name === "a" && !key.ctrl && !key.meta) {
      key.preventDefault()
      selectAll()
      return
    }
    if (name === "u" && !key.ctrl && !key.meta) {
      key.preventDefault()
      selectUsers()
      return
    }
    if (name === "i" && !key.ctrl && !key.meta) {
      key.preventDefault()
      invert()
      return
    }
  })

  return (
    <box
      flexDirection="column"
      gap={0}
      width="100%"
      backgroundColor={theme.background.raised.base}
      border
      borderStyle="rounded"
      borderColor={theme.border.base}
      paddingLeft={1}
      paddingRight={1}
    >
      <text fg={theme.text.base}>
        {`[${selected().size > 0 ? "x" : " "}] mcopy · ${total} messages · ${cursor() + 1}/${total}`}
      </text>
      <text fg={theme.text.muted}>
        {"↑↓/jk move  Space toggle  a all/none  u users  i invert  Enter copy  Esc cancel"}
      </text>
      <text fg={theme.text.faint}>{"─".repeat(Math.max(10, Math.min(dims().width - 12, 100)))}</text>
      <For each={rows()}>
        {(index) => {
          const item = () => props.items[index]!
          const active = () => cursor() === index
          const checked = () => selected().has(index)
          const preview = () => oneLine(item().text, Math.max(16, maxCols() - 26))
          return (
            <box backgroundColor={active() ? theme.background.raised.high : undefined}>
              <text fg={theme.text.base}>
                {`${active() ? "❯" : " "} ${checked() ? "[x]" : "[ ]"} ${ROLE_LABEL[item().role]} ${formatTime(item().time)}  ${preview()}`}
              </text>
            </box>
          )
        }}
      </For>
      <text fg={theme.text.faint}>{"─".repeat(Math.max(10, Math.min(dims().width - 12, 100)))}</text>
      <For each={previewLines(props.items[cursor()]?.text ?? "", maxCols() - 2, 3)}>
        {(line) => <text fg={theme.text.muted}>{`  ${line}`}</text>}
      </For>
      <text fg={status() ? theme.text.feedback.error.base : theme.text.muted}>
        {status() ||
          (selected().size > 0
            ? `${selected().size} selected · ~${selectedText().length} chars${busy() ? " · copying…" : ""}`
            : `0 selected · Enter copies current item, Space toggles${busy() ? " · copying…" : ""}`)}
      </text>
    </box>
  )
}

async function openPicker(context: any) {
  const sessionID = currentSessionID(context)
  if (!sessionID) {
    context.ui.toast.show({ message: "Use /mcopy inside a session", variant: "warning" })
    return
  }
  try {
    await context.data.session.message.sync(sessionID)
  } catch {}
  const messages = context.data.session.message.list(sessionID) ?? []
  const items = collectItems(messages)
  if (items.length === 0) {
    context.ui.toast.show({ message: "No copyable text messages in this session", variant: "warning" })
    return
  }
  context.ui.dialog.show(() => <Picker items={items} />, () => {})
  context.ui.dialog.set({ size: "xlarge", centered: true })
}

export default Plugin.define({
  id: "mcopy",
  setup(context) {
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "mcopy",
          title: "Multi-select copy messages (mcopy)",
          group: "Session",
          palette: true,
          bind: "<leader>shift+y",
          slash: { name: "mcopy" },
          run: () => openPicker(context),
        },
      ],
      bindings: ["mcopy"],
    }))
  },
})
