// The input's "/": the session's commands and skills (chat.mjs reads what the herdr-status Claude Code
// mod's commands.ts listed), picked in a list over the input. And whether a command has opened a screen
// in the terminal, which then has Claude's prompt box no longer.

import { div } from "gpui-kit";
import { h_flex, Scrollbar, v_virtual_list } from "gpui-base";

const ROW = 30;
const ORDER = { user: 0, plugin: 1, builtin: 2, mcp: 3 };

// The command being typed, "" after a lone slash; null once there's a space after it.
export const typedCommand = (text) => text.match(/^\/([^\s/]*)$/)?.[1] ?? null;

// Those with the typed name first, then by the start of a word in it, then anywhere in it or in what
// it does. `sure` is a match on the name's start or a word's, which ↵ may run without it being picked.
export function matching(commands, typed) {
  const q = typed.toLowerCase();
  if (!q) return commands.map((c, i) => ({ c, i })).sort((a, b) => ORDER[a.c.source] - ORDER[b.c.source] || a.i - b.i).map(({ c }) => ({ ...c, sure: true }));
  const rank = (c) => {
    const name = c.name.toLowerCase();
    if (name === q) return 0;
    if (name.startsWith(q)) return 1;
    if (name.split(/[:_-]/).some((w, i, all) => all.slice(i).join("-").startsWith(q.replace(/[:_]/g, "-")))) return 2;
    if (name.includes(q)) return 3;
    return q.length > 2 && c.description.toLowerCase().includes(q) ? 4 : null;
  };
  return commands.map((c, i) => ({ c, i, r: rank(c) })).filter((x) => x.r !== null)
    .sort((a, b) => a.r - b.r || (a.r === 1 ? a.c.name.length - b.c.name.length : 0) || a.i - b.i)
    .map(({ c, r }) => ({ ...c, sure: r <= 2 }));
}

const from = (c) => (c.source === "user" ? "skill" : c.source === "plugin" ? c.plugin || "plugin" : c.source === "mcp" ? "MCP" : "");

export function commandList(found, at, t, { bottom, height, scroll, pick }) {
  const lit = /^#[0-9a-f]{6}$/i.test(t.accent ?? "") ? `${t.accent}26` : t.selected;
  const row = (c, i) => h_flex().w_full().h(ROW).px(9).gap(10).items_center().rounded(8).cursor_pointer()
    .when(i === at, (el) => el.bg(lit)).when(i !== at, (el) => el.hover((s) => s.bg(t.hover)))
    .child(div().flex_none().max_w("60%").truncate().text_size(13).text_color(t.foreground).child(`/${c.name}`))
    .when(Boolean(c.hint), (el) => el.child(div().flex_none().max_w(150).truncate().text_size(11.5).text_color(t.dim).child(c.hint)))
    .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(c.description.slice(0, 300).replace(/\s+/g, " ")))
    .when(Boolean(from(c)), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(from(c))));
  return div().id("commands").absolute().left(0).right(0).bottom(bottom).h(Math.min(height, found.length * ROW + 12)).p(5).rounded(12).border_1().border_color(t.border).bg(t.popover ?? t.surface).shadow_lg()
    .child(div().relative().size_full()
      .child(v_virtual_list("commands-list", found.length, ROW, (i) => found[i].name, ({ start, end }) => found.slice(start, end).map((c, k) => row(c, start + k)))
        .size_full().track_scroll(scroll).on_item_click((name, cx) => pick(found.find((c) => c.name === name), cx)))
      .child(Scrollbar.vertical("commands-list").absolute().inset_0()));
}

// Whether the terminal's screen has Claude's prompt box: two rules, the prompt under the first.
export function promptBoxIn(screen) {
  const lines = String(screen ?? "").split("\n");
  const rules = lines.flatMap((l, i) => (/^\s*─{4,}/.test(l) ? [i] : []));
  return rules.some((i) => /^\s*[❯>!#&]/.test(lines[i + 1] ?? "") && rules.at(-1) > i + 1);
}
