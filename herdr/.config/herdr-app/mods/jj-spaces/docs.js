// Hand-made links and the Waiting mark, kept on the machine each space and agent lives
// on: herdr-core's `jj-links` document there, { spaces: { "<space id>": { links, hidden,
// waiting? } }, agents: { "<terminal address>": { links, hidden?, session?, pid? } } } with that
// machine's bare ids, so every screen sees and edits the same ones. An agent's entry says which
// Claude session its links are for (bindAgent). Asked through `hc connect`; doc.set
// only writes over the version it was given.
// Beside it, `jj-tasks` remembers which Claude sessions had which links, for the tasks
// list (ctrl-a T), after their terminals end: { sessions: { "<session id>": { links, off?,
// hand?, hidden?, cwd, title, space?, spaceName?, terminal?, at } } } on the machine the session ran on,
// `off` the links it was told to forget, which its transcript doesn't bring back, `hand` those
// linked to it by hand and `hidden` those hidden from it, which it gets back when it's resumed.

import { exec } from "herdr";

const NAME = "jj-links";
let seq = 0;
let edits = 0;

// Counts the dialog's edits (copies share this module), so a sync that read before one
// doesn't put back what it changed.
export const edited = () => edits;

// [machine or null, the id there] of a space id or terminal address as this screen
// names it ("macwg/sp…", "macwg/t7").
export const split = (id) => {
  const at = id.indexOf("/");
  return at === -1 ? [null, id] : [id.slice(0, at), id.slice(at + 1)];
};

async function call(method, params, on) {
  const req = { jsonrpc: "2.0", id: ++seq, method, params: on ? { ...params, on } : params };
  const r = await exec("sh", ["-c", 'printf "%s\\n" "$1" | hc connect', "sh", JSON.stringify(req)], { timeout: 20000 });
  let reply = null;
  for (const line of r.stdout.split("\n")) {
    try {
      const msg = JSON.parse(line);
      if (msg.id === req.id) reply = msg;
    } catch {}
  }
  if (!reply) throw new Error((r.stderr || "hc connect gave no answer").trim());
  if (reply.error) throw new Error(reply.error.message ?? JSON.stringify(reply.error));
  return reply.result;
}

// The first documents were only spaces' entries, at the top.
const shaped = (stored) => {
  const { spaces = {}, agents = {}, ...old } = stored ?? {};
  return { spaces: { ...old, ...spaces }, agents };
};

// The core keeps keys sorted: compared without their order.
export const canon = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

// A document on a machine as stored (null when there's none yet) and its version.
export async function docOf(name, on) {
  const r = await call("doc.get", { name }, on);
  return { value: r.value ?? null, version: r.version };
}

// Writes `update(doc)` (a fresh copy of `shape(stored)` to change) over the machine's
// document, reading it again when another screen wrote in between. The document as it now is.
export async function updateDoc(name, on, shape, update) {
  let failed;
  for (let i = 0; i < 3; i++) {
    const { value: stored, version } = await docOf(name, on);
    const value = shape(stored);
    const next = update(JSON.parse(JSON.stringify(value)));
    if (canon(next) === canon(stored ?? value)) return next;
    try {
      await call("doc.set", { name, value: next, version }, on);
      return next;
    } catch (e) {
      failed = e;
    }
  }
  throw failed;
}

export async function linksOf(on) {
  const { value, version } = await docOf(NAME, on);
  return { value: shaped(value), version, stored: value };
}

export const updateLinks = (on, update) => updateDoc(NAME, on, shaped, update);

// A space's { links, hidden, waiting } ({ space: id }) or an agent's { links, hidden }
// ({ agent: address }) through `change`; one with nothing left is left out, except an agent's that
// says its session: without it the session's links would look like they're still to be given back.
export async function editLinks(target, change) {
  const kind = target.agent ? "agents" : "spaces";
  const [on, bare] = split(target.agent ?? target.space);
  edits++;
  try {
    return await updateLinks(on, (doc) => {
      const was = doc[kind][bare];
      const entry = change({ links: was?.links ?? [], hidden: was?.hidden ?? [], waiting: Boolean(was?.waiting) });
      if (!entry.links.length && !entry.hidden?.length && !entry.waiting && !was?.session) delete doc[kind][bare];
      else if (kind === "agents") doc[kind][bare] = agentEntry(entry.links, entry.hidden, was);
      else doc[kind][bare] = { links: entry.links, hidden: entry.hidden ?? [], ...(entry.waiting && { waiting: true }) };
      return doc;
    });
  } finally {
    edits++;
  }
}

const agentEntry = (links, hidden, on) => ({ links, ...(hidden?.length && { hidden }), ...(on?.session && { session: on.session }), ...(on?.pid && { pid: on.pid }) });
const union = (...lists) => [...new Set(lists.flatMap((l) => l ?? []))];

// A terminal's entry for the Claude session { sid, pid } it runs now. One that's back (resumed,
// here or anywhere) gets what jj-tasks kept of it (`kept`, its sessions there) beside what was
// linked since; a /clear (another session, the same process) keeps the agent's links; another
// Claude started in the terminal leaves the last one's behind. A session from before `hand` was
// kept gets every link it had, unless it was running all along (`baseline`).
export function bindAgent(was, { sid, pid }, kept, baseline) {
  const on = { session: sid, pid: pid ?? null };
  if (was?.session === sid) return agentEntry(was.links ?? [], was.hidden, on);
  const mine = kept[sid];
  const last = kept[was?.session];
  const cleared = Boolean(was?.session) && !mine?.hand && (!pid || !was.pid || pid === was.pid);
  const since = (field, had) => (was?.[field] ?? []).filter((u) => cleared || !was.session || !(had ?? []).includes(u));
  const back = mine?.hand ?? (baseline || cleared ? [] : mine?.links);
  return agentEntry(union(back, since("links", last?.hand)), union(mine?.hidden, since("hidden", last?.hidden)), on);
}

// What the machine's jj-tasks has of each session, as stored.
export const keptSessions = async (on) => shapedTasks((await docOf("jj-tasks", on)).value).sessions;

export const setWaiting = (id, waiting) => editLinks({ space: id }, (e) => ({ ...e, waiting }));

const shapedTasks = (stored) => ({ sessions: stored?.sessions ?? {} });
// Sessions jj-tasks keeps on each machine, the newest.
const HISTORY = 1000;

function capped(doc) {
  const ids = Object.keys(doc.sessions);
  if (ids.length > HISTORY) for (const id of ids.sort((a, b) => doc.sessions[b].at - doc.sessions[a].at).slice(HISTORY)) delete doc.sessions[id];
  return doc;
}

export const updateHistory = (on, update) => updateDoc("jj-tasks", on, shapedTasks, (doc) => capped(update(doc)));

// url no longer had by these sessions, nor brought back by their transcripts.
export async function forgetHistory(on, sids, url) {
  edits++;
  try {
    return await updateHistory(on, (doc) => {
      for (const sid of sids) {
        const e = (doc.sessions[sid] ??= { links: [], at: Math.floor(Date.now() / 1000) });
        e.links = e.links.filter((u) => u !== url);
        if (e.hand) e.hand = e.hand.filter((u) => u !== url);
        e.off = [...new Set([...(e.off ?? []), url])];
      }
      return doc;
    });
  } finally {
    edits++;
  }
}

// Sessions found in a machine's transcripts (history.mjs) into its jj-tasks: their links,
// less those forgotten, beside what's kept.
export const backfillHistory = (on, found) =>
  updateHistory(on, (doc) => {
    for (const s of found) {
      const was = doc.sessions[s.id];
      const off = new Set(was?.off ?? []);
      const links = [...new Set([...(was?.links ?? []), ...s.links.filter((u) => !off.has(u))])];
      if (!links.length || links.length === (was?.links?.length ?? 0)) continue;
      doc.sessions[s.id] = { ...was, cwd: was?.cwd || s.cwd, title: was?.title || s.title, links, at: Math.max(was?.at ?? 0, s.at) };
    }
    return doc;
  });
