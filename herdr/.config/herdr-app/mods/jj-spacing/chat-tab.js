// The spacing dialog's Chat tab: how the chat view (jj-chat, cmd-i) shows a session. What of
// Claude's work is open from the start, the conversation's width and its text size.
// Kept as shared("jj-chat"), only what differs from the defaults.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { shared, setShared } from "herdr";
import { lit } from "./ui.js";

const KEY = "jj-chat";
// jj-chat/settings.js's DEFAULTS.
const DEFAULTS = { edits: "folded", commands: "folded", tools: "folded", images: "shown", width: 760, size: 14 };
const FOLDS = [["folded", "Folded"], ["open", "Open"]];
const ROWS = [
  { key: "edits", label: "Edits", options: FOLDS },
  { key: "commands", label: "Commands", options: FOLDS },
  { key: "tools", label: "Other tools", options: FOLDS },
  { key: "images", label: "Images", options: [["shown", "Shown"], ["folded", "Folded"]] },
  { key: "width", label: "Column width", min: 640, max: 1100, step: 20 },
  { key: "size", label: "Text size", min: 12, max: 17, step: 1 },
];

const valueOf = (key) => shared(KEY)?.[key] ?? DEFAULTS[key];

function set(key, value) {
  const { [key]: _, ...rest } = shared(KEY) ?? {};
  setShared(KEY, value === DEFAULTS[key] ? rest : { ...rest, [key]: value });
}

function change(row, by) {
  if (!row.options) return set(row.key, Math.max(row.min, Math.min(row.max, valueOf(row.key) + by * row.step)));
  const i = row.options.findIndex(([v]) => v === valueOf(row.key));
  set(row.key, row.options[(i + by + row.options.length) % row.options.length][0]);
}

export function chatKey(view, e) {
  const n = ROWS.length;
  const at = view.chat ?? 0;
  if (e.key === "up" || e.key === "k") view.chat = (at + n - 1) % n;
  else if (e.key === "down" || e.key === "j") view.chat = (at + 1) % n;
  else if (["left", "h", "-"].includes(e.key)) change(ROWS[at], -1);
  else if (["right", "l", "+", "="].includes(e.key)) change(ROWS[at], 1);
  else return false;
  return true;
}

export function chatTab(view, t, segmented) {
  const at = view.chat ?? 0;
  const button = (r, i, by) => div().id(`chat-${r.key}-${by}`).size(24).flex_none().flex().items_center().justify_center().rounded(6)
    .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => { view.chat = i; change(r, by); cx.notify(); })
    .child(svg(`mods/workspace-chrome/${by < 0 ? "minus" : "plus"}.svg`).size(12));
  const row = (r, i) => h_flex().id(`chat-${r.key}`).h(34).px(8).gap(6).flex_none().items_center().rounded(7)
    .when(i === at, (el) => el.bg(lit(t)))
    .on_click((_e, cx) => { view.chat = i; cx.notify(); })
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.label))
    .children(r.options
      ? [segmented(t, `chat-${r.key}`, r.options, valueOf(r.key), (v) => { view.chat = i; set(r.key, v); })]
      : [button(r, i, -1), div().w(58).flex_none().text_center().text_color(t.foreground).child(`${valueOf(r.key)} px`), button(r, i, 1)]);
  const section = (name) => div().px(8).pt(6).flex_none().text_size(11).text_color(t.dim).child(name);
  const note = div().px(8).pt(10).flex_none().text_size(11.5).text_color(t.dim)
    .child("The chat view (⌘I) shows every pane with Claude as a conversation instead of its terminal. Folded, tool calls next to each other are one line, and a click opens it. Open, an edit shows its diff and a command its output as they come. Images are the screenshots and image files Claude looks at: shown, they're small under the line, folded or not.");
  return {
    children: [section("Claude's work"), ...ROWS.slice(0, 4).map(row), section("Conversation"), ...ROWS.slice(4).map((r, i) => row(r, i + 4)), note],
    rowAt: [1, 2, 3, 4, 6, 7],
    at,
    gap: 4,
    reset: Object.keys(shared(KEY) ?? {}).length ? () => setShared(KEY, {}) : null,
    resetLabel: "Reset to defaults",
    hint: "↑↓ choose · ←→ change · tab spacing · esc close",
  };
}
