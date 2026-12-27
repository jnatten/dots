// The spaces sidebar as a tree (its Agents pref "tree", from the spacing dialog's Sidebar
// tab): each space's agents under it, and their sub-agents under them. The agents list's
// block (jj-agents) is hidden meanwhile, except on the rail, and the agent order next/prev
// go by is this tree's. Drawn with jj-agents' own pieces (agent-parts.js, a copy of its parts.js).
// Its Tabs pref puts a space's agents and terminals under a header per tab: always, or when
// they're in more than one ("several"). A space, a tab header and an agent with sub-agents fold
// (fold.js); a folded space's or tab's agents keep their place in the agent order. An agent's row
// has its links' badges (shared("github").shown.agents, which jj-spaces' main.js finds).

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, spaces, focused, openOverlay, run, setAgentOrder, shared, setShared } from "herdr";
import { activity, clean, describe, duration, icon, machineIcon, menu, pref as agentPref, since, soft, statusMark, subRow, subTree, telling, trackChanges, treeLines, treeReach } from "./agent-parts.js";
import { terminalRows } from "./commands.js";
import { kinds } from "./github.js";
import { foldArrow, foldCount, hoverOn, isFolded, toggleFold } from "./fold.js";

// What every space's agents are drawn from, read once per render.
export function treeContext() {
  const list = agents();
  const all = terminals();
  const now = Date.now();
  trackChanges(list, now);
  // A kept sub-agent (one with a pane) is in agents() too: it goes under its parent, unless pinned.
  const nested = new Set(list.flatMap((a) => subTree(all, a.address).map((s) => s.t.address)));
  const by = new Map();
  for (const a of [...list].sort((x, y) => x.seq - y.seq)) {
    if (!a.pinned && nested.has(a.address)) continue;
    if (!by.has(a.space)) by.set(a.space, []);
    by.get(a.space).push(a);
  }
  return {
    by,
    all,
    now,
    listed: new Map(list.map((a) => [a.address, a.status])),
    terms: new Map(all.map((k) => [k.address, k])),
    tabs: new Map(spaces().flatMap((s) => s.tabs).map((tab) => [tab.id, tab])),
    shown: focused()?.agent,
    links: shared("github")?.shown?.agents ?? {},
    items: shared("github")?.items ?? {},
    order: [],
  };
}

// The badges of these agents' links; one with several opens the first agent's link dialog.
function linkBadges(ctx, id, members, t) {
  const urls = [...new Set(members.flatMap((a) => ctx?.links[a.address] ?? []))];
  if (!urls.length) return [];
  const a = members.find((a) => ctx.links[a.address]?.length);
  return [kinds(urls, ctx.items, t, id, () => openOverlay({ mod: "jj-spaces", kind: "dialog", width: 560, height: 0.7, props: { link: a.space, agent: a.address } }))];
}

// The agent order (agent.next/prev, jj-tabs) as the tree shows it.
export function publishOrder(ctx) {
  setAgentOrder(ctx.order);
  if (JSON.stringify(ctx.order) !== JSON.stringify(shared("agents.order") ?? [])) setShared("agents.order", ctx.order);
}

// What goes under a space: its agents (in the tree, `ctx`), then its terminals (`terms`, from
// terminalList), under a header per tab when `tabs` is "always", or "several" and they're in more than one;
// their lines and machine icons in `tint` (the space's folder's color). `more`: the folder's line goes
// on past them to its next space, so their last row doesn't end it.
export function spaceRows(view, w, t, ctx, terms, now, tabs, tint, more = false) {
  const members = ctx?.by.get(w.id) ?? [];
  if (isFolded(`space:${w.id}`)) {
    for (const a of members) ctx?.order.push(a.address);
    return [];
  }
  const groups = (w.tabs ?? [])
    .map((tab) => ({ tab, agents: members.filter((a) => a.tab === tab.id), terms: terms.filter((x) => x.p.tab === tab.id) }))
    .filter((g) => g.agents.length || g.terms.length);
  if (!(tabs === "always" ? groups.length : tabs === "several" && groups.length > 1)) {
    return [...(ctx ? agentRows(view, members, t, ctx, terms.length + (more ? 1 : 0), [], tint) : []), ...terminalRows(terms, t, now, [], tint, more)];
  }
  return groups.flatMap((g, i) => {
    const last = i === groups.length - 1 && !more;
    const lead = [last ? "" : "│"];
    const shut = isFolded(`tab:${g.tab.id}`);
    const head = tabRow(view, w, g.tab, last, t, tint, shut ? g.agents.length + g.terms.length : 0, shut ? linkBadges(ctx, `gh-tab-${g.tab.id}`, g.agents, t) : []);
    if (shut) {
      for (const a of g.agents) ctx?.order.push(a.address);
      return [head];
    }
    return [head, ...(ctx ? agentRows(view, g.agents, t, ctx, g.terms.length, lead, tint) : []), ...terminalRows(g.terms, t, now, lead, tint)];
  });
}

// With the Compact pref, a space's one row (an agent without sub-agents or a terminal) drawn into the
// space's own: `{ el, term }`, or null when it has more or none. Its name's tooltip says the space's `name`.
export function inlineRow(view, w, t, ctx, terms, now, tint, name) {
  if (isFolded(`space:${w.id}`)) return null;
  const members = ctx?.by.get(w.id) ?? [];
  if (members.length + terms.length !== 1) return null;
  if (terms.length) return { el: terminalRows(terms, t, now, [], tint, false, name)[0], term: true };
  const a = members[0];
  if (subTree(ctx.all, a.address).length) return null;
  ctx.order.push(a.address);
  return { el: agentRow(view, a, [], [], t, ctx, 6, tint, name), term: false };
}

// The row's lines; while it's hovered, the arrow (foldArrow) in place of its own elbow's tick, what
// reaches past it (`reach`) still drawn. `reach` and `down` as treeLines takes them.
function linesFor(t, lines, height, tint, mid, arrow, reach = 0, down = false) {
  if (!arrow) return treeLines(t, lines, height, tint, mid, reach, down);
  const last = lines[lines.length - 1];
  const boxes = treeLines(t, [...lines.slice(0, -1), last === "└" ? "╵" : "│"], height, tint, mid, reach, down);
  const box = boxes.pop();
  return [...boxes, box.relative().child(arrow.absolute().left(1).top(mid - 2).size(12))
    .when(reach > 0, (el) => el.child(div().absolute().left(13).right(0).top(mid + 2.5).h(1.5).bg(tint ? soft(t, tint) : t.input)))];
}

// A tab's header in the tree: its name, else its automatic one (names.js), else "Tab 2"; brighter
// when it's the space's shown tab; a click shows it. `hidden`: how many rows it folds away,
// `badges` their links.
function tabRow(view, w, tab, last, t, tint, hidden, badges) {
  const key = `tab:${tab.id}`;
  return h_flex()
    .id(`tree-tab-${tab.id}`)
    .pl(16)
    .pr(8)
    .h(20)
    .flex_none()
    .items_center()
    .rounded(6)
    .text_size(11)
    .text_color(tab.active ? t.muted : t.dim)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_hover(hoverOn(view, key))
    .on_click(() => {
      run("space.select", { id: w.id });
      run("tab.select", { id: tab.id });
    })
    .children(linesFor(t, [last ? "└" : "├"], 20, tint, 10, view.hoverRow === key ? foldArrow(key, tint ?? t.muted) : null))
    .child(div().flex_1().min_w(0).truncate().child(tab.named ? tab.name : (shared("names")?.tabs?.[tab.id] ?? `Tab ${tab.index}`)))
    .children(badges)
    .when(hidden > 0, (el) => el.child(foldCount(hidden, t).ml(6)));
}

// Agents hanging off the space's avatar (or a tab's header, `lead` in); a click on an agent's icon
// folds its sub-agents. `after`: rows that follow them there (terminals).
function agentRows(view, members, t, ctx, after = 0, lead = [], tint = null) {
  const pl = 16;
  return members.flatMap((a, i) => {
    ctx.order.push(a.address);
    const last = i === members.length - 1 && !after;
    const subs = subTree(ctx.all, a.address).map((s) => ({ ...s, lines: [...lead, last ? "" : "│", ...s.lines] }));
    const row = agentRow(view, a, [...lead, last ? "└" : "├"], subs, t, ctx, pl, tint);
    if (isFolded(`agent:${a.address}`)) return [row];
    const reach = lead.length ? 0 : treeReach();
    return [row, ...subs.map((s, j) => subRow(t, s, { shown: ctx.shown, compact: true, listed: ctx.listed, pl, tint, reach, down: (subs[j + 1]?.lines.length ?? 0) > s.lines.length }))];
  });
}

function agentRow(view, a, lines, subs, t, ctx, pl, tint, space = null) {
  const inline = space !== null;
  const term = ctx.terms.get(a.address);
  const tab = ctx.tabs.get(a.tab);
  const desc = describe(a, term?.labels);
  const name = desc ?? (tab?.named ? tab.name : null) ?? telling(a) ?? a.program?.name ?? a.title ?? "";
  const update = clean(term?.report?.msg) || null;
  const line2 = agentPref("line");
  const under = inline ? null : line2 === "update" ? update : line2 === "space" && tab?.named && tab.name !== name ? tab.name : null;
  const tip = [space, desc, tab?.named && tab.name !== name ? tab.name : null, under !== update ? update : null].filter(Boolean);
  const idle = a.status === "idle" && !a.focused;
  const when = since(a);
  const act = activity(t, a, term?.labels);
  const key = `agent:${a.address}`;
  const folded = isFolded(key);
  const machine = agentPref("machine") === "name" && a.address.includes("/") ? a.address.split("/")[0] : null;
  const pic = agentPref("icon") === "shown" ? icon(a.program, 14, t.foreground) : null;
  const reach = lines.length === 1 ? treeReach() : 0;
  const toggle = (_e, cx) => {
    cx.stop_propagation();
    toggleFold(key);
    cx.notify();
  };
  const head = h_flex().h(20).gap(6).items_center()
    .child(div().id(`tree-text-${a.address}`).flex_1().min_w(0).truncate().text_color(idle ? t.muted : t.foreground).child(name)
      .when(tip.length > 0, (el) => el.tooltip(tip.join("\n"))))
    .when(folded && subs.length > 0, (el) => el.child(div().id(`tree-fold-${a.address}`).flex_none().text_size(11).text_color(t.dim).cursor_pointer()
      .tooltip("Show sub-agents").on_click(toggle).child(`+${subs.length}`)))
    .when(Boolean(machine), (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child(machine)))
    .children(linkBadges(ctx, `gh-${a.address}`, [a], t))
    .when(Boolean(act), (el) => el.child(act))
    .when(Boolean(when), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(ctx.now - when))))
    .child(statusMark(t, a, true));
  return h_flex()
    .id(`tree-${a.address}`)
    .pl(pl)
    .pr(inline ? 6 : 8)
    .flex_none()
    .rounded(8)
    .text_size(12.5)
    .cursor_pointer()
    .when(Boolean(under), (el) => el.py(3))
    .when(!under, (el) => el.h(26).items_center())
    .when(a.focused, (el) => el.bg(t.raised))
    .hover((s) => s.bg(t.hover))
    .on_click(() => run("pane.focus", { pane: a.pane }))
    .on_mouse_down("right", () => menu(a))
    .when(subs.length > 0, (el) => el.on_hover(hoverOn(view, key)))
    .children(linesFor(t, lines, under ? 39 : 26, tint, under ? 10 : 13, subs.length > 0 && view.hoverRow === key ? foldArrow(key, tint ?? t.muted) : null, reach, subs.length > 0 && !folded))
    .when(Boolean(pic), (el) => el.child(h_flex().id(`tree-icon-${a.address}`).flex_none().h(20).mr(8).items_center().when(Boolean(under), (el) => el.self_start())
      .when(subs.length > 0, (el) => el.on_click(toggle))
      .child(pic)))
    .when(agentPref("machine") === "icon", (el) => el.child(machineIcon(t, a.address, tint).mr(8).when(Boolean(under), (el) => el.self_start())))
    .child(v_flex().flex_1().min_w(0)
      .child(head)
      .when(Boolean(under), (el) => el.child(div().h(16).truncate().text_size(11.5).text_color(t.dim).child(under))));
}
