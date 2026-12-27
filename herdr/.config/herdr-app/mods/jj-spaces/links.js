// The link dialog of an agent: its GitHub PRs and issues, Trello cards and Figma links, those
// linked by hand beside its space's branch's PR and its Claude session's, then what those bring
// along (a PR's issues, an issue's PRs, their Trello cards and Figma links: "via #12"), then its
// repo's open PRs to link.
// Typing filters both (a number picks that one; a URL or owner/repo#12 is looked up).
// ^D (or the row's button) unlinks one linked by hand, and hides the others from the
// agent until ^D shows them again. ^L (or the pin) links one of the others
// (its branch's PR, a Claude session's) by hand, which tracks a PR (tracked.js). Both are kept on the agent's
// machine (docs.js), so every screen shows the same, and with its Claude session, for when it's resumed.
// A jj-spaces overlay with props { link: spaceId, agent?: terminalAddress }: without an agent, the
// space's focused one, else its first; a space without agents only shows its branch's PR.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, ScrollHandle } from "gpui-base";
import { props, closeOverlay, theme, spaces, panes, agents, terminals, exec, shared, setShared } from "herdr";
import { badge, expand, githubRepo, openPrs, openUrl, resolve } from "./github.js";
import { linkSettings } from "./trello.js";
import { editLinks, forgetHistory, linksOf, split } from "./docs.js";
import { describe, telling } from "./agent-parts.js";
import { sessionIn } from "./claude.js";
import { footer, lit, searchBar, sectionHead } from "./ui.js";

const spaceOf = () => spaces().find((s) => s.id === props()?.link);
function pickAgent(space) {
  const mates = agents().filter((a) => a.space === space);
  const top = mates.filter((a) => !terminals().find((t) => t.address === a.address)?.parent);
  return (mates.find((a) => a.focused) ?? top[0] ?? mates[0])?.address ?? null;
}
const nameOf = (a) => describe(a, terminals().find((t) => t.address === a.address)?.labels) ?? telling(a) ?? (a.tab_name || a.address);
const spaceName = (s) => shared("names")?.spaces?.[s.id] ?? s.name;
const NO_AGENT = "No agent in this space to link it to: start one first.";
const open = (url, cx) => cx.spawn(async () => { await openUrl(url); });

export function linkInit(view, cx) {
  view.resolved = {}; // url -> item, until the sidebar has asked GitHub itself
  view.error = "";
  view.agent = props()?.agent ?? pickAgent(props()?.link);
  view.busy = false;
  view.repo = undefined;
  view.open = undefined; // the repo's open PRs; null when there are none to list
  view.at = 0;
  view.rows = [];
  view.childOf = [];
  view.scroll = ScrollHandle.new();
  view.handle = cx.focus_handle();
  view.input = InputState.new({ placeholder: "Filter open PRs, or paste a PR, issue, Trello or Figma URL, owner/repo#12 or #12" });
  view.input.on("change", (_e, cx) => { view.error = ""; view.at = 0; cx.notify(); });
  view.input.on("submit", (_e, cx) => enter(view, cx));
  view.input.focus();
  const s = spaceOf();
  if (!s) return;
  // The latest from its machine, once the sidebar has moved this screen's own links there.
  const [on] = split(s.id);
  if ((shared("github.links.moved") ?? []).includes(on ?? "")) {
    cx.spawn(async (cx) => {
      try {
        const { value } = await linksOf(on);
        cache({ space: s.id }, value.spaces[split(s.id)[1]]);
        for (const a of agents().filter((a) => a.space === s.id)) cache({ agent: a.address }, value.agents[split(a.address)[1]]);
      } catch {}
      cx.notify();
    });
  }
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  const folder = panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
  cx.spawn(async (cx) => {
    const r = await exec("git", ["remote", "get-url", "origin"], { cwd: folder, on: s.machine }).catch(() => null);
    view.repo = r?.code === 0 ? githubRepo(r.stdout) : null;
    cx.notify();
    if (!view.repo) return (view.open = null);
    try {
      view.open = await openPrs(view.repo);
    } catch (e) {
      view.open = null;
      view.error = String(e?.message ?? e);
    }
    cx.notify();
  });
}

// Where this screen keeps a space's or an agent's copy: { key: list } by its id.
const keysOf = (target) => (target.agent ? { links: "github.agent-links", hidden: "github.agent-hidden" } : { links: "github.links", hidden: "github.hidden" });

// A space's or an agent's { links, hidden } into this screen's copy of them.
function cache(target, entry) {
  const id = target.agent ?? target.space;
  for (const [field, key] of Object.entries(keysOf(target))) {
    const list = entry?.[field] ?? [];
    const { [id]: _, ...rest } = shared(key) ?? {};
    const next = list.length ? { ...rest, [id]: list } : rest;
    if (JSON.stringify(next) !== JSON.stringify(shared(key) ?? {})) setShared(key, next);
  }
}

// Shows a change at once, then makes it on the space's machine.
function save(view, target, change, cx) {
  const id = target.agent ?? target.space;
  const keys = keysOf(target);
  cache(target, change({ links: shared(keys.links)?.[id] ?? [], hidden: shared(keys.hidden)?.[id] ?? [] }));
  cx.spawn(async (cx) => {
    try {
      const doc = await editLinks(target, change);
      cache(target, doc[target.agent ? "agents" : "spaces"][split(id)[1]]);
    } catch (e) {
      view.error = `Couldn't save it on ${split(id)[0] ?? "this computer"}: ${e?.message ?? e}`;
    }
    cx.notify();
  });
}

const add = (list, url) => (list.includes(url) ? list : [...list, url]);
const without = (list, url) => list.filter((u) => u !== url);

function link(view, it, cx) {
  if (!view.agent) return void (view.error = NO_AGENT);
  view.resolved[it.url] = it;
  save(view, { agent: view.agent }, (e) => ({ ...e, links: add(e.links, it.url) }), cx);
  view.input.set_value("");
}

function keep(view, r, cx) {
  if (!r || r.pr || r.owner) return;
  if (!view.agent) return void (view.error = NO_AGENT);
  save(view, { agent: view.agent }, (e) => ({ ...e, links: add(e.links, r.url) }), cx);
}

// ↵: links the chosen open PR, opens the chosen linked one, or looks up what's typed.
function enter(view, cx) {
  const sel = view.rows[view.at];
  if (sel?.pr) return link(view, sel.pr, cx);
  if (sel) return open(sel.url, cx);
  const text = view.input.value();
  if (view.busy || !text.trim()) return;
  view.busy = true;
  view.error = "";
  cx.notify();
  cx.spawn(async (cx) => {
    try {
      link(view, await resolve(text, view.repo), cx);
    } catch (e) {
      view.error = String(e?.message ?? e);
    }
    view.busy = false;
    cx.notify();
  });
}

// Unlinks a row from the space or agent it was linked to by hand; hides or shows
// again one from the branch or Claude, on the agent. What's unlinked or hidden is
// forgotten by the Claude session it was on too (jj-tasks).
function drop(view, id, r, cx) {
  if (!r || r.pr) return;
  if (r.owner) save(view, r.owner, (e) => ({ ...e, links: without(e.links, r.url) }), cx);
  else {
    const target = view.agent ? { agent: view.agent } : { space: id };
    save(view, target, (e) => ({ ...e, hidden: r.hidden ? without(e.hidden, r.url) : add(e.hidden, r.url) }), cx);
    if (view.agent && r.hidden && shared("github.hidden")?.[id]?.includes(r.url)) save(view, { space: id }, (e) => ({ ...e, hidden: without(e.hidden, r.url) }), cx);
  }
  if (!r.owner && r.hidden) return;
  const on = view.agent && !r.owner?.space ? [view.agent] : agents().filter((a) => a.space === id).map((a) => a.address);
  const sids = terminals().filter((t) => on.includes(t.address)).map((t) => sessionIn(t)?.sid).filter(Boolean);
  if (sids.length) forgetHistory(split(id)[0], sids, r.url).catch(() => null);
}

const REFERENCE = /github\.com\/|trello\.com\/c\/|figma\.com\/|^[\w.-]+\/[\w.-]+#\d+$/;
const via = (it) => (it?.kind === "trello" ? "a card" : `#${it?.number ?? "?"}`);

// What's typed: nothing (everything), a number (that one), a reference elsewhere
// (nothing here: ↵ looks it up), or words every one of which must appear.
function filter(text) {
  const s = text.trim().toLowerCase();
  const n = s.match(/^#?(\d+)$/);
  if (!s) return () => true;
  if (n) return (it) => it?.number === Number(n[1]);
  if (REFERENCE.test(s)) return () => false;
  const words = s.split(/\s+/);
  return (it, url) => words.every((w) => `#${it?.number ?? ""} ${it?.title ?? ""} ${it?.branch ?? ""} ${it?.author ?? ""} ${url}`.toLowerCase().includes(w));
}

export function linkRender(view) {
  const t = theme();
  const s = spaceOf();
  const id = props()?.link;
  const agent = view.agent ? agents().find((a) => a.address === view.agent) ?? { address: view.agent } : null;
  const gh = shared("github") ?? {};
  const items = { ...view.resolved, ...(gh.items ?? {}) };
  const hidden = new Set([...(shared("github.hidden")?.[id] ?? []), ...(shared("github.agent-hidden")?.[view.agent] ?? [])]);
  const text = view.input.value().trim();
  const wanted = filter(text);
  const linked = [];
  const seen = new Set();
  const push = (url, from, owner) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    linked.push({ url, from, owner, hidden: !owner && hidden.has(url) });
  };
  if (agent) {
    for (const url of shared("github.agent-links")?.[agent.address] ?? []) push(url, "linked", { agent: agent.address });
    for (const url of gh.agents?.[agent.address] ?? []) push(url, "Claude session");
    for (const url of shared("github.links")?.[id] ?? []) push(url, "space", { space: id });
    push(gh.branches?.[id], "branch");
  } else {
    for (const url of shared("github.links")?.[id] ?? []) push(url, "linked", { space: id });
    push(gh.branches?.[id], "branch");
  }
  const shown = linked.filter((r) => !r.hidden).map((r) => r.url);
  for (const e of expand(shown, items, linkSettings(shared("jj-links")))) if (e.via) push(e.url, `via ${via(items[e.via])}`);
  const mine = linked.filter((r) => wanted(items[r.url], r.url));
  const candidates = (view.open ?? []).filter((p) => !seen.has(p.url));
  const others = candidates.filter((p) => wanted(p, p.url)).map((p) => ({ url: p.url, pr: p }));
  view.rows = [...mine, ...others];
  view.at = Math.min(view.at, Math.max(0, view.rows.length - 1));
  const selected = view.rows[view.at];
  const verb = (r) => (r.owner ? "unlink" : r.hidden ? "show" : "hide");

  const base = (r, i) => h_flex()
    .id(`${r.pr ? "open" : "link"}-${r.url}`)
    .h(34)
    .px(10)
    .gap(10)
    .flex_none()
    .items_center()
    .rounded(8)
    .cursor_pointer()
    .when(i === view.at, (el) => el.bg(lit(t)))
    .when(i !== view.at, (el) => el.hover((el) => el.bg(t.hover)));
  const linkedRow = (r, i) => base(r, i)
    .when(r.hidden, (el) => el.opacity(0.5))
    .on_click((_e, cx) => open(r.url, cx))
    .child(div().w(52).flex_none().child(badge(r.url, items, t, `link-badge-${r.url}`)))
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(items[r.url]?.title || r.url.replace(/^https:\/\/(github\.com\/)?/, "")))
    .child(div().flex_none().max_w(160).truncate().text_size(11).text_color(t.dim).child(r.hidden ? `hidden · ${r.from}` : r.from))
    .when(!r.owner && Boolean(agent), (el) => el.child(div().id(`keep-${r.url}`).flex_none().p(2).rounded(4).text_color(t.dim)
      .hover((el) => el.bg(t.selected).text_color(t.foreground))
      .tooltip("Link it to the agent by hand")
      .on_click((_e, cx) => { cx.stop_propagation(); keep(view, r, cx); })
      .child(svg("mods/workspace-chrome/pin.svg").size(12))))
    .child(div().id(`drop-${r.url}`).flex_none().p(2).rounded(4).text_color(t.dim)
      .hover((el) => el.bg(t.selected).text_color(t.foreground))
      .tooltip(r.owner ? "Unlink" : r.hidden ? "Show in the sidebar" : "Hide from the sidebar")
      .on_click((_e, cx) => { cx.stop_propagation(); drop(view, id, r, cx); })
      .child(svg(`mods/workspace-chrome/${r.hidden ? "plus" : "x"}.svg`).size(12)));
  const openRow = (r, i) => base(r, i)
    .on_click((_e, cx) => { link(view, r.pr, cx); cx.notify(); })
    .child(div().w(52).flex_none().child(badge(r.url, { [r.url]: r.pr }, t, `open-badge-${r.url}`)))
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.pr.title))
    .child(div().flex_none().max_w(200).truncate().text_size(11).text_color(t.dim).child(r.pr.mine ? r.pr.branch : `${r.pr.author} · ${r.pr.branch}`));
  const header = (label) => sectionHead(t, ...label.split(" · "));

  const children = [];
  view.childOf = [];
  let n = 0;
  if (mine.length) children.push(header("Linked"));
  for (const r of mine) { view.childOf[n] = children.length; children.push(linkedRow(r, n++)); }
  if (view.repo) {
    const count = others.length === candidates.length ? `${candidates.length}` : `${others.length} of ${candidates.length}`;
    children.push(header(view.open === undefined ? `Open in ${view.repo} · loading…` : `Open in ${view.repo} · ${count}`));
  }
  for (const r of others) { view.childOf[n] = children.length; children.push(openRow(r, n++)); }
  const empty = !view.rows.length && view.open !== undefined;
  const why = !text
    ? agent
      ? "Nothing linked to this agent yet. PRs its Claude session opens show up here too, with their issues, Trello cards and Figma links."
      : "No agent here to link anything to, and its branch has no PR."
    : REFERENCE.test(text) ? "↵ looks it up."
    : /^#?\d+$/.test(text) ? `${text.replace(/^#?/, "#")} isn't here: ↵ looks it up on GitHub.`
    : "Nothing matches.";

  const hint = view.busy ? "" : [
    view.rows.length > 1 ? "↑↓ choose" : "",
    selected?.pr ? "↵ link" : selected ? "↵ open" : text ? "↵ look up" : "",
    selected && !selected.pr && !selected.owner && agent ? "^L link" : "",
    selected && !selected.pr ? `^D ${verb(selected)}` : "",
    "esc close",
  ].filter(Boolean).join(" · ");

  return v_flex()
    .id("links")
    .track_focus(view.handle)
    .on_key_down((e, cx) => {
      const ctrl = e.modifiers.control && !e.modifiers.platform && !e.modifiers.alt && !e.modifiers.shift;
      const count = view.rows.length;
      if (e.key === "escape") return closeOverlay(props().overlay);
      if ((e.key === "down" || (ctrl && (e.key === "j" || e.key === "n"))) && count) view.at = (view.at + 1) % count;
      else if ((e.key === "up" || (ctrl && (e.key === "k" || e.key === "p"))) && count) view.at = (view.at + count - 1) % count;
      else if (ctrl && e.key === "d") drop(view, id, selected, cx);
      else if (ctrl && e.key === "l") keep(view, selected, cx);
      else return;
      view.scroll.scroll_to_item(view.childOf[view.at] ?? 0);
      cx.stop_propagation();
      cx.notify();
    })
    .size_full()
    .bg(t.popover)
    .text_size(13)
    .child(h_flex().h(40).flex_none().px(16).items_center().border_b_1().border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().font_medium().text_color(t.foreground)
        .child(agent ? `Links of ${agent.pane ? nameOf(agent) : "the agent"}${s ? ` in ${spaceName(s)}` : ""}` : `Links${s ? ` of ${spaceName(s)}` : ""}`)))
    .child(searchBar(t, view.input))
    .child(v_flex().id("link-list").flex_1().min_h(0).px(6).py(4).overflow_y_scrollbar().track_scroll(view.scroll)
      .children(children)
      .when(empty, (el) => el.child(div().p(8).text_color(t.dim).child(why))))
    .child(footer(t, hint, view.busy ? "looking it up…" : null, view.error));
}
