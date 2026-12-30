// The conversation's images: those you pasted, and the screenshots and image files Claude looked at.
// chat.mjs writes each to a file named by its content, here in jj-cache/chat in Herdr's home (image()
// takes only paths in there), on another machine in ~/.cache/herdr-chat/images, fetched from there. They're
// drawn from a small copy, since a screenshot takes some 15 MB when drawn: a click draws it in full.

import { div, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome, exec } from "herdr";

const DIR = "jj-cache/chat";
const SMALL = 640;
const MOST = 7;
const BATCH = 6;
const DAY = 86_400_000;

const drawn = {}; // by file: the path to draw, "" while it's being made
const checked = {}; // by file: when it was last seen to be there, as chat.mjs removes those not read for a week

export const imageDir = () => `${appHome()}/${DIR}`;

const FETCH = `cd "$1" || exit 1
on=$2; most=$3; shift 3
unset HC_TERMINAL_ID; PATH="$HOME/.local/bin:$PATH"
mkdir -p small
if [ -n "$on" ]; then
  for f; do
    [ -s "$f" ] || { hc exec --on "$on" -- sh -c 'exec cat "$HOME/.cache/herdr-chat/images/$1"' sh "$f" > "$f.part" && mv "$f.part" "$f" || rm -f "$f.part"; } &
  done
  wait
fi
todo=
for f; do [ -s "small/$f" ] || todo="$todo $f"; done
[ -z "$todo" ] || sips -Z "$most" $todo --out small >/dev/null 2>&1
touch -c "$@"
for f; do [ -s "small/$f" ] && echo "small/$f" || { [ -s "$f" ] && echo "$f"; }; done`;

// Makes what's needed to draw these, the last ones first; `done` is called as they come.
export async function prepare(images, on, done) {
  const files = [];
  for (const im of images.toReversed()) {
    if (Date.now() - (checked[im.file] ?? 0) < DAY) continue;
    checked[im.file] = Date.now();
    const small = !on && Math.max(im.w, im.h) <= SMALL;
    drawn[im.file] = small ? `${DIR}/${im.file}` : (drawn[im.file] ?? "");
    if (!small) files.push(im.file);
  }
  for (let i = 0; i < files.length; i += BATCH) {
    const some = files.slice(i, i + BATCH);
    const r = await exec("sh", ["-c", `mkdir -p "$1"; ${FETCH}`, "sh", imageDir(), on ?? "", String(SMALL), ...some], { timeout: 60000 }).catch(() => null);
    const made = new Set((r?.stdout ?? "").split("\n"));
    for (const f of some) {
      const path = [`small/${f}`, f].find((p) => made.has(p));
      // Asked for again with the next read that has it.
      if (path) drawn[f] = `${DIR}/${path}`;
      else delete drawn[f], delete checked[f];
    }
    done();
  }
}

// A row of them, `height` high until clicked; more than MOST wait behind a "+n".
export function imageRow(view, id, images, t, cfg, { height, end = false }) {
  const wide = Math.min(cfg.width, view.wide ?? cfg.width) - (end ? 0 : 32);
  const all = view.isOpen(`${id}-all`, images.length <= MOST);
  const shown = all ? images : images.slice(-MOST);
  const one = (im, i) => {
    const key = `${id}-${im.file}-${i}`;
    const open = view.isOpen(key, false);
    const scale = Math.min(1, wide / im.w, open ? 1 : height / im.h);
    const [w, h] = [Math.max(20, Math.round(im.w * scale)), Math.max(20, Math.round(im.h * scale))];
    const path = open && drawn[im.file] ? `${DIR}/${im.file}` : drawn[im.file];
    return div().id(key).w(w).h(h).flex_none().rounded(8).overflow_hidden().bg(t.hover).border_1().border_color(t.border).cursor_pointer()
      .tooltip(open ? "Make it small again (⌘-click opens it in Preview)" : "Enlarge (⌘-click opens it in Preview)")
      .on_click((e, cx) => {
        if (e.modifiers?.platform) return void exec("open", [`${imageDir()}/${im.file}`]).catch(() => {});
        view.toggle(key, open);
        cx.notify();
      })
      .when(Boolean(path), (el) => el.child(image(path).size_full().rounded(7)));
  };
  return h_flex().w_full().flex_wrap().gap(6).items_end().when(end, (el) => el.justify_end())
    .when(!all, (el) => el.child(div().id(`${id}-more`).h(height).px(14).flex().items_center().rounded(8).bg(t.hover).text_size(cfg.size - 1).text_color(t.muted).cursor_pointer()
      .tooltip("Show them all").on_click((_e, cx) => { view.toggle(`${id}-all`, false); cx.notify(); }).child(`+${images.length - MOST}`)))
    .children(shown.map(one));
}
