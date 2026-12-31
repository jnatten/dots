// What's over the input while you go back to an earlier message (esc esc): your messages, the newest nearest
// the input, then what Claude can restore for the one picked (rewind.js).
// `back` is main.js' { stage: "pick" | "opening" | "options" | "going", prompts, at, id, options, notes, pick }.

import { div, svg } from "gpui-kit";
import { h_flex, Scrollbar, v_flex, v_virtual_list } from "gpui-base";

const ROW = 30;
const one = (text) => text.replace(/\s+/g, " ").trim();

function ago(at) {
  const s = Date.now() / 1000 - at;
  return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
}

export function backPanel(back, t, { bottom, height, scroll, pick, choose, leave }) {
  const lit = /^#[0-9a-f]{6}$/i.test(t.accent ?? "") ? `${t.accent}26` : t.selected;
  const panel = (h) => v_flex().id("go-back").absolute().left(0).right(0).bottom(bottom).p(5).rounded(12).border_1().border_color(t.border).bg(t.popover ?? t.surface).shadow_lg()
    .when(Boolean(h), (el) => el.h(h)).on_click((_e, cx) => cx.stop_propagation());
  const head = (text, keys) => h_flex().w_full().h(26).flex_none().px(9).gap(10).items_center().text_size(11.5).text_color(t.dim)
    .child(div().flex_1().min_w(0).truncate().child(text)).child(div().flex_none().child(keys));
  const message = () => one(back.prompts.find((p) => p.id === back.id)?.text ?? "").slice(0, 200);

  if (back.stage === "pick") {
    const row = (p, i) => h_flex().w_full().h(ROW).pl(9).pr(16).gap(10).items_center().rounded(8).cursor_pointer()
      .when(i === back.at, (el) => el.bg(lit)).when(i !== back.at, (el) => el.hover((s) => s.bg(t.hover)))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(one(p.text).slice(0, 300)))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(p.at)));
    return panel(Math.min(height, back.prompts.length * ROW + 38))
      .child(head("Go back to before…", "↵ choose · esc close"))
      .child(div().relative().w_full().flex_1().min_h(0)
        .child(v_virtual_list("go-back-list", back.prompts.length, ROW, (i) => back.prompts[i].id, ({ start, end }) => back.prompts.slice(start, end).map((p, k) => row(p, start + k)))
          .size_full().track_scroll(scroll).on_item_click((id, cx) => pick(id, cx)))
        .child(Scrollbar.vertical("go-back-list").absolute().inset_0()));
  }
  if (back.stage !== "options") {
    return panel().child(head(`Go back to before “${message()}”`, ""))
      .child(h_flex().w_full().h(ROW).px(9).gap(9).items_center().text_size(13).text_color(t.muted)
        .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900))
        .child(back.stage === "going" ? "Going back…" : "Asking Claude what it can restore…"));
  }
  const option = (text, i, on) => h_flex().id(`go-back-${i}`).w_full().h(ROW).px(9).items_center().rounded(8).cursor_pointer().text_size(13).text_color(t.foreground)
    .when(i === back.pick, (el) => el.bg(lit)).when(i !== back.pick, (el) => el.hover((s) => s.bg(t.hover))).on_click(on).child(text);
  return panel().child(head(`Go back to before “${message()}”`, "↵ choose · esc close"))
    .children(back.notes.map((n) => div().w_full().px(9).pb(6).text_size(12).text_color(n.startsWith("⚠") ? t.blocked : t.muted).child(n)))
    .children(back.options.map((o, i) => option(o.text, i, (_e, cx) => choose(o, cx))))
    .child(option("Cancel", back.options.length, (_e, cx) => leave(cx)));
}
