// What the tracked PRs (tracked.js) and the board's PR rows say about a PR: whose move it is,
// its review, checks and comments (the new ones: by others since its unread notification was
// last read), and the live agents and ended sessions connected to it.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, settings, shared, terminals } from "herdr";
import { GH, graphql, prKey, tipOf } from "./github.js";
import { sessionIn } from "./claude.js";
import { RANK, statusMark } from "./agent-parts.js";

const GREEN = ["#1a7f37", "#3fb950"], RED = ["#cf222e", "#f85149"], YELLOW = ["#9a6700", "#d29922"], BLUE = ["#0969da", "#4493f8"];
const FIELDS = "author { login } isDraft reviewDecision totalCommentsCount latestReviews(first: 20) { nodes { author { login } state } } commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } comments(last: 50) { nodes { createdAt author { login } } } reviews(last: 30) { nodes { createdAt body author { login } } } reviewThreads(last: 30) { nodes { comments(last: 20) { nodes { createdAt author { login } } } } }";
const ASKED = 'search(query: "is:pr is:open archived:false review-requested:@me", type: ISSUE, first: 100) { nodes { ... on PullRequest { url } } }';
const CHECKS = { SUCCESS: ["check", GREEN, "Checks passed"], FAILURE: ["x", RED, "Checks failed"], ERROR: ["x", RED, "Checks failed"], PENDING: [null, YELLOW, "Checks running"], EXPECTED: [null, YELLOW, "Checks expected"] };

export const ended = (it) => it?.state === "merged" || it?.state === "closed";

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

export async function fetchDetails(urls) {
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

// A board PR (board-data.js) as fetchDetails has it, without whom its reviews were by.
export const boardInfo = (p) => ({ mine: Boolean(p.mine), draft: p.state === "draft", review: p.review ?? null, reviewed: null, requested: Boolean(p.rr), checks: p.checks ?? null, comments: p.comments ?? 0, notes: p.notes ?? [] });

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

function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`;
}

// The status line's parts, its tooltip, and whether the PR needs you.
export function statusOf(it, info, t) {
  const pick = (c) => c[settings()?.dark ? 1 : 0];
  const s = GH[it.state];
  if (ended(it)) return { chips: [div().flex_none().child(`${s.label}${it.closed ? ` ${ago(it.closed)} ago` : ""}`)], tip: tipOf(it, s), act: false };
  const unread = shared("github")?.unread?.[prKey(it)];
  const fresh = info && unread ? info.notes.filter((at) => at > unread.read).length : 0;
  const turn = turnOf(it, info, fresh);
  const check = info && CHECKS[info.checks];
  const review = info && !["Approved", "Changes requested", "Waiting on author"].includes(turn?.label) ? info.review : null;
  const chips = [
    ...(turn ? [div().flex_none().text_color(turn.color ? pick(turn.color) : t.dim).when(turn.act, (el) => el.font_semibold()).child(turn.label)] : []),
    ...(review === "APPROVED" ? [div().flex_none().text_color(pick(GREEN)).child("Approved")] : []),
    ...(review === "CHANGES_REQUESTED" ? [div().flex_none().text_color(pick(RED)).child("Changes requested")] : []),
    ...(check && turn?.label !== "Checks failed" ? [check[0] ? svg(`mods/workspace-chrome/${check[0]}.svg`).size(11).flex_none().text_color(pick(check[1])) : div().size(6).flex_none().rounded(3).bg(pick(check[1]))] : []),
    ...(info?.comments || fresh ? [h_flex().flex_none().gap(3).items_center().text_color(fresh ? pick(BLUE) : t.dim).when(fresh > 0, (el) => el.font_semibold())
      .child(svg("mods/jj-spaces/message-square.svg").size(11))
      .child(fresh ? `${info.comments} · ${fresh} new` : String(info.comments))] : []),
  ];
  const tip = [tipOf(it, s), turn?.label, check?.[2], info && `${info.comments} comment${info.comments === 1 ? "" : "s"}${fresh ? `, ${fresh} new` : ""}`].filter(Boolean).join(" · ");
  return { chips, tip, act: Boolean(turn?.act) };
}

// live: url -> the agents showing it; past: url -> how many ended Claude sessions had it.
export function connections() {
  const direct = shared("github")?.shown?.direct ?? {};
  const live = new Map();
  for (const a of agents()) for (const u of direct[a.address] ?? []) (live.get(u) ?? live.set(u, []).get(u)).push(a);
  const running = new Set();
  for (const x of terminals()) {
    const sid = sessionIn(x)?.sid;
    if (sid) running.add(x.address.includes("/") ? `${x.address.split("/")[0]}/${sid}` : sid);
  }
  const past = new Map();
  for (const [id, e] of Object.entries(shared("tasks.sessions") ?? {})) if (!running.has(id)) for (const u of e.links ?? []) past.set(u, (past.get(u) ?? 0) + 1);
  return { live, past };
}

export const lead = (list) => list.reduce((m, a) => (!m || (RANK[a.status] ?? 0) > (RANK[m.status] ?? 0) ? a : m), null);

// The most urgent live agent's mark and how many there are, then a clock with how many ended sessions.
export function connectedMark(t, live, past) {
  const top = lead(live);
  if (!top && !past) return div();
  return h_flex().flex_none().gap(6).items_center().text_size(11).text_color(t.dim)
    .when(Boolean(top), (el) => el.child(h_flex().gap(4).items_center().child(statusMark(t, top ?? {}, true)).when(live.length > 1, (el) => el.child(String(live.length)))))
    .when(past > 0, (el) => el.child(h_flex().gap(3).items_center().child(svg("mods/workspace-chrome/clock.svg").size(11)).child(String(past))));
}
