// The exposé (cmd-e, or the button beside the sidebar's filter): every space the sidebar lists (in its
// order, folded folders and Waiting too) as a card edged in its folder's color, all of them scaled alike
// to the biggest size at which they fit on the screen together, packed into columns as Mission Control
// packs windows. Each has a preview per agent (its title, state, update, your last prompt and Claude's latest
// reply, from latest.mjs) and per link (what the Quick Look has of it, preview-data.js: its status,
// facts, labels, the description's start and first image). A click on a card shows its space, on an
// agent focuses it, on a link opens it; hjkl moves between cards as they lie, ↵ shows one, 1–9 focus its agents,
// space previews its first link. Its scope "folder" (cmd-shift-e) has only the spaces in the shown
// space's folder (or Waiting, or Other). A jj-spaces overlay with props { expose: true, scope? }; the
// sidebar switches an open one's scope through shared("expose.scope").

import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, openOverlay, theme, settings, shared, setShared, spaces, agents, terminals, run, exec, hc, appHome, readTextFile, window } from "herdr";
import { FINAL, GH, isCard, isFigma, markRead, openUrl, stateMark, tipOf, unknown } from "./github.js";
import { OpError, linkSettings } from "./trello.js";
import { sessionIn } from "./claude.js";
import { cacheImage, loadPreview, previewAt, previewOf } from "./preview-data.js";
import { CHECK, DECISION, MERGE, TRELLO } from "./preview.js";
import { statusOf } from "./pr-status.js";
import { treeContext } from "./agent-tree.js";
import { clean, describe, duration, icon, kidStatus, menu, since, subTree, telling } from "./agent-parts.js";
import { MARK } from "./folders.js";
import { footer, lit } from "./ui.js";
import { bubble } from "./bubbles.js";

// A card's width at scale 1; the scales tried, biggest first (below the smallest, the cards scroll).
const W0 = 400;
const KMAX = 1.2;
const KMIN = 0.55;
const PAD = 20;
// Previews fetched this recently aren't asked again; at most this many questions at once.
const FRESH = 2 * 60000;
const PARALLEL = 4;
// Claude's latest replies are asked again this often while the exposé is open.
const LATEST = 15000;
const LINE = 17;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CHROME = (name) => `mods/workspace-chrome/${name}.svg`;
const GREEN = ["#1a7f37", "#3fb950"], RED = ["#cf222e", "#f85149"], YELLOW = ["#9a6700", "#d29922"];

// For the next opening (copies of this build share it): latest.mjs' answers by terminal address,
// the agents.changed stamp each was asked at, each machine's node, downloaded images by link, and
// each card's height at scale 1 as it was last measured, by space.
const memory = { latest: {}, stamp: {}, node: {}, images: {}, heights: {} };

// The exposés open now, by overlay id. shared("expose.open") alone can name one that's gone: it's kept
// on disk, and a closing copy's timers run on for a moment. The sidebar and the overlay are copies of
// this module, so they share this; after a reload both start over, the overlay adding itself again.
const live = new Set();
export const exposeOpen = () => {
  const id = shared("expose.open");
  return id && live.has(id) ? id : null;
};
export function exposeClose(view) {
  const me = props()?.overlay;
  view.closed = true;
  live.delete(me);
  if (shared("expose.open") === me) setShared("expose.open", null);
}

const claude = (a) => a.app === "claude-code" || a.program?.key === "claude";
const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);
const pick = (c, dark) => c[dark ? 1 : 0];
const dateOf = (ms) => {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : ""}`;
};

// Markdown as one paragraph of plain text, a GitHub PR's or issue's URL as repo#n, other URLs as their host.
const plain = (md) => (md ?? "")
  .replace(/<!--[\s\S]*?-->/g, " ")
  .replace(/```[\s\S]*?(```|$)/g, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
  .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/https?:\/\/(?:www\.)?github\.com\/[^/\s]+\/([^/\s]+)\/(?:pull|issues)\/(\d+)[^\s)]*/g, "$1#$2")
  .replace(/https?:\/\/(?:www\.)?([^/\s]+)\/[^\s)]*/g, "$1/…")
  .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/gm, "")
  .replace(/[*_`~]+/g, "")
  .replace(/\s+/g, " ")
  .trim();

const fetchable = (url) => !isFigma(url) && (isCard(url) || /github\.com\/[^/]+\/[^/]+\/(?:pull|issues)\/\d+/.test(url));

// The description's first image (a card's attachments count), as preview-data.js parts it.
function firstImage(data) {
  for (const b of data?.blocks ?? []) if (b.type === "body" || b.type === "attachment") for (const p of b.parts ?? []) if (p.img) return p;
  return null;
}

export function exposeInit(view, cx) {
  view.handle = cx.focus_handle();
  view.handle.focus();
  view.sel = spaces().find((s) => s.active)?.id ?? null;
  view.entered = false;
  view.box = null; // the room the cards have, { w, h }
  view.k = null; // the scale they're drawn at
  view.measured = new Set(); // cards measured this opening
  view.asked = new Set(); // urls asked about (or found fresh) this opening
  view.failed = new Set();
  view.running = 0;
  view.trelloOff = false;
  view.latestAt = 0;
  view.over = null;
  // It's the open exposé, for cmd-e to close and the sidebar's button. A Quick Look opened over it
  // gives the keyboard back when it closes.
  const me = props()?.overlay ?? null;
  live.add(me);
  setShared("expose.open", me);
  setShared("expose.scope", props()?.scope ?? "all");
  const opened = Date.now();
  cx.timer.every(50, (cx) => {
    if (view.closed) return;
    // Shown once every card's measured, or after a moment anyway.
    if (!view.entered && Date.now() - opened > 400) {
      view.entered = true;
      cx.notify();
    }
    const back = view.over ? shared(view.over.key) !== view.over.was : Date.now() - opened < 1000 && !view.handle.is_focused();
    if (!back) return;
    view.over = null;
    view.handle.focus();
  });
  cx.timer.every(250, (cx) => {
    fetchDue(view, cx);
    latestDue(view, cx);
  });
}

// The cards' GitHub and Trello links, in card order, PARALLEL at a time; after 1Password said no,
// no more Trello this opening.
function fetchDue(view, cx) {
  const cfg = linkSettings(shared("jj-links"));
  for (const url of view.urls ?? []) {
    if (view.running >= PARALLEL) return;
    if (view.asked.has(url) || (view.trelloOff && isCard(url))) continue;
    view.asked.add(url);
    if (Date.now() - previewAt(url) < FRESH) {
      imageDue(previewOf(url), cx);
      continue;
    }
    view.running++;
    cx.spawn(async (cx) => {
      try {
        imageDue(await loadPreview(url, cfg), cx);
      } catch (e) {
        if (e instanceof OpError) view.trelloOff = true;
        view.failed.add(url);
      }
      view.running--;
      cx.notify();
    });
  }
}

function imageDue(data, cx) {
  const p = firstImage(data);
  if (!p || p.link in memory.images) return;
  memory.images[p.link] = null;
  cx.spawn(async (cx) => {
    memory.images[p.link] = (await cacheImage(p.img, p.auth)) ?? false;
    cx.notify();
  });
}

// Every Claude agent's last prompt and reply on opening, then every LATEST those working or whose
// state changed while the window is visible, a latest.mjs run per machine, each drawn as it answers.
// A terminal whose session claude.js doesn't know yet is asked by its foreground process (pid:).
function latestDue(view, cx) {
  if (view.asking || Date.now() < view.latestAt || (view.latestAt && window()?.visible === false)) return;
  const first = !view.latestAt;
  view.latestAt = Date.now() + LATEST;
  const changed = shared("agents.changed") ?? {};
  const due = agents().filter(claude).filter((a) => first || a.status === "working" || memory.stamp[a.address] !== (changed[a.address]?.at ?? 0));
  if (!due.length) return void (view.latestDone = true);
  view.asking = true;
  cx.spawn(async (cx) => {
    const by = new Map();
    const terms = new Map(terminals().map((x) => [x.address, x]));
    const entries = await Promise.all(due.map(async (a) => {
      memory.stamp[a.address] = changed[a.address]?.at ?? 0;
      const id = sessionIn(terms.get(a.address))?.sid;
      if (id) return id;
      try {
        const pid = JSON.parse((await hc(["get", a.address, "--json"])).stdout).foreground?.pid;
        return pid ? `pid:${pid}` : null;
      } catch {
        return null;
      }
    }));
    due.forEach((a, i) => {
      if (!entries[i]) return;
      const on = machineOf(a.address);
      (by.get(on) ?? by.set(on, []).get(on)).push([entries[i], a.address]);
    });
    const script = by.size ? await readTextFile(`${appHome()}/mods/jj-spaces/latest.mjs`).catch(() => null) : null;
    if (script) {
      await Promise.all([...by].map(async ([on, list]) => {
        try {
          memory.node[on ?? ""] ??= (await exec("sh", ["-lc", "command -v node"], { on })).stdout.trim() || "node";
          const r = await exec(memory.node[on ?? ""], ["--input-type=module", "-e", script, ...new Set(list.map(([e]) => e))], { on, timeout: 30000 });
          const found = r.code === 0 ? JSON.parse(r.stdout || "{}") : {};
          for (const [entry, address] of list) if (found[entry]) memory.latest[address] = found[entry];
          cx.notify();
        } catch {
          for (const [, address] of list) delete memory.stamp[address];
        }
      }));
    }
    view.asking = false;
    view.latestDone = true;
    cx.notify();
  });
}

// The sidebar's spaces in its order (shared("spaces.listed"): the machine filter's, folded folders and
// Waiting too), each with its folder (null in Other) and whether it's in Waiting.
function entriesOf() {
  const sp = spaces();
  const byId = new Map(sp.map((s) => [s.id, s]));
  const listed = (shared("spaces.listed") ?? sp.map((s) => s.id)).filter((id) => byId.has(id));
  const filed = shared("spaces.folder") ?? {};
  const waiting = new Set(shared("spaces.waiting") ?? []);
  const folders = new Map((shared("space-folders")?.folders ?? []).map((f) => [f.id, f]));
  return listed.map((id) => ({ s: byId.get(id), folder: waiting.has(id) ? null : folders.get(filed[id]) ?? null, waiting: waiting.has(id) }));
}

const close = () => closeOverlay(props().overlay);
function showSpace(id) {
  run("space.select", { id });
  close();
}
function focusAgent(a) {
  run("pane.focus", { pane: a.pane });
  close();
}

// Space: Quick Look at the selected card's first GitHub or Trello link, over the exposé.
function quickLook(view) {
  const url = (view.linksOf?.get(view.sel) ?? []).find(fetchable);
  if (!url) return;
  const it = shared("github")?.items?.[url] ?? unknown(url, 0);
  view.over = { key: "preview.closed", was: shared("preview.closed") };
  openOverlay({ mod: "jj-spaces", kind: "dialog", width: 0.72, height: 0.88, props: { preview: url, item: { kind: it.kind, repo: it.repo, list: it.list, number: it.number, title: it.title, state: it.state } } });
}

// A card's height at scale 1 before it's been measured: its header, agents and links.
const guess = (agents, links) => 44 + agents * 118 + links * 96 + (agents + links ? 0 : 28);
const gapOf = (k) => Math.round(16 * k);

// `cards` ({ id, h }: in order, h at scale 1) into columns at scale k, each into the shortest so far:
// { k, g, w, cols: [[{ id, y, h }]], fits }.
function pack(cards, k, box) {
  const g = gapOf(k);
  const w = W0 * k;
  const n = Math.max(1, Math.min(cards.length, Math.floor((box.w + g) / (w + g))));
  const cols = Array.from({ length: n }, () => ({ end: -g, cards: [] }));
  for (const c of cards) {
    const col = cols.reduce((a, b) => (b.end < a.end ? b : a));
    col.cards.push({ id: c.id, y: col.end + g, h: c.h * k });
    col.end += g + c.h * k;
  }
  return { k, g, w, cols: cols.map((c) => c.cards), fits: w <= box.w && Math.max(0, ...cols.map((c) => c.end)) <= box.h };
}

// The biggest scale at which every card fits in `box`. The last one stays while it still fits and
// isn't much smaller, so a card growing or shrinking by a line doesn't shake the rest. Not even at
// KMIN: KMIN, scrolling.
function layoutOf(view, cards, box) {
  let best = null;
  for (let k = KMAX; k >= KMIN - 1e-9 && !best; k -= 0.01) {
    const p = pack(cards, k, box);
    if (p.fits) best = p;
  }
  if (best && view.k && view.k <= best.k && best.k - view.k < 0.03) {
    const kept = pack(cards, view.k, box);
    if (kept.fits) best = kept;
  }
  return best ?? pack(cards, KMIN, box);
}

// Up and down within a column; left and right to the next column's card nearest in height. ^N/^P go
// through them in the sidebar's order.
function move(view, dir) {
  const cols = view.nav?.cols ?? [];
  const c = cols.findIndex((col) => col.some((x) => x.id === view.sel));
  if (c < 0) return void (view.sel = cols[0]?.[0]?.id ?? null);
  const i = cols[c].findIndex((x) => x.id === view.sel);
  if (dir === "next" || dir === "prev") {
    const order = view.nav.order;
    const j = order.indexOf(view.sel) + (dir === "next" ? 1 : -1);
    view.sel = order[Math.max(0, Math.min(order.length - 1, j))];
    return;
  }
  if (dir === "up" || dir === "down") {
    const x = cols[c][i + (dir === "down" ? 1 : -1)];
    if (x) view.sel = x.id;
    return;
  }
  const to = cols[c + (dir === "right" ? 1 : -1)];
  if (!to?.length) return;
  const mid = (x) => x.y + x.h / 2;
  const here = mid(cols[c][i]);
  view.sel = to.reduce((a, b) => (Math.abs(mid(b) - here) < Math.abs(mid(a) - here) ? b : a)).id;
}

function key(view, e) {
  const m = e.modifiers;
  if (m.platform || m.alt) return false;
  if (m.control && (e.key === "n" || e.key === "p")) return move(view, e.key === "n" ? "next" : "prev"), true;
  if (m.control) return false;
  if (e.key === "enter") return view.sel && showSpace(view.sel), true;
  if (e.key === "space") return quickLook(view), true;
  if (/^[1-9]$/.test(e.key)) {
    const a = view.agentsOf?.get(view.sel)?.[Number(e.key) - 1];
    if (a) focusAgent(a);
    return true;
  }
  const dir = { h: "left", left: "left", j: "down", down: "down", k: "up", up: "up", l: "right", right: "right" }[e.key];
  if (!dir) return false;
  move(view, dir);
  return true;
}

// agent-parts.js' statusMark at scale k.
function mark(t, status, k, compact = false) {
  if (status === "working") return svg(CHROME("spinner")).size(12 * k).mx(k).flex_none().text_color(t.working).spin(900);
  if (status === "blocked" && compact) return div().size(14 * k).flex_none().rounded(4 * k).bg(t.blocked + "26").text_size(10.5 * k).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
  if (status === "blocked") return div().flex_none().px(6 * k).h(18 * k).rounded(5 * k).bg(t.blocked + "26").text_size(10.5 * k).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
  if (status === "idle") return div().size(7 * k).mx(3 * k).flex_none().rounded(4 * k).border(1.5).border_color(t.idle ?? t.dim);
  return div().size(7 * k).mx(3 * k).flex_none().rounded(4 * k).bg(status === "done" ? (t.done ?? t.dim) : t.dim + "00");
}

// agent-parts.js' activity at scale k: the subagents and shells a Claude agent runs.
function busy(t, a, labels, k) {
  const subagents = Number(labels?.["claude.subagents"]) || 0;
  const shells = Number(labels?.["claude.shells"]) || 0;
  if (!subagents && !shells) return null;
  const item = (glyph, n) => h_flex().flex_none().gap(2 * k).items_center().child(svg(glyph).size(12 * k)).when(n > 1, (el) => el.child(String(n)));
  return h_flex().flex_none().gap(6 * k).items_center().text_size(11 * k).text_color(a.status === "working" ? t.working : t.dim)
    .when(subagents > 0, (el) => el.child(item("mods/jj-agents/bot.svg", subagents)))
    .when(shells > 0, (el) => el.child(item(CHROME("terminal"), shells)));
}

// An agent's preview: its title first, then its update, your last prompt and Claude's latest reply
// as the chat view has them (their room held while the first answer's on its way).
function agentPanel(view, a, ctx, t, k) {
  const term = ctx.terms.get(a.address);
  const tab = ctx.tabs.get(a.tab);
  const title = describe(a, term?.labels) ?? (tab?.named ? tab.name : null) ?? telling(a) ?? a.program?.name ?? a.title ?? "";
  const update = clean(term?.report?.msg) || null;
  const subs = subTree(ctx.all, a.address);
  const last = memory.latest[a.address];
  const waiting = !last && claude(a) && !view.latestDone;
  const when = since(a);
  const act = busy(t, a, term?.labels, k);
  const idle = a.status === "idle" && !a.focused;
  const pic = icon(a.program, 15 * k, t.foreground);
  const line = LINE * k;
  return v_flex()
    .id(`xp-agent-${a.address}`)
    .flex_none()
    .p(9 * k)
    .gap(4 * k)
    .rounded(9 * k)
    .bg(t.background)
    .border_1()
    .border_color(a.status === "blocked" ? `${t.blocked}80` : t.border)
    .cursor_pointer()
    .hover((s) => s.border_color(t.input))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation();
      menu(a);
    })
    .on_click((_e, cx) => {
      cx.stop_propagation();
      focusAgent(a);
    })
    .child(h_flex().gap(7 * k).items_center()
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().flex_1().min_w(0).truncate().text_size(13.5 * k).font_semibold().text_color(idle ? t.muted : t.foreground).child(title))
      .when(subs.length > 0, (el) => el.child(h_flex().id(`xp-subs-${a.address}`).flex_none().gap(3 * k).items_center().text_size(11 * k).text_color(t.dim)
        .tooltip(subs.map((s) => s.t.name || s.t.template || s.t.program?.name || s.t.address).join("\n"))
        .child(`+${subs.length}`)
        .children(subs.slice(0, 3).map((s) => mark(t, kidStatus(s.t, ctx.listed), k, true)))))
      .when(Boolean(act), (el) => el.child(act))
      .when(Boolean(when), (el) => el.child(div().flex_none().text_size(11 * k).text_color(t.dim).child(duration(ctx.now - when))))
      .child(mark(t, a.status, k)))
    .when(Boolean(update), (el) => el.child(div().truncate().text_size(11.5 * k).text_color(t.dim).child(update)))
    .when(Boolean(last?.prompt), (el) => el.child(bubble(t, { mine: true, tight: true, k }, div().text_size(11.5 * k).line_height(`${line}px`).truncate().text_color(t.muted).child(plain(last.prompt)))))
    .when(Boolean(last?.reply), (el) => el.child(bubble(t, { tight: true, k }, div().text_size(12 * k).line_height(`${line}px`).max_h(line * 3).overflow_hidden().text_color(t.foreground).opacity(0.82).child(plain(last.reply)))))
    .when(waiting, (el) => el.child(div().h(line * 4 + 20 * k + 4)));
}

// A PR's, issue's or card's status: a tracked PR's as the sidebar has it (prs.info), else what its
// preview says (review, mergeability, checks), else its state.
function chipsOf(url, it, data, t, dark, k) {
  const state = data?.state ?? it.state;
  const s = GH[state];
  const chip = (text, color) => div().flex_none().text_color(color).child(text);
  if (it.kind === "figma") return [];
  if (it.kind === "trello") {
    return [
      s?.label ? chip(s.label, pick(s.color, dark)) : null,
      data?.due ? chip(`due ${dateOf(data.due.at)}`, data.due.done ? pick(GREEN, dark) : data.due.at < Date.now() ? pick(RED, dark) : t.dim) : null,
    ].filter(Boolean);
  }
  if (it.kind === "issue" || FINAL.has(state)) return s ? [chip(s.label, pick(s.color, dark))] : [];
  const info = shared("prs.info")?.[url];
  if (info && GH[it.state]) return statusOf(it, info, t).chips;
  const out = [];
  if (state === "draft" || state === "queued") out.push(chip(s.label, pick(s.color, dark)));
  if (!data) return out;
  const decision = DECISION[data.review];
  if (decision) out.push(chip(decision[1], pick(decision[0], dark)));
  const merge = ["CLEAN", "DIRTY", "BEHIND", "UNSTABLE"].includes(data.merge) ? MERGE[data.merge] : null;
  if (merge) out.push(chip(merge[1], pick(merge[0], dark)));
  const checks = data.checks ?? [];
  const count = (st) => checks.filter((c) => c.state === st).length;
  if (count("failure")) out.push(h_flex().flex_none().gap(3 * k).items_center().text_color(pick(RED, dark)).child(svg(CHROME(CHECK.failure[0])).size(11 * k)).child(`${count("failure")} failing`));
  else if (count("pending")) out.push(h_flex().flex_none().gap(4 * k).items_center().text_color(pick(YELLOW, dark)).child(div().size(6 * k).rounded(3 * k).bg(pick(YELLOW, dark))).child("checks running"));
  else if (count("success")) out.push(svg(CHROME(CHECK.success[0])).size(11 * k).flex_none().text_color(pick(GREEN, dark)));
  return out;
}

const refOf = (url, it, data) => {
  if (it.kind === "figma") return "Figma";
  if (it.kind === "trello") return data?.ref ?? `${it.list || "Card"}${it.number ? ` #${it.number}` : ""}`;
  const m = url.match(/github\.com\/[^/]+\/([^/]+)\/(?:pull|issues)\/(\d+)/);
  return m ? `${m[1]}#${m[2]}` : url;
};

// A link's preview: its row, then (once GitHub or Trello answered) its facts, labels and people,
// and the description's start beside its first image.
function linkPanel(view, url, items, t, dark, k) {
  const it = items[url] ?? unknown(url, 0);
  const data = previewOf(url);
  const shown = data ?? it;
  const facts = data
    ? (it.kind === "trello" ? [...(data.meta ?? []), (data.people ?? []).join(", ")] : [data.author, ...(data.meta ?? [])]).filter(Boolean)
    : it.kind === "figma" && it.node ? [`frame ${it.node}`] : [];
  const body = data?.blocks?.find((b) => b.type === "body");
  const text = plain((body?.parts ?? []).filter((p) => p.md).map((p) => p.md).join("\n").replace(/_No description\._/, ""));
  const img = firstImage(data);
  const path = img ? memory.images[img.link] : null;
  const labels = (data?.labels ?? []).slice(0, 3);
  const people = it.kind === "trello" ? [] : data?.people ?? [];
  const loading = !data && fetchable(url) && !view.failed.has(url) && !(view.trelloOff && isCard(url));
  const line = LINE * k;
  return v_flex()
    .id(`xp-link-${url}`)
    .flex_none()
    .px(9 * k)
    .py(7 * k)
    .gap(4 * k)
    .rounded(9 * k)
    .bg(t.background)
    .border_1()
    .border_color(t.border)
    .cursor_pointer()
    .hover((s) => s.border_color(t.input))
    .tooltip(tipOf({ ...it, state: shown.state, title: shown.title || it.title }, GH[shown.state]))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      markRead([it]);
      cx.spawn(async () => { await openUrl(url); });
    })
    .child(h_flex().gap(7 * k).items_center()
      .child(stateMark({ ...it, state: shown.state }, t, 13 * k))
      .child(div().flex_none().max_w(150 * k).truncate().text_size(11.5 * k).text_color(t.dim).child(refOf(url, it, data)))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5 * k).text_color(FINAL.has(shown.state) ? t.muted : t.foreground).child(shown.title || url))
      .when(loading, (el) => el.child(div().flex_none().text_size(11 * k).text_color(t.dim).frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90))))
    .child(h_flex().gap(10 * k).items_center().text_size(11 * k).text_color(t.dim).overflow_hidden()
      .children(chipsOf(url, it, data, t, dark, k))
      .when(facts.length > 0, (el) => el.child(div().flex_1().min_w(0).truncate().child(facts.join(" · ")))))
    .when(labels.length > 0 || people.length > 0, (el) => el.child(h_flex().gap(6 * k).items_center().overflow_hidden()
      .children(labels.map((l) => h_flex().flex_none().max_w(140 * k).gap(4 * k).items_center().px(6 * k).h(17 * k).rounded(9 * k).border_1().border_color(t.border).text_size(10.5 * k).text_color(t.muted)
        .child(div().size(7 * k).flex_none().rounded(4 * k).bg(l.color ?? TRELLO[(l.trello ?? "").replace(/_(light|dark)$/, "")] ?? t.dim))
        .when(Boolean(l.name), (el) => el.child(div().truncate().child(l.name)))))
      .when(people.length > 0, (el) => el.child(div().flex_1().min_w(0).truncate().text_size(11 * k).text_color(t.dim).child(people.join(", "))))))
    .when(Boolean(text) || Boolean(path), (el) => el.child(h_flex().gap(8 * k).items_start()
      .child(div().flex_1().min_w(0).text_size(12 * k).line_height(`${line}px`).max_h(line * 3).overflow_hidden().text_color(t.muted).child(text))
      .when(Boolean(path), (el) => el.child(image(path).flex_none().max_w(110 * k).max_h(64 * k).rounded(4 * k)))));
}

// A space's card at scale k: its avatar, machine, name, folder and branch, then its agents' and
// links' previews (or, with neither, its tabs' names). Edged in its folder's color; the selected one
// in the accent. It measures itself (memory.heights, at scale 1) for the next layout.
function spaceCard(view, e, n, ctx, items, t, dark, k) {
  const { s, folder } = e;
  const sel = s.id === view.sel;
  const tint = folder?.color ? (MARK[folder.color] ?? t[folder.color]) : null;
  const name = shared("names")?.spaces?.[s.id] ?? s.name;
  const color = (shared("space.colors") ?? {})[s.id] ?? "ansi6";
  const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
  const branch = s.branch && !["main", "master"].includes(s.branch) && s.branch.toLowerCase() !== name.toLowerCase() ? s.branch : null;
  const place = e.waiting ? "Waiting" : folder?.name ?? null;
  const members = view.agentsOf.get(s.id) ?? [];
  const links = view.linksOf.get(s.id) ?? [];
  const tabs = (s.tabs ?? []).map((tab) => (tab.named ? tab.name : (shared("names")?.tabs?.[tab.id] ?? `Tab ${tab.index}`)));
  return v_flex()
    .id(`xp-card-${s.id}`)
    .relative()
    .top(view.entered ? 0 : 10)
    .transition("top", { duration: 180, delay: Math.min(n * 12, 160) })
    .w_full()
    .p(7 * k)
    .gap(6 * k)
    .rounded(12 * k)
    .border_1()
    .border_color(sel ? t.accent : tint ? `${tint}59` : t.border)
    .bg(sel ? lit(t) : tint ? `${tint}10` : `${t.foreground}08`)
    .text_size(13 * k)
    .cursor_pointer()
    .on_size_change((size, cx) => {
      const h = size.height / (Number(settings()?.zoom) || 1) / k;
      view.measured.add(s.id);
      if (Math.abs((memory.heights[s.id] ?? 0) - h) > 0.5) {
        memory.heights[s.id] = h;
        cx.notify();
      }
      enter(view, cx);
    })
    .on_click(() => showSpace(s.id))
    .child(h_flex().h(28 * k).px(3 * k).gap(8 * k).items_center()
      .child(h_flex().size(20 * k).flex_none().rounded(6 * k).bg(fill).items_center().justify_center().text_size(11 * k).font_bold().text_color("#ffffff").child([...name][0]?.toUpperCase() ?? "?"))
      .child(div().id(`xp-machine-${s.id}`).flex_none().flex().items_center().text_color(tint ?? t.dim).tooltip(s.machine ?? "This machine")
        .child(svg(CHROME(s.machine ? "server" : "monitor")).size(12 * k)))
      .child(div().flex_shrink(1).min_w(40 * k).truncate().text_size(14 * k).font_semibold().text_color(t.foreground).child(name))
      .when(s.active, (el) => el.child(div().flex_none().px(6 * k).h(17 * k).flex().items_center().rounded(5 * k).bg(t.hover).text_size(10.5 * k).text_color(t.muted).child("shown")))
      .child(div().flex_1())
      .when(Boolean(branch), (el) => el.child(div().flex_shrink(1).min_w(0).truncate().text_size(11.5 * k).text_color(t.dim).child(branch)))
      .when(Boolean(place), (el) => el.child(h_flex().flex_none().max_w(140 * k).gap(4 * k).items_center().text_size(11.5 * k).text_color(tint ?? t.dim)
        .child(svg(CHROME(e.waiting ? "clock" : "folder")).size(11 * k).flex_none())
        .child(div().truncate().child(place)))))
    .children(members.map((a) => agentPanel(view, a, ctx, t, k)))
    .children(links.map((u) => linkPanel(view, u, items, t, dark, k)))
    .when(!members.length && !links.length, (el) => el.child(div().px(3 * k).pb(2 * k).truncate().text_size(12 * k).text_color(t.dim).child(tabs.join(" · ") || "Nothing running")));
}

// Shown once it knows its room and every card's been measured at it.
function enter(view, cx) {
  if (view.entered || !view.box || !(view.ids ?? []).every((id) => view.measured.has(id))) return;
  view.entered = true;
  cx.notify();
}

export function exposeRender(view) {
  const t = theme();
  const dark = Boolean(settings()?.dark);
  const ctx = treeContext();
  // The folder scope's: the shown space's folder's spaces (Waiting's, Other's).
  const keyOf = (e) => (e.waiting ? "waiting" : e.folder?.id ?? "other");
  const all = entriesOf();
  const here = all.find((e) => e.s.active);
  const scoped = (shared("expose.scope") ?? props()?.scope) === "folder" && here;
  const entries = scoped ? all.filter((e) => keyOf(e) === keyOf(here)) : all;
  const place = scoped ? (here.waiting ? "Waiting" : here.folder?.name ?? "Other") : null;
  const tint = here?.folder?.color ? (MARK[here.folder.color] ?? t[here.folder.color]) : t.dim;
  const items = shared("github")?.items ?? {};
  const spaceLinks = shared("github")?.shown?.links ?? {};
  if (!entries.some((e) => e.s.id === view.sel)) view.sel = entries.find((e) => e.s.active)?.s.id ?? entries[0]?.s.id ?? null;
  view.ids = entries.map((e) => e.s.id);
  view.linksOf = new Map(entries.map((e) => [e.s.id, spaceLinks[e.s.id] ?? []]));
  view.agentsOf = new Map(entries.map((e) => [e.s.id, ctx.by.get(e.s.id) ?? []]));
  view.urls = [...new Set(entries.flatMap((e) => view.linksOf.get(e.s.id)).filter(fetchable))];
  const cards = entries.map((e) => ({ id: e.s.id, h: memory.heights[e.s.id] ?? guess(view.agentsOf.get(e.s.id).length, view.linksOf.get(e.s.id).length) }));
  const lay = layoutOf(view, cards, view.box ?? { w: 1400, h: 800 });
  view.k = lay.k;
  view.nav = { cols: lay.cols, order: view.ids };
  const byId = new Map(entries.map((e, n) => [e.s.id, [e, n]]));
  const columns = lay.cols.map((col, c) => v_flex().id(`xp-col-${c}`).w(lay.w).flex_none().gap(lay.g)
    .children(col.map((x) => {
      const [e, n] = byId.get(x.id);
      return spaceCard(view, e, n, ctx, items, t, dark, lay.k);
    })));
  const list = agents();
  const blocked = list.filter((a) => a.status === "blocked").length;
  const summary = [`${entries.length} space${entries.length === 1 ? "" : "s"}`, `${list.length} agent${list.length === 1 ? "" : "s"}`, blocked ? `${blocked} need${blocked === 1 ? "s" : ""} you` : null].filter(Boolean).join(" · ");
  const note = view.trelloOff ? "Trello: 1Password said no, so cards show what the sidebar knows." : view.running ? "loading previews…" : "";
  const card = v_flex()
    .id("expose-card")
    .size_full()
    .min_h(0)
    .rounded(14)
    .border_1()
    .border_color(t.border)
    .shadow_2xl()
    .bg(t.popover)
    .text_size(13)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(h_flex().h(46).flex_none().px(PAD).gap(10).items_center().border_b_1().border_color(t.border)
      .child(svg("mods/jj-spaces/layout-grid.svg").size(14).text_color(t.muted))
      .child(div().font_semibold().text_color(t.foreground).child("Exposé"))
      .when(Boolean(place), (el) => el.child(h_flex().gap(5).items_center().text_color(tint)
        .child(svg(CHROME(here.waiting ? "clock" : "folder")).size(13))
        .child(div().font_medium().child(place))))
      .child(div().text_size(12).text_color(blocked ? t.blocked : t.dim).child(summary)))
    .child(v_flex()
      .id("xp-area")
      .flex_1()
      .min_h(0)
      .p(PAD)
      .items_center()
      .when(lay.fits, (el) => el.justify_center())
      .when(!lay.fits, (el) => el.overflow_y_scrollbar())
      .on_size_change((size, cx) => {
        const zoom = Number(settings()?.zoom) || 1;
        const box = { w: size.width / zoom - 2 * PAD, h: size.height / zoom - 2 * PAD };
        if (view.box?.w === box.w && view.box?.h === box.h) return;
        view.box = box;
        cx.notify();
        enter(view, cx);
      })
      .child(h_flex().flex_none().gap(lay.g).items_start().children(columns))
      .when(!entries.length, (el) => el.child(div().p(10).text_color(t.dim).child("No spaces."))))
    .child(footer(t, "hjkl move · ↵ show · 1–9 focus agent · space preview · esc close", note));
  return h_flex()
    .id("expose")
    .track_focus(view.handle)
    .on_key_down((e, cx) => {
      if (!key(view, e)) return;
      cx.stop_propagation();
      cx.notify();
    })
    .size_full()
    .min_h(0)
    .justify_center()
    .opacity(view.entered ? 1 : 0)
    .transition("opacity", { duration: 140 })
    .on_mouse_down("left", () => close())
    .child(card);
}
