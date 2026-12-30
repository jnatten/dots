// Claude Code sessions: the session search (the overlay, mod.open; spaces in Waiting and
// their sessions in a section of their own; running ones on every machine by what they need
// and by their description, as the agents list has them; ended ones on every machine in
// History, ⌘↵ bringing one from another machine here) and the tasks list
// ({ tasks: true }, or one task's sessions with { url }, tasks.js), and moving a session to
// another machine ({ move: terminalAddress }, move.js), and starting a review in a space of its
// own ({ review: true, folder, machine }, review.js). The search also finds a session by its
// branches, PRs and issues (scan.mjs', and its links in shared("tasks.sessions")), and ⌃space
// previews one ({ peek }, peek.js). Commands running in a terminal (jj-spaces'
// shared("commands.running")) have a section after Working, and those that finished in a pane
// you haven't focused since (shared("commands.done")) one after Done; the other terminals (no
// agent in them) go above Spaces, those with a program open (one not counted as a command, such
// as nvim) apart from those at their prompt. ↵ focuses the pane. The tracked PRs (jj-spaces'
// shared("prs.tracked")) have a section after Waiting: ↵ lists what one is connected to (tasks.js),
// ⌃↵ opens it on GitHub (the input's submit doesn't say ctrl: on_modifiers_changed keeps it).
// Each result says where it is, then a monitor or server icon in its folder's color, as the
// sidebar draws its spaces (folderTint). A running or ended session is also found by what was
// said in it: search.mjs, run on every machine, indexes its transcripts when the search opens and
// answers each query (ask), its best message shown under the session's title (quote) and ranked
// below the title and fields' matches by its kind (opening, prompts, replies, tool calls,
// output). ⌃O shows or hides a pane beside the list with the selected result in context
// and what it's linked to (linkChips); jj-sessions' `preview` pref (the spacing dialog's Sidebar tab) says whether it
// starts open. ⌃G puts every result in one list ranked against each other, an agent weighed up a
// little (WEIGHT), and back in groups; its `results` pref says which it starts with. The overlay
// has no frame of Herdr's: it draws its own card, wider with the pane. It opens with what the last
// opening had (memory: the running sessions, each machine's history and gone folders, the pane's
// contexts), the running ones from their terminals' labels where that knew nothing, and replaces
// each as its fresh answer comes, so the list doesn't jump about while it loads.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, ScrollHandle, TextView } from "gpui-base";
import { agents, terminals, spaces, panes, machines, theme, settings, shared, setShared, props, run, exec, hc, home, readTextFile, closeOverlay, openOverlay } from "herdr";
import { base, ago, worktree, label, place, missing, resume, bring, facts, linksFor, script, sessionIn } from "./sessions.js";
import { FALLBACK, GH, guess, openUrl, refOf, taskInit, taskRender } from "./tasks.js";
import { moveInit, moveRender } from "./move.js";
import { reviewInit, reviewRender } from "./review.js";
import { peekInit, peekRender } from "./peek.js";
import { HEAD, ROW, footer, rowFrame, searchBar, sectionHead } from "./ui.js";

const LIST = 440;
const ROW_TWO = 46;
// The card alone, and with the preview pane (mod.json's overlay is as wide as that), its list's
// width then, and how high its list and pane are.
const NARROW = 640;
const WIDE = 1180;
const LIST_W = 540;
const BODY = 520;
// How many links the pane names.
const CHIPS = 8;
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
// search.mjs' kinds of message, in its rank order: how a transcript-only match ranks among the
// others' (score), and how the quote and the pane name who wrote it.
const TIER = [3, 1.8, 1.6, 1.4, 1.2, 1.1];
const WHO = { title: "Title", you: "You", claude: "Claude", tool: "Tool call", output: "Output" };
// In one list, what a result's kind adds to its score: an agent wins a match as good as another
// result's, but not a better one (a space's whole name beats an agent's title starting with it).
const WEIGHT = { open: 0.5 };
// A section that holds results of several kinds, each its own (s.kind).
const kindOf = (kind, s) => (kind === "waiting" || kind === "all" ? s.kind : kind);
const ICON = (name) => `mods/workspace-chrome/${name}.svg`;
// Running sessions by what they need, as the agents list's priority sections.
const URGENCY = [["blocked", "Needs you"], ["done", "Done"], ["working", "Working"], ["idle", "Idle"]];
// Space avatar colors, as the jj-spaces sidebar draws them.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

const claude = (a) => a.app === "claude-code" || a.program?.key === "claude";

// A result's folder's color: its space's folder (the sidebar's shared("spaces.folder")); else, for
// an ended session or a PR, the folder whose paths on that machine hold its folder or its repo's
// checkout (shared("space-folders"), shared("board.places")). Null when it's in none or it has no color.
function folderTint(kind, s, t) {
  const folders = shared("space-folders")?.folders ?? [];
  const colorOf = (id) => {
    const f = id && folders.find((x) => x.id === id);
    return f?.color ? (MARK[f.color] ?? t[f.color]) : null;
  };
  const byPath = (machine, path) => {
    let best = null;
    let len = -1;
    for (const f of folders) for (const dir of f.paths?.[machine ?? ""]?.paths ?? []) if ((path === dir || path?.startsWith(`${dir}/`)) && dir.length > len) [best, len] = [f.id, dir.length];
    return best;
  };
  if (kind === "pr") {
    const place = (shared("board.places") ?? {})[s.it.repo?.toLowerCase()]?.[0];
    return place ? colorOf(byPath(place.machine, place.path)) : null;
  }
  const space = kind === "space" ? s.id : s.space;
  if (space) return colorOf((shared("spaces.folder") ?? {})[space]);
  return colorOf(byPath(s.machine, s.cwd));
}
const prOf = (url) => {
  const m = url.match(/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/);
  return { kind: "pr", url, repo: m?.[1] ?? "", number: Number(m?.[2]) || null, title: "", state: "unknown" };
};
const itemProps = (it) => ({ kind: it.kind, repo: it.repo, list: it.list, number: it.number, title: it.title, state: it.state });
const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);

// How long since an agent's status changed, as the sidebar says it (jj-agents' since and duration).
function changed(address) {
  const at = shared("agents.changed")?.[address]?.at;
  if (!at) return "";
  const m = Math.floor((Date.now() - at) / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

async function sessionOf(pid, on) {
  const text = on
    ? (await exec("sh", ["-c", 'cat "$HOME/.claude/sessions/$1.json" 2>/dev/null', "sh", String(pid)], { on }).catch(() => null))?.stdout
    : await readTextFile(`${home()}/.claude/sessions/${pid}.json`).catch(() => null);
  const s = JSON.parse(text || "null");
  return s?.sessionId ? s : null;
}

// A running session as the agents list (jj-agents) leads its row: the words given in its
// Description dialog (ctrl-a d, desc), else the agent's own title (own: Claude's /rename or
// AI title), else what the terminal or the session calls itself (raw); with the agent's latest
// update (update), as the sidebar's second line.
function described(s) {
  const a = agents().find((a) => a.address === s.address);
  const text = a?.title ?? "";
  const live = text.replace(/^[^\p{L}\p{N}]+/u, "").trim();
  const path = /^[~/]/.test(text.replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const own = live && live !== a?.program?.name && !path && !live.includes("@") && live.toLowerCase() !== a?.program?.key ? live : null;
  const term = terminals().find((t) => t.address === s.address);
  const desc = term?.labels?.["jj.description"]?.trim() || null;
  const update = (term?.report?.msg ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim() || null;
  return { ...s, desc, own, update, title: desc || own || s.raw, status: a?.status ?? s.status };
}

// What the last search had, for the next to show at once while it asks again: the running
// sessions by terminal address, each machine's history ("" this one) and folders found gone
// ("<machine>\0<folder>"), and the pane's contexts by key, the last CONTEXTS of them.
const memory = { open: null, history: {}, gone: {}, contexts: new Map() };
const CONTEXTS = 200;

// The Claude sessions running on every machine as far as is known without asking: the last
// search's entry for an agent still running the same session, else what jj-spaces found its
// terminal to run (sessionIn), else a stand-in holding its place
// with its pane's folder and an id of "?<address>" until live() knows it; undefined with no agents
// and nothing known yet.
function known() {
  const ps = panes();
  const found = agents().filter(claude).map((a) => {
    const was = memory.open?.get(a.address);
    const s = sessionIn(terminals().find((t) => t.address === a.address));
    const id = s?.sid ?? was?.id ?? `?${a.address}`;
    const cwd = s?.cwd || (ps.find((p) => p.pane === a.pane)?.cwd ?? "");
    const base = was?.id === id ? was : { id, cwd, raw: a.title || "Claude", at: Math.floor((a.since ?? 0) / 1000) };
    return described({ ...base, address: a.address, pane: a.pane, tab: a.tab, space: a.space, machine: machineOf(a.address), status: a.status });
  });
  return found.length || memory.open ? found : undefined;
}

// The Claude sessions running on every machine: ~/.claude/sessions/<pid>.json there describes
// the terminal's foreground process, or its child when a shell launched it; else, or when that shows
// a session in the background, sessionIn does, or the terminal's claude.session and claude.cwd labels
// (the herdr-status mod's).
async function live() {
  const found = await Promise.all(
    agents()
      .filter(claude)
      .map(async (a) => {
        const on = machineOf(a.address);
        const t = terminals().find((t) => t.address === a.address);
        const labels = t?.labels ?? {};
        try {
          const pid = JSON.parse((await hc(["get", a.address, "--json"])).stdout).foreground?.pid;
          let s = pid ? await sessionOf(pid, on) : null;
          for (const kid of s || !pid ? [] : (await exec("pgrep", ["-P", String(pid)], { on })).stdout.split(/\s+/).filter(Boolean)) s ??= await sessionOf(kid, on);
          const shown = !s || s.parkedJobId ? sessionIn(t) : null;
          const id = shown?.sid ?? s?.sessionId ?? labels["claude.session"];
          return id ? described({ address: a.address, pane: a.pane, tab: a.tab, space: a.space, machine: on, id, cwd: shown?.cwd ?? s?.cwd ?? labels["claude.cwd"] ?? "", raw: a.title || s?.name || "Claude", status: a.status, at: Math.floor((s?.updatedAt ?? s?.startedAt ?? 0) / 1000) }) : null;
        } catch {
          return null;
        }
      }),
  );
  return found.filter(Boolean);
}

// The ended sessions on machine `on` (null: this computer), scan.mjs run there.
async function history(on) {
  const r = await script("scan.mjs", [], on);
  return r.code === 0 ? JSON.parse(r.stdout).map((s) => ({ ...s, machine: on })) : [];
}

// search.mjs run on machine `on` (null: this computer), its JSON answer.
async function searchOn(on, args) {
  const r = await script("search.mjs", args, on);
  const data = JSON.parse(r.stdout || "null");
  if (!data || data.error) throw new Error(data?.error || r.stderr.trim().split("\n").pop() || "search.mjs failed");
  return data;
}

// Behind a searched word: the theme's yellow, faint.
const markColor = (t) => (/^#[0-9a-f]{6}$/i.test(t.ansi3 ?? "") ? `${t.ansi3}55` : t.selection);

// text as runs, { text, on } where it's in one of marks' [start, end) ranges.
function runs(text, marks) {
  const out = [];
  let at = 0;
  for (const [a, b] of marks) {
    if (a > at) out.push({ text: text.slice(at, a), on: false });
    out.push({ text: text.slice(a, b), on: true });
    at = b;
  }
  if (at < text.length) out.push({ text: text.slice(at), on: false });
  return out;
}

// A row's second line for a session found by what was said in it: who said it, then the words.
function quoteLine(t, q) {
  return h_flex().w_full().min_w(0).gap(6).items_center().overflow_hidden().whitespace_nowrap().text_size(11.5)
    .child(div().flex_none().text_color(t.muted).child(WHO[q.who] ?? ""))
    .child(h_flex().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().text_color(t.dim)
      .children(runs(q.snip, q.marks).map((r) => div().flex_none().whitespace_nowrap().when(r.on, (el) => el.rounded(3).bg(markColor(t)).text_color(t.foreground)).child(r.text))));
}

export default class Sessions extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.mode = p.peek ? "peek" : p.tasks ? "tasks" : p.move ? "move" : p.review ? "review" : "search";
    this.error = "";
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (this.mode === "peek") return peekInit(this, cx);
    if (this.mode === "tasks") return taskInit(this, cx);
    if (this.mode === "move") return moveInit(this, cx);
    if (this.mode === "review") return reviewInit(this, cx);
    this.initSearch(cx);
  }

  hide() {
    closeOverlay(props().overlay);
  }

  close() {
    // The search it was opened over takes the keyboard back.
    if (this.mode === "peek") setShared("preview.closed", Date.now());
    if (this.mode === "tasks" && !props()?.url && shared("tasks.open") === props()?.overlay) setShared("tasks.open", null);
    // The board it was opened over takes the keyboard back.
    if (this.mode === "tasks" && props()?.parent) setShared("board.focus", Date.now());
  }

  // Resumes a session where it ran, or (bringIt) one from another machine here, its folder
  // made again or (here) its repo used when it's gone.
  start(s, here, cx, done, bringIt = false) {
    if (this.busy) return;
    this.busy = s.id;
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      this.error = await (bringIt && s.machine ? bring(s, here) : resume(s, here)).catch((e) => String(e?.message ?? e));
      this.busy = null;
      if (!this.error) done?.();
      cx.notify();
    });
  }

  // What resuming s does when its folder is gone: ↵ makes its workspace again, ⇧ uses the repo.
  goneHint(s, enter, shift) {
    const w = worktree(s.cwd);
    return w ? `${enter} recreate workspace · ${shift} resume in ${base(w.repo)}` : `${enter} resume in a parent folder`;
  }

  goneOf(s) {
    return this.gone[`${s.machine ?? ""}\0${s.cwd}`];
  }

  initSearch(cx) {
    this.text = "";
    this.at = 0;
    this.open = known();
    this.gone = memory.gone;
    this.childOf = [];
    this.scroll = ScrollHandle.new();
    this.paneScroll = ScrollHandle.new();
    this.previewOn = (shared("jj-sessions")?.preview ?? "open") === "open";
    this.flat = (shared("jj-sessions")?.results ?? "groups") === "ranked";
    // search.mjs' latest answer per machine ("" this one), { text, hits: Map(id → hit) }; what
    // was last asked; the indexes still being brought up to date; the pane's context per hit.
    this.hitsBy = {};
    this.asked = "";
    this.indexing = 0;
    this.searchErrors = {};
    // The pane's contexts read since this search opened (memory.contexts has older ones too).
    this.freshCtx = new Set();
    this.input = InputState.new({ placeholder: "Search sessions…" });
    this.input.on("change", (_e, cx) => {
      this.text = this.input.value();
      this.at = 0;
      this.error = "";
      if (!this.text.trim()) {
        this.hitsBy = {};
        this.asked = "";
      }
      cx.notify();
    });
    this.input.on("submit", (e, cx) => {
      const it = this.items()[this.at];
      if (this.ctrl && it?.kind === "pr") return this.openPr(it.s, cx);
      this.go(it, cx, Boolean(e?.shift), Boolean(e?.secondary));
    });
    this.input.focus();
    this.previewed = shared("preview.closed");
    cx.timer.every(150, () => {
      if (shared("preview.closed") === this.previewed) return;
      this.previewed = shared("preview.closed");
      this.input.focus();
    });
    // An agent live() couldn't ask keeps what was known of it.
    cx.spawn(async (cx) => {
      const fresh = await live();
      const got = new Set(fresh.map((s) => s.address));
      this.open = [...fresh, ...(known() ?? []).filter((s) => !got.has(s.address))];
      memory.open = new Map(this.open.map((s) => [s.address, s]));
      cx.notify();
    });
    const where = [null, ...machines().filter((m) => m.name && m.layout !== "unavailable").map((m) => m.name)];
    this.historyBy = Object.fromEntries(where.map((on) => [on ?? "", memory.history[on ?? ""]]).filter(([, list]) => list));
    this.scanning = where.length;
    for (const on of where) {
      cx.spawn(async (cx) => {
        const found = await history(on).catch(() => null);
        if (found) this.historyBy[on ?? ""] = memory.history[on ?? ""] = found;
        this.scanning--;
        cx.notify();
        if (!found) return;
        const gone = await missing([...new Set(found.map((s) => s.cwd).filter(Boolean))], on).catch(() => null);
        if (!gone) return;
        const prefix = `${on ?? ""}\0`;
        for (const key of Object.keys(this.gone)) if (key.startsWith(prefix)) delete this.gone[key];
        for (const c of gone) this.gone[`${prefix}${c}`] = true;
        cx.notify();
      });
    }
    // Each machine's index takes in what was written since it last did, then the query is asked
    // again there.
    this.where = where;
    this.indexing = where.length;
    for (const on of where) {
      cx.spawn(async (cx) => {
        await searchOn(on, ["index"]).catch((e) => (this.searchErrors[on ?? ""] = `${on ?? "This Mac"}: ${e.message}`));
        this.indexing--;
        const text = this.text.trim();
        if (text) this.ask(text, cx, [on]);
        cx.notify();
      });
    }
    // A query is asked once the text has stayed the same for a tick; the pane's context once
    // its result has been picked for one.
    cx.spawn(async (cx) => {
      let seen = "";
      for (;;) {
        await cx.sleep(90);
        const text = this.text.trim();
        if (text !== seen) seen = text;
        else if (text && text !== this.asked) this.ask(text, cx, this.where);
        const want = this.ctxWant;
        if (want && !this.freshCtx.has(want.key) && this.ctxBusy !== want.key) this.loadContext(want, cx);
      }
    });
  }

  ask(text, cx, where) {
    this.asked = text;
    for (const on of where) {
      cx.spawn(async (cx) => {
        try {
          const data = await searchOn(on, ["query", text]);
          if (this.asked !== text) return;
          this.hitsBy[on ?? ""] = { text, hits: new Map(data.hits.map((h) => [h.id, { ...h, machine: on }])) };
          delete this.searchErrors[on ?? ""];
        } catch (e) {
          this.searchErrors[on ?? ""] = `${on ?? "This Mac"}: ${e.message}`;
        }
        cx.notify();
      });
    }
  }

  // Session id's best message for the query, of every machine's: its answer for this query, or
  // for one the query grew from or shrank to while the new answer is on its way.
  found(id) {
    const now = this.text.trim();
    let best = null;
    for (const a of Object.values(this.hitsBy)) {
      if (!now.startsWith(a.text) && !a.text.startsWith(now)) continue;
      const h = a.hits.get(id);
      if (h && (!best || h.kind < best.kind || (h.kind === best.kind && h.r < best.r))) best = h;
    }
    return best;
  }

  // Reads the pane's context for want; one shown from an earlier opening is kept on a failure, and
  // isn't scrolled again.
  loadContext(want, cx) {
    this.ctxBusy = want.key;
    const stale = memory.contexts.get(want.key);
    cx.spawn(async (cx) => {
      let ctx;
      try {
        ctx = await searchOn(want.on, ["context", want.id, String(want.seq), want.text]);
      } catch (e) {
        ctx = stale ?? { rows: [], error: e.message };
      }
      memory.contexts.delete(want.key);
      memory.contexts.set(want.key, ctx);
      for (const key of memory.contexts.keys()) {
        if (memory.contexts.size <= CONTEXTS) break;
        memory.contexts.delete(key);
      }
      this.freshCtx.add(want.key);
      if (this.ctxBusy === want.key) this.ctxBusy = null;
      if (this.ctxWant?.key === want.key && !stale) this.paneScroll.scroll_to_item(Math.max(0, ctx.rows.findIndex((r) => r.seq === want.seq)));
      cx.notify();
    });
  }

  sections() {
    const f = this.text.trim().toLowerCase();
    const words = f.split(/\s+/).filter(Boolean);
    const items = shared("github")?.items ?? {};
    const tasks = shared("tasks.sessions") ?? {};
    // Every word is in one of its fields, or (a session) a message in its transcript has them
    // all (`found`, search.mjs'). A session also gets `hit`, the branch, PR or issue that has a
    // word its title and folder don't, shown beside its title, and `quote`, its found message,
    // shown under it when the title doesn't have every word.
    const look = (s, session = true) => {
      if (!words.length) return s;
      const plain = `${s.title} ${s.desc ?? ""} ${s.own ?? ""} ${s.update ?? ""} ${s.where ?? ""} ${label(s.cwd)} ${s.cwd} ${s.machine ?? ""} ${s.prompt ?? ""}`.toLowerCase();
      const more = session ? facts(s, items, tasks) : [];
      const all = `${plain} ${more.map((m) => m.search).join(" ")}`;
      const fields = words.every((w) => all.includes(w));
      const found = session ? this.found(s.id) : null;
      if (!fields && !found) return null;
      const hit = fields ? more.find((m) => words.some((w) => !plain.includes(w) && m.search.includes(w))) : null;
      const quote = found && found.kind > 0 && !words.every((w) => (s.title ?? "").toLowerCase().includes(w)) ? found : null;
      return { ...s, fields, ...(hit ? { hit } : {}), ...(found ? { found } : {}), ...(quote ? { quote } : {}) };
    };
    const pick = (list, session = true) => list.map((s) => look(s, session)).filter(Boolean);
    // The title's exact, word-start or inner match, then the folder's or a branch's, PR's or
    // issue's, then any other field's, then a session's transcript by its message's kind; ties
    // by that message's bm25, then most recently updated first.
    const score = (s) => {
      if (!f) return 0;
      const title = (s.title ?? "").toLowerCase();
      const i = title.indexOf(f);
      if (title === f) return 5;
      if (i === 0 || (i > 0 && !/[\p{L}\p{N}]/u.test(title[i - 1]))) return 4;
      if (i > 0 || words.every((w) => title.includes(w))) return 3;
      if (label(s.cwd).toLowerCase().includes(f) || s.hit) return 2;
      if (s.fields !== false) return 1.9;
      return TIER[s.found?.kind] ?? 1;
    };
    const rank = (list) => list.map((s) => [score(s), s]).sort(([a, x], [b, y]) => b - a || (x.found?.r ?? 0) - (y.found?.r ?? 0) || (y.at ?? 0) - (x.at ?? 0)).map(([, s]) => s);
    const ps = panes();
    const colors = shared("space.colors") ?? {};
    const all = spaces().map((w) => ({
      id: w.id,
      title: shared("names")?.spaces?.[w.id] ?? w.name,
      cwd: place(w, ps) ?? "",
      machine: w.machine,
      color: colors[w.id] ?? "ansi6",
      meta: ["blocked", "done", "working"].includes(w.status) ? w.status : `${w.tabs.length} tab${w.tabs.length === 1 ? "" : "s"}`,
    }));
    // A session on more than one machine (moved) is the one there most recently updated.
    const newest = new Map();
    for (const s of Object.values(this.historyBy).flat()) if (!(newest.get(s.id)?.at >= s.at)) newest.set(s.id, s);
    const skip = new Set((this.open ?? []).map((s) => s.id));
    const past = rank(pick([...newest.values()].filter((s) => !skip.has(s.id))));
    // Spaces in Waiting (jj-spaces' shared("spaces.waiting")) and their open sessions
    // have a section of their own: each space, then its sessions. A running session's
    // branches, PRs and issues are what the scan found in its transcript so far.
    const parked = new Set(shared("spaces.waiting") ?? []);
    const open = (this.open ?? []).map((s) => {
      const seen = newest.get(s.id);
      return described(seen ? { ...s, branches: seen.branches, prs: seen.prs, refs: seen.refs } : s);
    });
    const waiting = all.filter((w) => parked.has(w.id)).flatMap((w) => {
      const mine = rank(pick(open.filter((s) => s.space === w.id))).map((s) => ({ ...s, kind: "open" }));
      const me = look(w, false);
      // Listed only for its sessions' sake (header), it isn't a result of its own in one list.
      return me || mine.length ? [{ ...(me ?? w), kind: "space", header: !me }, ...mine] : [];
    });
    const sp = spaces();
    const commands = (key) => (shared(key) ?? []).map((c) => ({
      id: c.pane,
      pane: c.pane,
      title: c.title,
      where: sp.find((w) => w.tabs.some((tab) => tab.id === c.tab))?.name ?? "",
      space: sp.find((w) => w.tabs.some((tab) => tab.id === c.tab))?.id ?? null,
      cwd: ps.find((p) => p.pane === c.pane)?.cwd ?? "",
      machine: machineOf(c.terminal),
      exit: c.exit ?? null,
      at: Math.floor((c.at ?? c.since) / 1000),
    }));
    const opened = this.open === undefined
      ? [{ name: "Open", kind: "open", list: [], loading: true }]
      : URGENCY.map(([status, name]) => ({
          name,
          kind: "open",
          list: rank(pick(open.filter((s) => !parked.has(s.space) && (URGENCY.some(([u]) => u === s.status) ? s.status : "idle") === status))),
          loading: false,
        }));
    const listed = new Set([...(shared("commands.running") ?? []), ...(shared("commands.done") ?? [])].map((c) => c.pane));
    const tracked = rank((shared("prs.tracked") ?? []).map((x) => {
      const it = items[x.url] ?? prOf(x.url);
      const ref = `${it.repo.split("/").pop()}#${it.number ?? "?"}`;
      return { id: x.url, url: x.url, it, ref, title: it.title || ref, cwd: "", at: Math.floor(x.at / 1000), search: `${ref} ${it.repo} ${it.title} ${x.url} ${GH[it.state]?.label ?? ""}`.toLowerCase() };
    }).filter((s) => words.every((w) => s.search.includes(w))));
    const spaceOf = new Map(sp.flatMap((w) => w.tabs.map((tab) => [tab.id, w])));
    const idle = ps
      .filter((p) => p.terminal && !p.status && !p.program?.agent && !listed.has(p.pane) && spaceOf.has(p.tab))
      .map((p) => ({ id: p.pane, pane: p.pane, title: p.name ?? p.title ?? p.program?.name ?? "Terminal", where: spaceOf.get(p.tab).name, space: spaceOf.get(p.tab).id, cwd: p.cwd ?? "", machine: machineOf(p.terminal), program: p.program, at: 0 }));
    const finished = { name: "Finished commands", kind: "command", list: rank(pick(commands("commands.done"), false)), loading: false };
    const busy = { name: "Running commands", kind: "running", list: rank(pick(commands("commands.running"), false)), loading: false };
    if (this.open === undefined) opened.splice(1, 0, finished, busy);
    else {
      opened.splice(2, 0, finished);
      opened.splice(4, 0, busy);
    }
    // History says it's loading only while no machine's list is known yet, not even an old one.
    const firstScan = this.scanning > 0 && !Object.keys(this.historyBy).length;
    const grouped = [
      ...opened,
      { name: "Open programs", kind: "terminal", list: rank(pick(idle.filter((s) => s.program && !s.program.shell), false)), loading: false },
      { name: "Idle terminals", kind: "terminal", list: rank(pick(idle.filter((s) => !s.program || s.program.shell), false)), loading: false },
      { name: "Spaces", kind: "space", list: rank(pick(all.filter((w) => !parked.has(w.id)), false)), loading: false },
      { name: "Waiting", kind: "waiting", list: waiting, loading: false },
      { name: "Tracked PRs", kind: "pr", list: tracked, loading: false },
      { name: "History", kind: "history", list: past.slice(0, 100), total: past.length, loading: firstScan || (words.length > 0 && this.indexing > 0), note: firstScan ? "loading…" : "indexing…" },
    ];
    if (!this.flat) return grouped;
    // One list: each result keeps its kind, ranked by its match plus its kind's weight, ties by
    // its found message's bm25, then where the groups have it; with no query, in the groups' order.
    let pos = 0;
    const list = grouped.flatMap((g) => g.list.map((s) => ({ ...s, kind: kindOf(g.kind, s), pos: pos++ }))).filter((s) => !(words.length && s.header));
    const ranked = !words.length ? list : list.map((s) => [score(s) + (WEIGHT[s.kind] ?? 0), s]).sort(([a, x], [b, y]) => b - a || (x.found?.r ?? 0) - (y.found?.r ?? 0) || x.pos - y.pos).map(([, s]) => s);
    const loading = grouped.find((g) => g.loading);
    return [{ name: words.length ? "Ranked" : "All", kind: "all", list: ranked, loading: Boolean(loading), note: loading?.note }];
  }

  items() {
    return this.sections().flatMap(({ kind, list }) => list.map((s) => ({ kind: kindOf(kind, s), s })));
  }

  go(it, cx, here = false, bringIt = false) {
    if (!it) return;
    if (it.kind === "pr") {
      const pr = it.s.it;
      this.hide();
      const start = { repos: pr.repo ? [pr.repo] : [], others: false, branch: pr.fork ? null : pr.branch ?? null, name: pr.branch?.replaceAll("/", "-") || `pr-${pr.number}` };
      return openOverlay({ mod: "jj-sessions", kind: "dialog", width: 680, height: 440, props: { tasks: true, url: it.s.url, start, item: itemProps(pr) } });
    }
    if (["open", "space", "command", "running", "terminal"].includes(it.kind)) {
      this.hide();
      return it.kind === "space" ? run("space.select", { id: it.s.id }) : run("pane.focus", { pane: it.s.pane });
    }
    this.start(it.s, here, cx, () => this.hide(), bringIt);
  }

  // ⌃↵ on a PR: GitHub, its news read (jj-spaces keeps that); once, whichever of the key and the
  // input's submit gets it.
  openPr(s, cx) {
    if (Date.now() - (this.prOpened ?? 0) < 500) return;
    this.prOpened = Date.now();
    const it = s.it;
    const key = it.repo && it.number ? `${it.repo}#${it.number}`.toLowerCase() : null;
    const news = key && shared("github")?.unread?.[key];
    if (news) setShared("github.read.ask", [...(shared("github.read.ask") ?? []), { key, at: news.at }]);
    this.hide();
    cx.spawn(async () => { await exec("open", [s.url]).catch(() => null); });
  }

  // ⌃space: Quick Look at a running or ended session, over this search.
  peek(it) {
    if (it?.kind === "pr") return openOverlay({ mod: "jj-spaces", kind: "dialog", width: 0.72, height: 0.88, props: { preview: it.s.url, item: itemProps(it.s.it) } });
    if (it?.kind !== "open" && it?.kind !== "history") return;
    const { id, machine, cwd, title, own, at, pane, status, branches, prs, refs, found } = it.s;
    // The found message's words, so it opens on that message.
    const snip = found && found.kind > 0 ? found.snip.replace(/^…/, "").slice(0, 80) : null;
    const peek = { kind: it.kind, id, machine, cwd, title, own, at, pane, status, branches, prs, refs, snip, gone: Boolean(this.goneOf(it.s)) };
    openOverlay({ mod: "jj-sessions", kind: "dialog", width: 0.72, height: 0.88, props: { peek, query: this.text.trim(), parent: props()?.overlay } });
  }

  render() {
    const t = theme();
    if (this.mode === "peek") return peekRender(this, t);
    if (this.mode === "tasks") return taskRender(this, t);
    if (this.mode === "move") return moveRender(this, t);
    if (this.mode === "review") return reviewRender(this, t);
    return this.renderSearch(t);
  }

  renderSearch(t) {
    const sections = this.sections();
    const items = this.items();
    this.at = Math.min(this.at, Math.max(0, items.length - 1));
    const selected = items[this.at];
    const row = (kind, s, i) => {
      const on = i === this.at;
      const tone = kind === "command" ? (s.exit === null ? t.done : s.exit === 0 ? t.ansi2 : t.blocked) : null;
      const icon =
        kind === "open"
          ? div().size(7).rounded(4).bg(t[s.status] ?? t.idle)
          : kind === "command"
            ? h_flex().size(14).rounded(4).bg(tone + "2e").items_center().justify_center().child(svg(ICON("terminal")).size(8).text_color(tone))
          : kind === "terminal"
            ? s.program?.icon ? (s.program.tint ? svg(s.program.icon).size(12).text_color(t.muted) : image(s.program.icon).size(12)) : svg(ICON("terminal")).size(12).text_color(t.dim)
          : kind === "running"
            ? h_flex().relative().size(14).items_center().justify_center().child(svg(ICON("terminal")).size(8).text_color(t.ansi6))
                .child(div().absolute().top(0).left(0).size(14).child(svg(ICON("spinner")).size(14).text_color(t.ansi6).spin(900)))
          : kind === "pr"
            ? svg(GH[s.it.state]?.icon ?? GH.open.icon).size(13).text_color(GH[s.it.state]?.color[settings()?.dark ? 1 : 0] ?? t.dim)
          : kind === "space"
            ? h_flex().size(14).rounded(4).bg(s.color.startsWith("#") ? s.color : (MARK[s.color] ?? t[s.color])).items_center().justify_center().text_size(8.5).font_bold().text_color("#ffffff").child([...s.title][0]?.toUpperCase() ?? "?")
            : svg(ICON("clock")).size(13).text_color(t.dim);
      const main = h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(div().min_w(0).truncate().text_color(t.foreground).child(s.title))
        .when(kind === "open" && Boolean(s.desc && s.own && s.own !== s.desc), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(s.own)))
        .when(["command", "running", "terminal"].includes(kind) && Boolean(s.where), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(s.where)))
        .when(Boolean(s.hit), (el) => el.child(h_flex().flex_1().min_w(0).gap(4).items_center().text_size(11.5).text_color(t.dim).child(svg(s.hit?.icon ?? "").flex_none().size(11).text_color(t.dim)).child(div().min_w(0).truncate().child(s.hit?.text ?? ""))));
      const update = kind === "open" ? s.update : null;
      const second = s.quote ? quoteLine(t, s.quote) : update ? div().truncate().text_size(11.5).text_color(t.dim).child(update) : null;
      const pr = kind === "pr" ? (shared("board.places") ?? {})[s.it.repo?.toLowerCase()]?.[0] : null;
      const last = kind === "open" ? s.status : kind === "pr" ? GH[s.it.state]?.label ?? "" : kind === "space" ? s.meta : kind === "terminal" ? s.program?.name ?? "" : kind === "command" && s.exit ? `exit ${s.exit}` : ago(s.at);
      const when = kind === "open" ? changed(s.address) : "";
      return rowFrame(t, `ss-${kind}-${s.id}`, on, second ? ROW_TWO : ROW)
        .on_click((e, cx) => this.go({ kind, s }, cx, e.modifiers.shift, e.modifiers.platform))
        .child(h_flex().w(14).flex_none().justify_center().child(icon))
        .child(second ? v_flex().flex_1().min_w(0).child(main.w_full()).child(second) : main)
        .child(h_flex().flex_none().max_w(this.previewOn ? 150 : 240).gap(5).items_center().text_size(11.5).text_color(t.dim)
          .child(div().min_w(0).truncate().child(kind === "pr" ? s.ref : this.busy === s.id ? "resuming…" : `${s.machine ? `${s.machine} · ` : ""}${label(s.cwd)}${this.goneOf(s) && kind !== "open" ? " · gone" : ""}`))
          .child(svg(`mods/workspace-chrome/${(kind === "pr" ? pr?.machine : s.machine) ? "server" : "monitor"}.svg`).size(11).flex_none().text_color(folderTint(kind, s, t) ?? t.dim)))
        .child(h_flex().flex_none().w(76).gap(6).justify_end().text_size(11).text_color(t.dim).child(last).when(Boolean(when), (el) => el.child(when)));
    };
    const children = [];
    this.childOf = [];
    let n = 0;
    for (const { name, kind, list, total, loading, note } of sections) {
      if (!list.length && !loading) continue;
      children.push(sectionHead(t, name, loading ? note ?? "loading…" : total > list.length ? `${list.length} of ${total}` : list.length));
      for (const s of list) {
        this.childOf[n] = children.length;
        children.push(row(kindOf(kind, s), s, n++));
      }
    }
    const empty = items.length === 0 && !sections.some((s) => s.loading);
    const wide = this.previewOn;
    const height = wide ? BODY : Math.min(LIST, empty ? 40 : sections.filter((s) => s.list.length || s.loading).length * HEAD + items.reduce((sum, it) => sum + (it.s.quote || (it.kind === "open" && it.s.update) ? ROW_TWO : ROW), 0)) + 8;
    const session = wide && (selected?.kind === "open" || selected?.kind === "history") ? selected.s : null;
    const fd = session?.found;
    this.ctxWant = session ? { key: [fd?.machine ?? session.machine ?? "", session.id, fd?.seq ?? -1, this.text.trim()].join("\0"), on: fd ? fd.machine : session.machine ?? null, id: session.id, seq: fd?.seq ?? -1, text: this.text.trim() } : null;
    // A newly picked result's pane starts at its found message (loadContext does that once read).
    if (this.ctxWant?.key !== this.paneKey) {
      this.paneKey = this.ctxWant?.key;
      const rows = memory.contexts.get(this.paneKey)?.rows ?? [];
      this.paneScroll.scroll_to_item(Math.max(0, rows.findIndex((r) => r.seq === this.ctxWant.seq)));
    }
    const past = selected?.s;
    const resuming = past && [this.goneOf(past) ? this.goneHint(past, "↵", "⇧↵") : `↵ resume${past.machine ? ` on ${past.machine}` : ""}`, past.machine && "⌘↵ bring here"].filter(Boolean).join(" · ");
    const hint = this.busy ? "" : [{ open: "↵ go to", space: "↵ go to", command: "↵ go to", running: "↵ go to", terminal: "↵ go to", history: resuming, pr: "↵ spaces, agents and sessions · ⌃↵ open on GitHub" }[selected?.kind], ["open", "history", "pr"].includes(selected?.kind) && "⌃space preview", "⌃O pane", `⌃G ${this.flat ? "groups" : "one list"}`].filter(Boolean).join(" · ");
    const list = v_flex()
      .id("ss-list")
      .h(height)
      .flex_none()
      .when(wide, (el) => el.w(LIST_W))
      .px(6)
      .py(4)
      .overflow_y_scrollbar()
      .track_scroll(this.scroll)
      .children(children)
      .when(empty, (el) => el.child(div().p(10).text_color(t.dim).child("No matching sessions.")));
    const card = v_flex()
      .id("ss-card")
      .when(wide, (el) => el.w_full().max_w(WIDE))
      .when(!wide, (el) => el.w(NARROW))
      .min_h(0)
      .rounded(12)
      .border_1()
      .border_color(t.border)
      .shadow_2xl()
      .overflow_hidden()
      .bg(t.popover)
      .text_size(13)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(searchBar(t, this.input, "Sessions"))
      .child(wide ? h_flex().h(height).flex_none().child(list).child(this.previewPane(t, selected, height)) : list)
      .child(footer(t, [hint, "esc close"].filter(Boolean).join(" · "), this.busy ? "resuming…" : Object.values(this.searchErrors)[0] ?? null, this.error));
    return h_flex()
      .id("sessions")
      .track_focus(this.handle)
      .on_modifiers_changed((e) => (this.ctrl = e.modifiers.control && !e.modifiers.platform && !e.modifiers.alt))
      .on_key_down((e, cx) => {
        const count = items.length;
        const ctrl = e.modifiers.control && !e.modifiers.platform && !e.modifiers.alt && !e.modifiers.shift;
        const down = e.key === "down" || (ctrl && (e.key === "j" || e.key === "n"));
        const up = e.key === "up" || (ctrl && (e.key === "k" || e.key === "p"));
        if (e.key === "escape") return this.hide();
        if (ctrl && e.key === "enter" && selected?.kind === "pr") {
          this.openPr(selected.s, cx);
          return cx.stop_propagation();
        }
        if (ctrl && e.key === "space") {
          this.peek(selected);
          return cx.stop_propagation();
        }
        if (ctrl && e.key === "o") {
          this.previewOn = !this.previewOn;
          this.scroll.scroll_to_item(this.childOf[this.at] ?? 0);
          cx.stop_propagation();
          return cx.notify();
        }
        if (ctrl && e.key === "g") {
          this.flat = !this.flat;
          this.at = 0;
          this.scroll.scroll_to_item(0);
          cx.stop_propagation();
          return cx.notify();
        }
        const page = ctrl && (e.key === "d" || e.key === "u") ? Math.max(1, Math.floor(height / 2 / ROW)) * (e.key === "d" ? 1 : -1) : 0;
        if (down && count) this.at = (this.at + 1) % count;
        else if (up && count) this.at = (this.at + count - 1) % count;
        else if (page && count) this.at = Math.max(0, Math.min(count - 1, this.at + page));
        else return;
        this.scroll.scroll_to_item(this.childOf[this.at] ?? 0);
        cx.stop_propagation();
        cx.notify();
      })
      .size_full()
      .min_h(0)
      .justify_center()
      .items_start()
      .on_mouse_down("left", () => this.hide())
      .child(card);
  }

  // What a session or space is linked to, a chip each, a click opening it.
  linkChips(t, urls) {
    if (!urls.length) return [];
    const items = shared("github")?.items ?? {};
    const dark = Boolean(settings()?.dark);
    return [h_flex().flex_wrap().gap_x(12).gap_y(4).pt(3).items_center().text_size(11.5).text_color(t.muted)
      .children(urls.slice(0, CHIPS).map((url) => {
        const it = items[url] ?? guess(url);
        const state = GH[it.state];
        return h_flex().id(`sp-link-${url}`).max_w(280).gap(5).items_center().cursor_pointer()
          .hover((st) => st.text_color(t.foreground))
          .tooltip([refOf(it), state?.label, it.list, it.title].filter(Boolean).join(" · "))
          .on_click((_e, cx) => { cx.stop_propagation(); cx.spawn(async () => { await openUrl(url); }); })
          .child(svg(state?.icon ?? FALLBACK[it.kind] ?? FALLBACK.pr).flex_none().size(12).text_color(state ? state.color[dark ? 1 : 0] : t.dim))
          .child(div().min_w(0).truncate().child([refOf(it), it.title].filter(Boolean).join(" ")));
      }))
      .when(urls.length > CHIPS, (el) => el.child(div().flex_none().text_color(t.dim).child(`+${urls.length - CHIPS}`)))];
  }

  // Beside the list: the selected session's found message between the prompt that led to it and
  // Claude's reply after it (search.mjs context), its words marked; with no message found, how
  // it opened and its latest prompt and reply. Another kind of result says what it is.
  previewPane(t, selected, height) {
    const pane = v_flex().flex_1().min_w(0).h(height).border_l_1().border_color(t.border);
    const s = selected?.s;
    const head = (title, line, urls = []) => v_flex().flex_none().px(14).py(10).gap(3).border_b_1().border_color(t.border)
      .child(div().truncate().text_size(14).font_semibold().text_color(t.foreground).child(title || ""))
      .child(div().truncate().text_size(11.5).text_color(t.dim).child(line.filter(Boolean).join(" · ")))
      .children(this.linkChips(t, urls));
    if (!s) return pane.child(div().p(14).text_color(t.dim).child("Nothing picked."));
    const where = `${s.machine ? `${s.machine} · ` : ""}${label(s.cwd ?? "")}`;
    if (selected.kind === "pr") return pane.child(head(s.title, [s.ref, GH[s.it.state]?.label, s.it.repo])).child(div().p(14).text_color(t.dim).child("↵ lists its spaces, agents and sessions; ⌃space previews it."));
    if (selected.kind !== "open" && selected.kind !== "history") return pane.child(head(s.title, [s.where, where, s.program?.name, s.meta], selected.kind === "space" ? shared("github")?.shown?.links?.[s.id] ?? [] : []));
    const want = this.ctxWant;
    const ctx = want && memory.contexts.get(want.key);
    const fd = s.found;
    const line = [where, selected.kind === "open" ? s.status : s.at ? `${ago(s.at)} ago` : null, fd && fd.n > 1 ? `${fd.n} messages match` : fd ? "1 message matches" : null];
    const mark = markColor(t);
    const block = (r, i) => {
      const code = r.who === "tool" || r.who === "output";
      // A tool call or its output in a code block: its marks move past the opening fence.
      const shift = code ? 4 : 0;
      const src = code ? `\`\`\`\n${r.text.replaceAll("```", "ʼʼʼ")}\n\`\`\`` : r.text;
      let text = TextView.markdown(`sp-${s.id}-${r.seq}`, src).raw_html(false).selectable(true).text_size(12.5).text_color(t.foreground);
      for (const [a, b] of r.marks) text = text.highlight_range(a + shift, b + shift, mark);
      return v_flex().id(`sp-b-${s.id}-${r.seq}`).flex_none().p(10).gap(5).rounded(8).border_1()
        .border_color(fd && r.seq === fd.seq ? t.accent : t.border)
        .bg(r.who === "you" ? t.raised : t.background)
        .child(h_flex().gap(6).text_size(11.5).text_color(t.dim)
          .child(div().font_semibold().text_color(t.foreground).child(WHO[r.who] ?? ""))
          .child(div().child(r.at ? `${ago(r.at)} ago` : "")))
        .child(text);
    };
    return pane
      .child(head(s.title, line, linksFor(s)))
      .child(!ctx
        ? h_flex().p(14).gap(6).text_color(t.dim).child(div().frames(SPIN, 90)).child("Reading it…")
        : ctx.error && !ctx.rows.length
          ? div().p(14).text_color(t.dim).child(ctx.error)
          : v_flex().id("sp-list").flex_1().min_h(0).p(10).gap(8).overflow_y_scrollbar().track_scroll(this.paneScroll).children(ctx.rows.map(block)));
  }
}
