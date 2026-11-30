// Tracked GitHub PRs, in herdr-core's `jj-prs` document on every machine:
// { prs: { "<url>": { on, at, by? } } }, the newest `at` winning everywhere. A PR is tracked
// once an agent or a space holds it on purpose (a link by hand, herdr-link.mjs, a session the
// board or the review dialog started, a PR Claude recorded), not through its branch alone, or
// by `t` on the board. Untracked by hand, it keeps who held it then (`by`), so only a new holder
// tracks it again; a day after it's merged or closed it untracks itself. The spaces sidebar is
// the only writer and shares the shown ones as shared("prs.tracked") ([{ url, at }]); the others
// ask it through shared("prs.track.ask") ([{ url, on }]), showing the change at once.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, machines, openOverlay, settings, shared, setShared, terminals, window } from "herdr";
import { canon, docOf, updateDoc } from "./docs.js";
import { GH, graphql, openItem, prKey, stateMark, tipOf, unknown } from "./github.js";
import { startOf } from "./board-data.js";
import { RANK, statusMark } from "./agent-parts.js";

const NAME = "jj-prs";
const DAY = 86400000;
const FORGET = 30 * DAY;
const PULL = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/;

const shaped = (v) => ({ prs: v?.prs ?? {} });
const trackedOf = async (on) => shaped((await docOf(NAME, on)).value);
const updateTracked = (on, update) => updateDoc(NAME, on, shaped, update);
const newer = (a, b) => !b || (a.at ?? 0) > (b.at ?? 0);
const ended = (it) => it?.state === "merged" || it?.state === "closed";
const expired = (it, now) => ended(it) && Boolean(it.closed) && now - it.closed > DAY;

function holdersOf(...maps) {
  const out = new Map();
  for (const m of maps) for (const [id, urls] of Object.entries(m ?? {})) for (const u of urls ?? []) if (PULL.test(u)) (out.get(u) ?? out.set(u, new Set()).get(u)).add(id);
  return out;
}

// Asks first, then holders track what isn't tracked yet (an untracked one only for a holder
// not in its `by`, and only once GitHub said what it is), then ended PRs untrack. Untracked
// for a month and held by nobody, an entry goes (`drop`).
function settle(prs, holders, items, asks, now) {
  const out = { ...prs };
  const held = (url) => [...(holders.get(url) ?? [])];
  for (const a of asks) out[a.url] = a.on ? { on: true, at: now } : { on: false, at: now, by: held(a.url) };
  for (const [url, hs] of holders) {
    const it = items[url];
    if (it?.kind !== "pr" || !GH[it.state] || expired(it, now)) continue;
    const e = out[url];
    if (!e || (!e.on && [...hs].some((h) => !(e.by ?? []).includes(h)))) out[url] = { on: true, at: now };
  }
  const drop = new Set();
  for (const [url, e] of Object.entries(out)) {
    if (e.on && expired(items[url], now)) out[url] = { on: false, at: now, by: held(url) };
    else if (!e.on && now - e.at > FORGET && !holders.has(url)) {
      delete out[url];
      drop.add(url);
    }
  }
  return { prs: out, drop };
}

function tidy(doc, prs, drop, now) {
  for (const url of drop) if (doc.prs[url] && !doc.prs[url].on && now - doc.prs[url].at > FORGET) delete doc.prs[url];
  for (const [url, e] of Object.entries(prs)) if (newer(e, doc.prs[url])) doc.prs[url] = e;
  return doc;
}

function visible(prs, items, now) {
  const list = Object.entries(prs).filter(([url, e]) => e.on && !expired(items[url], now)).map(([url, e]) => ({ url, at: e.at }));
  const end = (x) => (ended(items[x.url]) ? items[x.url].closed || x.at : 0);
  return list.sort((a, b) => Boolean(end(a)) - Boolean(end(b)) || end(b) - end(a) || b.at - a.at);
}

export function trackedInit(view) {
  view.tracked = {};
  view.trackedAt = 0;
  view.trackRetry = 0;
  view.trackedRead = false;
  view.trackAsks = false;
  view.trackSyncing = false;
  view.hoverPr = null;
  view.prInfo = {};
  view.detailAt = 0;
  view.detailRetry = 0;
  view.detailStamp = null;
  view.detailing = false;
}

export const trackedUrls = (view) => [...new Set([...Object.entries(view.tracked).filter(([, e]) => e.on).map(([u]) => u), ...(shared("prs.tracked") ?? []).map((x) => x.url)])];

export function askTrack(url, on) {
  const now = shared("prs.tracked") ?? [];
  setShared("prs.tracked", on ? [{ url, at: Date.now() }, ...now.filter((x) => x.url !== url)] : now.filter((x) => x.url !== url));
  setShared("prs.track.ask", [...(shared("prs.track.ask") ?? []), { url, on }]);
}

export function publishTracked(view) {
  if (!view.trackedRead || view.trackAsks || (shared("prs.track.ask") ?? []).length) return;
  const list = visible(view.tracked, view.items, Date.now());
  if (JSON.stringify(list) !== JSON.stringify(shared("prs.tracked") ?? [])) setShared("prs.tracked", list);
}

export function trackedDue(view, now, cx) {
  const asks = shared("prs.track.ask") ?? [];
  if (view.trackSyncing || now < view.trackRetry || (!asks.length && now - view.trackedAt < (window().active ? 10000 : 60000))) return;
  view.trackSyncing = true;
  view.trackedAt = now;
  if (asks.length) {
    setShared("prs.track.ask", []);
    view.trackAsks = true;
  }
  cx.spawn(async (cx) => {
    const docs = {};
    for (const m of machines().filter((m) => m.layout === "ready")) {
      try {
        docs[m.name ?? ""] = await trackedOf(m.name ?? null);
      } catch {}
    }
    if (Object.keys(docs).length) {
      const at = Date.now();
      const prs = { ...view.tracked };
      for (const doc of Object.values(docs)) for (const [url, e] of Object.entries(doc.prs)) if (newer(e, prs[url])) prs[url] = e;
      const holders = holdersOf(shared("github.agent-links"), shared("github.links"), view.agentLinks);
      const next = settle(prs, holders, view.items, asks, at);
      view.tracked = next.prs;
      view.trackedRead = true;
      for (const [key, doc] of Object.entries(docs)) {
        const fix = (d) => tidy(d, next.prs, next.drop, at);
        if (canon(fix(JSON.parse(JSON.stringify(doc)))) === canon(doc)) continue;
        try {
          await updateTracked(key || null, fix);
        } catch {}
      }
    } else if (asks.length) {
      setShared("prs.track.ask", [...asks, ...(shared("prs.track.ask") ?? [])]);
      view.trackRetry = Date.now() + 10000;
    }
    view.trackAsks = false;
    view.trackSyncing = false;
    publishTracked(view);
    cx.notify();
  });
}

export function openConnected(it) {
  openOverlay({ mod: "jj-sessions", kind: "dialog", width: 680, height: 440, props: { tasks: true, url: it.url, start: startOf(it), item: { kind: it.kind, repo: it.repo, list: it.list, number: it.number, title: it.title, state: it.state } } });
}

function connections() {
  const direct = shared("github")?.shown?.direct ?? {};
  const live = new Map();
  for (const a of agents()) for (const u of direct[a.address] ?? []) (live.get(u) ?? live.set(u, []).get(u)).push(a);
  const running = new Set();
  for (const x of terminals()) {
    const sid = x.state === "live" && x.labels?.["claude.session"];
    if (sid) running.add(x.address.includes("/") ? `${x.address.split("/")[0]}/${sid}` : sid);
  }
  const past = new Map();
  for (const [id, e] of Object.entries(shared("tasks.sessions") ?? {})) if (!running.has(id)) for (const u of e.links ?? []) past.set(u, (past.get(u) ?? 0) + 1);
  return { live, past };
}

const lead = (list) => list.reduce((m, a) => (!m || (RANK[a.status] ?? 0) > (RANK[m.status] ?? 0) ? a : m), null);

function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : `${Math.round(s / 3600)}h`;
}

const GREEN = ["#1a7f37", "#3fb950"], RED = ["#cf222e", "#f85149"], YELLOW = ["#9a6700", "#d29922"], BLUE = ["#0969da", "#4493f8"];
const DETAILS = 2 * 60000;
const ROW = 42;
const FIELDS = "author { login } isDraft reviewDecision totalCommentsCount latestReviews(first: 20) { nodes { author { login } state } } commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } comments(last: 50) { nodes { createdAt author { login } } } reviews(last: 30) { nodes { createdAt body author { login } } } reviewThreads(last: 30) { nodes { comments(last: 20) { nodes { createdAt author { login } } } } }";
const ASKED = 'search(query: "is:pr is:open archived:false review-requested:@me", type: ISSUE, first: 100) { nodes { ... on PullRequest { url } } }';
const CHECKS = { SUCCESS: ["check", GREEN, "Checks passed"], FAILURE: ["x", RED, "Checks failed"], ERROR: ["x", RED, "Checks failed"], PENDING: [null, YELLOW, "Checks running"], EXPECTED: [null, YELLOW, "Checks expected"] };

// notes: when each comment by someone else was made (in the conversation, in a review, on a line).
function infoOf(n, login, requested) {
  const others = (list) => list.filter((c) => c.author && c.author.login !== login).map((c) => Date.parse(c.createdAt) || 0);
  return {
    mine: n.author?.login === login,
    draft: Boolean(n.isDraft),
    review: n.reviewDecision ?? null,
    reviewed: (n.latestReviews?.nodes ?? []).find((r) => r.author?.login === login)?.state ?? null,
    requested,
    checks: n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null,
    comments: n.totalCommentsCount ?? 0,
    notes: [...others(n.comments?.nodes ?? []), ...others((n.reviews?.nodes ?? []).filter((r) => r.body?.trim())), ...(n.reviewThreads?.nodes ?? []).flatMap((th) => others(th.comments?.nodes ?? []))],
  };
}

async function fetchDetails(urls) {
  const out = {};
  for (let i = 0; i < urls.length; i += 20) {
    const chunk = urls.slice(i, i + 20);
    const data = await graphql(`viewer { login } rr: ${ASKED} ${chunk.map((u, j) => `t${j}: resource(url: ${JSON.stringify(u)}) { ... on PullRequest { ${FIELDS} } }`).join(" ")}`);
    if (!data?.viewer) throw new Error("GitHub didn't answer.");
    const asked = new Set((data.rr?.nodes ?? []).map((n) => n.url));
    chunk.forEach((u, j) => {
      if (data[`t${j}`]) out[u] = infoOf(data[`t${j}`], data.viewer.login, asked.has(u));
    });
  }
  return out;
}

// The open tracked PRs' reviews, checks and comments: at once for a new one or new news about
// one, and every two minutes while the window is in front.
export function detailsDue(view, now, cx) {
  if (view.detailing || now < view.detailRetry) return;
  const unread = shared("github")?.unread ?? {};
  const urls = (shared("prs.tracked") ?? []).map((x) => x.url).filter((u) => !ended(view.items[u]));
  const stamp = JSON.stringify(urls.map((u) => [u, unread[prKey(view.items[u])]?.at ?? 0]));
  if (!urls.length || (stamp === view.detailStamp && (!window().active || now - view.detailAt < DETAILS))) return;
  view.detailing = true;
  view.detailStamp = stamp;
  view.detailAt = now;
  cx.spawn(async (cx) => {
    try {
      const fresh = await fetchDetails(urls);
      view.prInfo = Object.fromEntries(urls.map((u) => [u, fresh[u] ?? view.prInfo[u]]).filter(([, v]) => v));
    } catch {
      view.detailRetry = Date.now() + 10 * 60000;
    }
    view.detailing = false;
    cx.notify();
  });
}

// Whose move it is; act: yours (to merge, fix, review or answer).
function turnOf(it, info, fresh) {
  if (!info) return null;
  const news = fresh > 0;
  if (info.mine) {
    if (info.draft) return { label: "Draft", act: news };
    if (info.checks === "FAILURE" || info.checks === "ERROR") return { label: "Checks failed", color: RED, act: true };
    if (info.review === "CHANGES_REQUESTED") return { label: "Changes requested", color: RED, act: true };
    if (it.state === "queued") return { label: "Merge queued", color: YELLOW, act: news };
    if (info.review === "APPROVED") return { label: "Approved", color: GREEN, act: true };
    return { label: "Waiting for review", act: news };
  }
  if (info.requested) return { label: "Your review", color: YELLOW, act: true };
  if (info.review === "APPROVED") return { label: "Approved", color: GREEN, act: news };
  if (info.reviewed === "CHANGES_REQUESTED" || info.review === "CHANGES_REQUESTED") return { label: "Waiting on author", act: news };
  return { label: "Waiting for review", act: news };
}

function factsOf(view, x, con) {
  const it = view.items[x.url] ?? unknown(x.url, 0);
  const info = ended(it) ? null : view.prInfo[x.url] ?? null;
  const unread = shared("github")?.unread?.[prKey(it)];
  const fresh = info && unread ? info.notes.filter((at) => at > unread.read).length : 0;
  return { x, it, info, fresh, turn: turnOf(it, info, fresh), live: con.live.get(x.url) ?? [], past: con.past.get(x.url) ?? 0 };
}

function prRow(view, f, t) {
  const { x, it, info, fresh, turn, live, past } = f;
  const s = GH[it.state];
  const pick = (c) => c[settings()?.dark ? 1 : 0];
  const top = lead(live);
  const check = info && CHECKS[info.checks];
  const review = info && turn?.label !== "Approved" && turn?.label !== "Changes requested" && turn?.label !== "Waiting on author" ? info.review : null;
  const meta = view.hoverPr === x.url
    ? div().id(`tracked-x-${x.url}`).size(18).flex_none().flex().items_center().justify_center().rounded(5).text_color(t.dim)
      .hover((st) => st.bg(t.selected).text_color(t.foreground))
      .tooltip("Untrack")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        view.hoverPr = null;
        askTrack(x.url, false);
        cx.notify();
      })
      .child(svg("mods/workspace-chrome/x.svg").size(11))
    : top ? h_flex().flex_none().gap(4).items_center().text_size(11).text_color(t.dim).child(statusMark(t, top, true)).when(live.length > 1, (el) => el.child(String(live.length)))
    : past ? h_flex().flex_none().gap(3).items_center().text_size(11).text_color(t.dim).child(svg("mods/workspace-chrome/terminal.svg").size(11)).child(String(past))
    : div();
  const chips = ended(it)
    ? [div().child(`${s.label}${it.closed ? ` ${ago(it.closed)} ago` : ""}`)]
    : [
        ...(turn ? [div().flex_none().text_color(turn.color ? pick(turn.color) : t.dim).when(turn.act, (el) => el.font_semibold()).child(turn.label)] : []),
        ...(review === "APPROVED" ? [div().flex_none().text_color(pick(GREEN)).child("Approved")] : []),
        ...(review === "CHANGES_REQUESTED" ? [div().flex_none().text_color(pick(RED)).child("Changes requested")] : []),
        ...(check && turn?.label !== "Checks failed" ? [check[0] ? svg(`mods/workspace-chrome/${check[0]}.svg`).size(11).flex_none().text_color(pick(check[1])) : div().size(6).flex_none().rounded(3).bg(pick(check[1]))] : []),
        ...(info?.comments || fresh ? [h_flex().flex_none().gap(3).items_center().text_color(fresh ? pick(BLUE) : t.dim).when(fresh > 0, (el) => el.font_semibold())
          .child(svg("mods/jj-spaces/message-square.svg").size(11))
          .child(fresh ? `${info.comments} · ${fresh} new` : String(info.comments))] : []),
      ];
  const tip = [tipOf(it, s), turn?.label, check?.[2], info && `${info.comments} comment${info.comments === 1 ? "" : "s"}${fresh ? `, ${fresh} new` : ""}`].filter(Boolean).join(" · ");
  return v_flex().id(`tracked-${x.url}`).h(ROW).flex_none().px(8).justify_center().rounded(8).cursor_pointer()
    .hover((st) => st.bg(t.hover))
    .tooltip(tip)
    .on_hover((hovered, cx) => {
      const next = hovered ? x.url : view.hoverPr === x.url ? null : view.hoverPr;
      if (next === view.hoverPr) return;
      view.hoverPr = next;
      cx.notify();
    })
    .on_click(() => openConnected(it))
    .child(h_flex().h(20).gap(7).items_center().text_size(12.5)
      .child(h_flex().id(`tracked-open-${x.url}`).w(14).flex_none().justify_center().tooltip("Open on GitHub")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          openItem(it, cx);
        })
        .child(stateMark(it, t, 12)))
      .child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${it.repo.split("/").pop()}#${it.number ?? "?"}`))
      .child(div().flex_1().min_w(0).truncate().text_color(ended(it) ? t.muted : t.foreground).child(it.title))
      .child(meta))
    .child(h_flex().h(16).pl(21).gap(8).items_center().overflow_hidden().text_size(11).text_color(t.dim).children(chips));
}

// Pinned under the spaces list, folded in shared("prs.open") (this Mac's); on the rail one cell
// that opens the board's PRs. Folded, its count says when one needs you.
export function trackedSection(view, t, collapsed, showBoard) {
  const list = shared("prs.tracked") ?? [];
  if (!list.length) return null;
  const con = connections();
  const facts = list.map((x) => factsOf(view, x, con));
  const top = lead(facts.flatMap((f) => f.live))?.status;
  const loud = facts.some((f) => f.turn?.act) ? t.blocked : top && top !== "idle" ? t[top] : null;
  if (collapsed)
    return h_flex().flex_none().justify_center().py(6).border_t_1().border_color(t.border)
      .child(v_flex().id("tracked-rail").w(32).py(4).gap(2).items_center().rounded(6).cursor_pointer().text_size(10).text_color(loud ?? t.dim)
        .hover((st) => st.bg(t.hover))
        .tooltip(`Tracked PRs · ${list.length}`)
        .on_click(() => showBoard())
        .child(svg(GH.open.icon).size(13))
        .child(String(list.length)));
  const open = shared("prs.open") !== false;
  const head = h_flex().id("tracked-head").h(26).flex_none().px(8).gap(7).items_center().rounded(6).text_size(11).text_color(t.dim).cursor_pointer()
    .hover((st) => st.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => {
      setShared("prs.open", !open);
      cx.notify();
    })
    .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
    .child(div().flex_1().child("Tracked PRs"))
    .child(div().flex_none().text_color(!open && loud ? loud : t.dim).child(String(list.length)));
  return v_flex().flex_none().max_h("40%").px(8).pt(4).pb(8).border_t_1().border_color(t.border)
    .child(head)
    .when(open, (el) => el.child(v_flex().id("tracked-list").h(Math.min(list.length, 6) * ROW).flex_shrink_1().min_h(0).overflow_y_scrollbar().children(facts.map((f) => prRow(view, f, t)))));
}
