// The conversation's rows: your prompts as bubbles, Claude's replies as Markdown, and its tool calls,
// a run of folded ones as one line. A click on that lists its calls, a click on a call shows it: an
// edit as its diff, a command with its output.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { settings } from "herdr";
import { ansiLines } from "./ansi.js";
import { imageRow } from "./images.js";
import { opensAs } from "./settings.js";

const icon = (name) => `mods/workspace-chrome/${name}.svg`;
const mono = () => settings()?.font_family ?? "Menlo";
const tint = (color, alpha) => (/^#[0-9a-f]{6}$/i.test(color ?? "") ? color + alpha : color);

// Items as blocks, each one row: a prompt, a reply, a note, or tool calls next to each other, those
// the settings open on their own.
export function blocksOf(items, cfg) {
  const blocks = [];
  for (const it of items) {
    if (it.k !== "tool") blocks.push(it);
    else if (opensAs(it.name, cfg)) blocks.push({ k: "tools", id: it.id, tools: [it], open: true });
    else if (blocks.at(-1)?.k === "tools" && !blocks.at(-1).open) blocks.at(-1).tools.push(it);
    else blocks.push({ k: "tools", id: it.id, tools: [it], open: false });
  }
  return blocks;
}

function code(id, text, t, size) {
  return div().id(id).w_full().px(10).py(8).rounded(8).bg(t.hover).font_family(mono()).text_size(size).line_height(`${Math.round(size * 1.5)}px`).text_color(t.muted)
    .child(v_flex().children(text.split("\n").map((l) => div().min_h(Math.round(size * 1.5)).child(l.replace(/\t/g, "  ").replace(/^ +/, (s) => "\u00a0".repeat(s.length))))));
}

function diff(id, hunks, more, t, size) {
  const h = Math.round(size * 1.55);
  const line = (l) => {
    const sign = l[0] === "+" || l[0] === "-" ? l[0] : " ";
    const color = sign === "+" ? t.ansi2 : sign === "-" ? t.ansi1 : null;
    return h_flex().items_start().min_h(h).px(10).when(Boolean(color), (el) => el.bg(tint(color, "1a")))
      .child(div().w(14).flex_none().text_color(color ?? t.dim).child(sign))
      .child(div().flex_1().min_w(0).text_color(color ? t.foreground : t.muted).child(l.slice(1).replace(/\t/g, "  ").replace(/^ +/, (s) => "\u00a0".repeat(s.length)) || "\u00a0"));
  };
  return v_flex().id(id).w_full().py(6).rounded(8).overflow_hidden().bg(t.hover).font_family(mono()).text_size(size).line_height(`${h}px`)
    .children(hunks.flatMap((hunk, i) => [
      ...(i ? [div().h(h).px(10).text_color(t.dim).child("⋯")] : []),
      ...hunk.lines.map(line),
    ]))
    .when(Boolean(more), (el) => el.child(div().px(10).pt(4).text_color(t.dim).child(`${more} more lines`)));
}

const signed = (text, sign) => (text ? text.replace(/\n$/, "").split("\n").map((l) => sign + l) : []);

// What a call did, or is asking to do while it has no result.
export function callDetail(c, r, t, size) {
  const at = `d-${c.id}`;
  const parts = [];
  if (r?.patch) parts.push(diff(`${at}-diff`, r.patch, r.more, t, size));
  else if (c.name === "Edit" || (c.name === "Write" && c.input.new != null)) parts.push(diff(`${at}-diff`, [{ lines: [...signed(c.input.old, "-"), ...signed(c.input.new, "+")] }], 0, t, size));
  else if (c.input?.command) parts.push(code(`${at}-in`, c.input.command, t, size));
  else if (c.input?.json) parts.push(code(`${at}-in`, c.input.json, t, size));
  if (r?.error) parts.push(code(`${at}-err`, r.error, t, size).text_color(t.blocked));
  else if (r?.out && !r.patch && c.name !== "Edit" && c.name !== "Write") parts.push(code(`${at}-out`, r.out, t, size));
  return v_flex().w_full().gap(6).children(parts);
}

const counted = (r) => {
  if (!r?.patch) return null;
  const all = r.patch.flatMap((h) => h.lines);
  return [all.filter((l) => l[0] === "+").length, all.filter((l) => l[0] === "-").length];
};

const pictures = (view, id, images, t, cfg) => div().w_full().pl(27).pt(2).pb(6).child(imageRow(view, id, images, t, cfg, { height: 110 }));

function toolRow(view, c, r, open, t, cfg, running) {
  const n = counted(r);
  const images = open || cfg.images === "shown" ? (r?.images ?? []) : [];
  return v_flex().w_full().gap(6)
    .child(h_flex().id(`t-${c.id}`).w_full().h(26).px(8).gap(8).items_center().rounded(7).cursor_pointer().text_size(cfg.size - 1.5).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { view.toggle(c.id, open); cx.notify(); })
      .child(r?.error ? svg(icon("x")).size(11).flex_none().text_color(t.blocked)
        : r || !running ? svg(icon("check")).size(11).flex_none().text_color(t.dim)
        : svg(icon("spinner")).size(11).flex_none().text_color(t.working).spin(900))
      .child(div().flex_none().text_color(t.muted).child(c.name.replace(/^mcp__/, "").replace(/__/g, " › ")))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(c.what || ""))
      .when(Boolean(n), (el) => el.child(h_flex().flex_none().gap(5).text_size(cfg.size - 2.5)
        .when(n?.[0] > 0, (d) => d.child(div().text_color(t.ansi2).child(`+${n[0]}`)))
        .when(n?.[1] > 0, (d) => d.child(div().text_color(t.ansi1).child(`−${n[1]}`))))))
    .when(open, (el) => el.child(div().w_full().pl(27).child(callDetail(c, r, t, cfg.size - 2))))
    .when(images.length > 0, (el) => el.child(pictures(view, `i-${c.id}`, images, t, cfg)));
}

function toolsRow(view, b, m, t, cfg, running) {
  if (b.open) return toolRow(view, b.tools[0], m.results[b.tools[0].id], view.isOpen(b.id, true), t, cfg, running);
  const open = view.isOpen(`run-${b.id}`, false);
  const counts = {};
  for (const c of b.tools) counts[c.name] = (counts[c.name] ?? 0) + 1;
  const names = Object.entries(counts).sort((a, z) => z[1] - a[1]).map(([name, n]) => name.replace(/^mcp__.*__/, "") + (n > 1 ? ` ×${n}` : "")).join(" · ");
  const failed = b.tools.filter((c) => m.results[c.id]?.error).length;
  const busy = running && b.tools.some((c) => !m.results[c.id]);
  const images = open || cfg.images !== "shown" ? [] : b.tools.flatMap((c) => m.results[c.id]?.images ?? []);
  return v_flex().w_full().gap(2)
    .child(h_flex().id(`r-${b.id}`).w_full().h(28).px(8).gap(8).items_center().rounded(7).cursor_pointer().text_size(cfg.size - 1.5).text_color(t.dim).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { view.toggle(`run-${b.id}`, open); cx.notify(); })
      .child(busy ? svg(icon("spinner")).size(11).flex_none().text_color(t.working).spin(900) : svg(icon(open ? "chevron-down" : "chevron-right")).size(11).flex_none().text_color(t.dim))
      .child(div().flex_none().text_color(t.muted).child(b.tools.length === 1 ? (b.tools[0].name === "Bash" ? (busy ? "Running a command" : "Ran a command") : names) : `${b.tools.length} tool calls`))
      .child(div().flex_1().min_w(0).truncate().child(b.tools.length === 1 ? b.tools[0].what || "" : names))
      .when(failed > 0, (el) => el.child(div().flex_none().text_color(t.blocked).child(`${failed} failed`))))
    .when(open, (el) => el.child(v_flex().w_full().pl(19).gap(1).children(b.tools.map((c) => toolRow(view, c, m.results[c.id], view.isOpen(c.id, false), t, cfg, running)))))
    .when(images.length > 0, (el) => el.child(pictures(view, `i-${b.id}`, images, t, cfg)));
}

const goBack = (view, b, t) => div().id(`back-${b.id}`).size(26).flex_none().flex().items_center().justify_center().rounded(8).tooltip("Go back to before this message").cursor_pointer()
  .hover((s) => s.bg(t.hover)).opacity(view.over === b.id ? 1 : 0).on_click((_e, cx) => view.goBack(b.id, cx)).child(svg("mods/jj-chat/undo.svg").size(14).text_color(t.muted));

// What you asked, its images over it; the marks where they were pasted only in the middle of the text.
function promptRow(view, b, t, cfg) {
  const text = b.images ? b.text.replace(/^(?:\s*\[Image #\d+\])+\s*|\s*(?:\[Image #\d+\]\s*)+$/g, "") : b.text;
  return v_flex().id(`q-${b.id}`).w_full().pt(10).pb(4).gap(6)
    .when(Boolean(b.images), (el) => el.child(imageRow(view, `i-${b.id}`, b.images ?? [], t, cfg, { height: 170, end: true })))
    .when(Boolean(text), (el) => el.child(bubble(`p-${b.id}`, text, t, cfg, null, view.canGoBack(b) && goBack(view, b, t))))
    .on_hover((over, cx) => { view.over = over ? b.id : view.over === b.id ? null : view.over; cx.notify(); });
}

// A single newline is a line break here, as in the terminal, where Markdown joins the lines.
const OPENS = /^\s*(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|>|\||```|~~~|={3,}\s*$|-{3,}\s*$)/;
function broken(text) {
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

export const markdown = (id, text, t, cfg) => TextView.markdown(id, broken(text)).selectable(true).raw_html(false).text_size(cfg.size).line_height(`${Math.round(cfg.size * 1.6)}px`).text_color(t.foreground);

export function bubble(id, text, t, cfg, note, beside) {
  return v_flex().w_full().items_end().gap(4)
    .child(h_flex().w_full().justify_end().items_center().gap(6).when(Boolean(beside), (el) => el.child(beside)).child(div().id(id).min_w(0).max_w(Math.round(cfg.width * 0.82)).px(15).py(10).rounded(16).bg(t.raised).text_size(cfg.size).line_height(`${Math.round(cfg.size * 1.55)}px`).text_color(t.foreground)
      .child(text)))
    .when(Boolean(note), (el) => el.child(div().pr(6).text_size(11).text_color(t.dim).child(note)));
}

// What a command drew on the terminal, its lines as they were: a narrow pane scrolls them sideways.
// Everything is put at its column, as symbols the font lacks come from another with other widths. Those of
// /context's grid are drawn as ones it has, or its two hundred squares would each be an element.
const GRID = { "⛁": "■", "⛀": "▪", "⛶": "□", "⛝": "⊠" };
const PIECES = /[\u2300-\u23ff\u2600-\u27bf\u2b00-\u2bff]|[^\u2300-\u23ff\u2600-\u27bf\u2b00-\u2bff]+/g;
const cells = {};
const parsed = {};

// Its lines as pieces, each { text, color, bold, at }; `wide` is the line's length.
function piecesOf(id, text, t) {
  const was = parsed[id];
  if (was?.text === text && was.theme === t.ansi1) return was.lines;
  const lines = ansiLines(text.replace(/[⛁⛀⛶⛝]/g, (c) => GRID[c]), t).map((runs) => {
    const pieces = [];
    let wide = 0;
    for (const { text, color, bold } of runs) {
      for (const [piece] of text.matchAll(PIECES)) {
        if (piece.trim()) pieces.push({ text: piece.replace(/ /g, "\u00a0"), color, bold, at: wide });
        wide += piece.length;
      }
    }
    return { pieces, wide };
  });
  parsed[id] = { text, theme: t.ansi1, lines };
  return lines;
}

function screen(id, text, t, size) {
  const h = Math.round(size * 1.5);
  const cell = cells[size] ?? size * 0.6;
  const line = ({ pieces, wide }) => div().relative().flex_none().h(h).w(wide * cell).children(pieces.map((p) => {
    const el = div().absolute().top(0).left(p.at * cell).whitespace_nowrap().child(p.text);
    if (p.color) el.text_color(p.color);
    return p.bold ? el.font_bold() : el;
  }));
  return div().id(id).relative().w_full().px(12).py(10).rounded(8).bg(t.hover).overflow_x_scroll().font_family(mono()).text_size(size).line_height(`${h}px`).text_color(t.foreground)
    .child(div().absolute().top(0).left(0).opacity(0).whitespace_nowrap().child("0".repeat(100)).on_size_change((s, cx) => {
      const now = s.width / 100 / (settings()?.zoom || 1);
      if (Math.abs(now - (cells[size] ?? 0)) < 0.01) return;
      cells[size] = now;
      cx.notify();
    }))
    .child(v_flex().items_start().children(piecesOf(id, text, t).map(line)));
}

export function blockRow(view, b, m, t, cfg, running) {
  if (b.k === "prompt") return promptRow(view, b, t, cfg);
  if (b.k === "text") return div().w_full().px(8).py(3).child(markdown(`m-${b.id}`, b.text, t, cfg));
  if (b.k === "tools") return toolsRow(view, b, m, t, cfg, running);
  if (b.k === "screen") return screen(`s-${b.id}`, b.text, t, cfg.size - 2.5);
  if (b.text.includes("\n")) return code(`n-${b.id}`, b.text, t, cfg.size - 2.5);
  return h_flex().w_full().py(4).gap(12).items_center().text_size(cfg.size - 2.5).text_color(t.dim)
    .child(div().flex_1().min_w(12).h(1).bg(t.border)).child(div().min_w(0).truncate().child(b.text)).child(div().flex_1().min_w(12).h(1).bg(t.border));
}
