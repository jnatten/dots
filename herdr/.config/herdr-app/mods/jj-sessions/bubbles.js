// A conversation in a preview, as the chat view lays it out (jj-chat/rows.js): your messages in a bubble
// on the right, the others' on the left. jj-sessions/bubbles.js is the original, jj-spaces keeps a copy
// (Herdr won't load a module from outside a mod's folder): change this one, then copy it over. broken() is
// the chat's.

import { div } from "gpui-kit";
import { v_flex } from "gpui-base";

// `body` in its bubble, edged in the accent while it's `on` (picked, or what was searched for), with a
// small `note` under it. k scales it all, as the exposé's cards are.
export function bubble(t, { mine, on = false, note = null, k = 1, tight = false }, body) {
  return v_flex().flex_none().w_full().gap(3 * k)
    .when(mine, (el) => el.items_end())
    .when(!mine, (el) => el.items_start())
    .child(v_flex().min_w(0).max_w(mine ? "82%" : "92%").px((tight ? 9 : 13) * k).py((tight ? 4 : 9) * k).gap(8 * k).rounded((tight ? 10 : 14) * k)
      .border_1().border_color(on ? t.accent : mine ? t.raised : t.border).bg(mine ? t.raised : t.background).child(body))
    .when(Boolean(note), (el) => el.child(div().px(6 * k).text_size(11 * k).text_color(t.dim).child(note)));
}

// A single newline is a line break, as in the terminal, where Markdown joins the lines.
const OPENS = /^\s*(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|>|\||```|~~~|={3,}\s*$|-{3,}\s*$)/;
export function broken(text) {
  let fence = false;
  const lines = text.split("\n");
  return lines.map((l, i) => {
    if (/^\s*(?:```|~~~)/.test(l)) {
      fence = !fence;
      return l;
    }
    const next = lines[i + 1];
    return fence || !l.trim() || !next?.trim() || OPENS.test(next) || /^\s*(?:#{1,6}\s|\|)/.test(l) ? l : `${l.trimEnd()}  `;
  }).join("\n");
}
