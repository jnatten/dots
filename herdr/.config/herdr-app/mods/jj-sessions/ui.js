// The look the menus share (cmd-k, cmd-o, the board, the spacing dialog, context menus): a
// search bar over a hairline, small section heads, rows lit with a faint accent, and a footer
// of keycaps. jj-spaces/ui.js is the original; jj-sessions, jj-open, jj-menu and jj-spacing
// keep a copy (Herdr won't load a module from outside a mod's folder): change this one, then
// copy it over.

import { div, svg } from "gpui-kit";
import { h_flex, Input } from "gpui-base";

export const ROW = 34;
export const HEAD = 28;

export const icon = (name) => `mods/workspace-chrome/${name}.svg`;

// A picked row: the theme's accent, faint (a #rrggbb accent takes an alpha), else its selection.
export const lit = (t) => (/^#[0-9a-f]{6}$/i.test(t.accent ?? "") ? `${t.accent}26` : t.selected);

// Across the top: a search icon, the input, what's searched as a small tag, and a hairline under it.
export function searchBar(t, input, label) {
  return h_flex().h(48).flex_none().px(16).gap(11).items_center().border_b_1().border_color(t.border)
    .child(svg(icon("search")).size(16).flex_none().text_color(t.dim))
    .child(Input.new(input).flex_1().h_full().text_size(14.5).text_color(t.foreground))
    .when(Boolean(label), (el) => el.child(div().flex_none().px(7).py(2).rounded(6).bg(t.hover).text_size(11).text_color(t.muted).child(label)));
}

// A section's head in a list: its name, then a count or a note.
export function sectionHead(t, name, note) {
  return h_flex().h(HEAD).px(10).pt(6).flex_none().gap(6).items_center().text_size(11)
    .child(div().font_medium().text_color(t.muted).child(name))
    .when(note !== undefined && note !== null && note !== "", (el) => el.child(div().text_color(t.dim).child(String(note))));
}

// A list row's frame: lit while picked, a soft hover otherwise.
export function rowFrame(t, id, on, height = ROW) {
  return h_flex().id(id).h(height).flex_none().px(10).gap(10).items_center().rounded(8).cursor_pointer()
    .when(on, (el) => el.bg(lit(t)))
    .when(!on, (el) => el.hover((s) => s.bg(t.hover)));
}

// A key as a keycap.
export const kbd = (t, key) => div().flex_none().h(18).min_w(18).px(5).flex().items_center().justify_center().rounded(5)
  .border_1().border_color(t.border).bg(t.hover).text_size(10.5).text_color(t.muted).child(key);

// What reads as a key in a hint: a combination, an arrow, esc, tab, space, hjkl, j/k or one letter.
const KEYISH = /[\^⌘⌥⇧⌃↵←→↑↓⌫]|^(esc|tab|space|hjkl|enter)$|^[a-z]\/[a-z]$|^[^\d\s]$/i;

// "↵ open · ^D ^U half page · esc close" as keycaps, each part's leading keys with its words; a
// part that's only words stays words. Too many for the width, the last ones are cut off.
export function keys(t, hint) {
  const parts = (hint ?? "").split(" · ").map((s) => s.trim()).filter(Boolean).map((s) => {
    const words = s.split(/\s+/);
    let n = 0;
    while (n < words.length - 1 && KEYISH.test(words[n])) n++;
    return [words.slice(0, n), words.slice(n).join(" ")];
  });
  return h_flex().min_w(0).overflow_hidden().gap(10).items_center().children(parts.map(([ks, words]) => h_flex().flex_none().gap(4).items_center()
    .children(ks.map((k) => kbd(t, k)))
    .child(div().ml(1).text_color(t.dim).child(words))));
}

// Across the bottom, over a hairline: a note on the left (an error in red), the keys on the right.
export function footer(t, hint, note, error) {
  return h_flex().h(38).flex_none().px(14).gap(14).items_center().border_t_1().border_color(t.border).text_size(11.5)
    .child(div().flex_1().min_w(0).truncate().text_color(error ? t.blocked : t.dim).child(error || note || ""))
    .child(keys(t, hint));
}
