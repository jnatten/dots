// What the sidebar's tree folds besides folders: spaces ("space:<id>"), tab headers ("tab:<id>")
// and agents' sub-agents ("agent:<address>"), in shared("tree.folded"), this Mac's (jj-state.json).
// A hovered row with something under it shows an arrow in place (foldArrow); a folded one says
// how many rows it hides. ctrl-a z folds every space, tab and agent; ctrl-a Z opens all, folders too.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, shared, setShared, spaces } from "herdr";

const KEEP = 500;

export const isFolded = (key) => (shared("tree.folded") ?? []).includes(key);

export function toggleFold(key) {
  const rest = (shared("tree.folded") ?? []).filter((k) => k !== key);
  setShared("tree.folded", isFolded(key) ? rest : [...rest, key].slice(-KEEP));
}

export function foldAll() {
  const sp = spaces();
  setShared("tree.folded", [...sp.map((s) => `space:${s.id}`), ...sp.flatMap((s) => (s.tabs ?? []).map((tab) => `tab:${tab.id}`)), ...agents().map((a) => `agent:${a.address}`)].slice(-KEEP));
}

export function unfoldAll() {
  setShared("tree.folded", []);
  setShared("space-folders.folded", []);
}

export function foldArrow(key, color, size = 11) {
  return h_flex().id(`fold-${key}`).flex_none().items_center().justify_center().cursor_pointer().text_color(color)
    .tooltip(isFolded(key) ? "Unfold" : "Fold")
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      toggleFold(key);
      cx.notify();
    })
    .child(svg(`mods/workspace-chrome/chevron-${isFolded(key) ? "right" : "down"}.svg`).size(size));
}

export const foldCount = (n, t) => div().flex_none().text_size(11).text_color(t.dim).child(`+${n}`);

// The row hovered (view.hoverRow, by its fold key), for its arrow.
export const hoverOn = (view, key) => (hovered, cx) => {
  const next = hovered ? key : view.hoverRow === key ? null : view.hoverRow;
  if (next === view.hoverRow) return;
  view.hoverRow = next;
  cx.notify();
};
