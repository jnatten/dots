// The jj workspace picker (cmd-j, ctrl-a j; the menus' "Open jj workspace" with { action: "open" }):
// every workspace of the sidebar folders' repos on the shown space's machine, and of the focused
// terminal's repo when no folder holds it, each with its open agents and terminals. ↵ goes to one
// (its pane, else a new space), ⌘↵ a tab, ⇧↵ a pane. The selected row's `jj lb` shows beside the
// list. ⌃X deletes one, ⌃⇧X every one shown with nothing open: jj-spaces' sidebar does that in the
// background (shared("workspaces.rm.ask"), workspaces.js) while the rows say "deleting".

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, ScrollHandle } from "gpui-base";
import { agents, closeOverlay, exec, focused, home, panes, props, run, settings, shared, spaces, theme } from "herdr";
import { HEAD, footer, lit, searchBar } from "./ui.js";
import { ansiLines } from "./ansi.js";
import { ago, askRemove, closeIn, inside, openIn, place, removeKey, repoOf, tilde, workspaces } from "./repo.js";

const ROW = 46;
const LIST_W = 440;
const BODY = 560;
const WIDE = 760;
const FRESH = 5000;
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const ICON = (name) => `mods/workspace-chrome/${name}.svg`;
const BOT = "mods/jj-agents/bot.svg";
// Folder colors, as the jj-spaces sidebar draws them.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const URGENCY = { blocked: 4, done: 3, working: 2, idle: 1 };

// The last lists per machine and path, and the previews per machine and workspace: a reopened
// picker shows them at once while it asks again.
const memory = { lists: {}, previews: {} };
let bound = false;

const keyOf = (v, w) => removeKey(v.on, w.path);

export function pickInit(v, cx) {
  const p = props() ?? {};
  const shown = spaces().find((s) => s.id === (p.space ?? focused()?.space)) ?? spaces().find((s) => s.active);
  v.on = p.machine ?? shown?.machine ?? null;
  v.userHome = v.on ? (shared("space-folders")?.homes?.[v.on] ?? "") : home();
  v.hereCwd = p.folder || (p.space ? place(shown) : focused()?.cwd) || null;
  v.text = "";
  v.at = 0;
  v.moved = false;
  v.error = "";
  v.confirm = null;
  v.childOf = [];
  v.pending = new Set();
  v.scroll = ScrollHandle.new();
  v.handle = cx.focus_handle();
  v.handle.focus();
  if (!bound) {
    try {
      cx.bind_keys([{ keystroke: "escape", action: "jj_ws_escape", context: "JjWorkspaces" }]);
      bound = true;
    } catch {}
  }
  v.input = InputState.new({ placeholder: "Search jj workspaces…" });
  v.input.on("change", (_e, cx) => {
    v.text = v.input.value();
    v.at = 0;
    v.moved = true;
    v.confirm = null;
    v.error = "";
    schedule(v, cx);
    cx.notify();
  });
  v.input.on("submit", (e, cx) => {
    if (v.confirm) return confirmDelete(v, cx);
    go(v, items(v)[v.at], e?.secondary ? "tab" : e?.shift ? "pane" : "space");
  });
  v.input.focus();
  v.removed = shared("workspaces.removed");
  cx.timer.every(300, (cx) => {
    if (shared("workspaces.removed") === v.removed) return;
    v.removed = shared("workspaces.removed");
    load(v, cx);
  });
  load(v, cx);
  settle(v, cx);
}

const lists = (v) => (memory.lists[v.on ?? ""] ??= {});

function sources(v) {
  const k = v.on ?? "";
  const folders = (shared("space-folders")?.folders ?? []).flatMap((f) => (f.paths?.[k]?.paths ?? []).map((path) => ({ path, folder: f })));
  return [...(v.hereCwd ? [{ path: v.hereCwd, folder: null }] : []), ...folders];
}

function load(v, cx) {
  const mem = lists(v);
  for (const s of sources(v)) {
    if (v.pending.has(s.path)) continue;
    v.pending.add(s.path);
    cx.spawn(async (cx) => {
      try {
        const repo = await repoOf(s.path, v.on);
        mem[s.path] = { repo, list: repo ? (await workspaces(repo, v.on)).filter((w) => w.path) : [] };
      } catch {
        mem[s.path] = { repo: null, list: [] };
      }
      v.pending.delete(s.path);
      settle(v, cx);
      cx.notify();
    });
  }
}

// A section per repo, the focused terminal's first when no folder holds it, each repo once.
function sections(v) {
  const mem = lists(v);
  const all = sources(v);
  const held = new Set(all.filter((s) => s.folder).map((s) => mem[s.path]?.repo?.main ?? s.path));
  const seen = new Set();
  const out = [];
  for (const s of all) {
    const m = mem[s.path];
    if (m && !m.repo) continue;
    if (!s.folder && (!m || held.has(m.repo.main))) continue;
    const main = m?.repo?.main ?? s.path;
    if (seen.has(main)) continue;
    seen.add(main);
    out.push({ key: main, title: s.folder?.name ?? m.repo.name, folder: s.folder, repo: m?.repo ?? null, list: m?.list ?? [], loading: !m });
  }
  return out;
}

function filtered(v) {
  const tokens = v.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return sections(v).map((sec) => ({
    ...sec,
    rows: sec.list.filter((w) => tokens.every((tk) => `${w.name} ${w.about} ${w.bookmarks.join(" ")} ${sec.title} ${sec.repo?.name ?? ""} ${tilde(w.path, v.userHome)}`.toLowerCase().includes(tk))),
  }));
}

function items(v) {
  return filtered(v).flatMap((sec) => sec.rows.map((w) => ({ w, sec })));
}

// The workspace the focused terminal is in: the deepest one holding its folder.
function hereOf(v, list) {
  const at = v.hereCwd?.replace(/\\/g, "/");
  if (!at) return null;
  let best = null;
  for (const it of list) if (inside(at, it.w.path) && (!best || it.w.path.length > best.w.path.length)) best = it;
  return best;
}

function settle(v, cx) {
  const list = items(v);
  if (!v.moved) {
    const here = hereOf(v, list);
    const i = here ? list.indexOf(here) : -1;
    if (i >= 0 && i !== v.at) {
      v.at = i;
      v.reveal = true;
    }
  }
  v.at = Math.min(v.at, Math.max(0, list.length - 1));
  schedule(v, cx);
}

const removing = () => new Set(shared("workspaces.removing") ?? []);

function opened(v, it) {
  return openIn(it.w.path, it.sec.list, v.on, spaces(), panes());
}

function hide() {
  closeOverlay(props().overlay);
}

function go(v, it, how) {
  if (!it || removing().has(keyOf(v, it.w))) return;
  const { w } = it;
  const cur = spaces().find((s) => s.active);
  hide();
  if (how !== "space" && cur && (cur.machine ?? null) === (v.on ?? null)) {
    if (how === "tab") return run("tab.new", { space: cur.id, folder: w.path });
    return run("terminal.open", { folder: w.path, place: "right" });
  }
  const open = opened(v, it);
  if (!open.length) return run("space.new", { folder: w.path, machine: v.on ?? "" });
  const shownTabs = new Set(spaces().flatMap((s) => s.tabs.filter((tb) => tb.active).map((tb) => tb.id)));
  const seq = new Map(agents().map((a) => [a.pane, a.seq]));
  const rank = (p) => (p.focused ? 1000 : 0) + (shownTabs.has(p.tab) ? 100 : 0) + (URGENCY[p.status] ?? 0) * 10;
  const best = open.reduce((a, b) => (rank(b) > rank(a) || (rank(b) === rank(a) && (seq.get(b.pane) ?? 0) > (seq.get(a.pane) ?? 0)) ? b : a));
  run("pane.focus", { pane: best.pane });
}

function askDelete(v, all) {
  v.error = "";
  const gone = removing();
  if (all) {
    const rows = items(v).filter((it) => !it.w.main && it.sec.repo && !gone.has(keyOf(v, it.w)) && !opened(v, it).length);
    if (!rows.length) v.error = "Every workspace shown is open, the main one or being deleted.";
    else v.confirm = { rows, all: true };
    return;
  }
  const it = items(v)[v.at];
  if (!it || gone.has(keyOf(v, it.w))) return;
  if (it.w.main || !it.sec.repo) v.error = "jj can't delete a repository's main workspace.";
  else v.confirm = { rows: [it], open: opened(v, it) };
}

function confirmDelete(v, cx) {
  const c = v.confirm;
  v.confirm = null;
  if (!c) return;
  askRemove(c.rows.map((it) => ({ on: v.on, main: it.sec.repo.main, root: it.w.path, name: it.w.name })));
  for (const it of c.rows) {
    const open = opened(v, it);
    if (open.length) closeIn(open, spaces(), panes());
  }
  cx.notify();
}

function confirmText(c) {
  if (c.all) {
    const repos = new Set(c.rows.map((it) => it.sec.key)).size;
    return `Delete ${c.rows.length} workspace${c.rows.length === 1 ? "" : "s"} with nothing open${repos > 1 ? ` in ${repos} repos` : ""}?`;
  }
  const { w } = c.rows[0];
  const ags = c.open.filter((p) => p.status);
  const terms = c.open.length - ags.length;
  const working = ags.filter((p) => p.status === "working" || p.status === "blocked").length;
  const parts = [
    ags.length && `${ags.length} agent${ags.length === 1 ? "" : "s"}${working ? ` (${working} busy)` : ""}`,
    terms && `${terms} terminal${terms === 1 ? "" : "s"}`,
  ].filter(Boolean);
  return `Delete ${w.name}?${parts.length ? ` Closes ${parts.join(" and ")}.` : ""}${w.dirty ? " Its changes stay in jj log." : ""}`;
}

// The selected workspace's `jj lb` (the jj alias; plain `jj log` where it isn't defined), once
// the selection rests for a moment, unless a recent one is in memory.
function schedule(v, cx) {
  const it = items(v)[v.at];
  const key = it ? keyOf(v, it.w) : null;
  const m = key && memory.previews[key];
  if (key === v.previewKey && (!m || Date.now() - m.at < FRESH)) return;
  v.previewKey = key;
  v.previewTask?.cancel();
  if (!it || (m && Date.now() - m.at < FRESH)) return;
  v.previewTask = cx.timer.after(m ? 0 : 60, (cx) => {
    cx.spawn(async (cx) => {
      memory.previews[key] = { ...(await lb(it.w.path, v.on)), at: Date.now() };
      cx.notify();
    });
  });
}

async function lb(path, on) {
  const tail = ["--ignore-working-copy", "--color=always", "--no-pager"];
  const out = await exec("jj", ["-R", path, "lb", ...tail], { on, timeout: 20000 }).catch(() => null);
  if (out?.code === 0) return { text: out.stdout };
  const log = await exec("jj", ["-R", path, ...tail, "log"], { on, timeout: 20000 }).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
  return log.code === 0 ? { text: log.stdout } : { error: (log.stderr || log.stdout || "jj log failed").trim().split("\n").pop() };
}

function move(v, to, cx) {
  v.at = to;
  v.moved = true;
  v.confirm = null;
  v.scroll.scroll_to_item(v.childOf[v.at] ?? 0);
  schedule(v, cx);
}

function key(v, e, cx) {
  const list = items(v);
  const count = list.length;
  const m = e.modifiers;
  const ctrl = m.control && !m.platform && !m.alt;
  const k = e.key.toLowerCase();
  if (ctrl && k === "x") {
    askDelete(v, m.shift);
    return true;
  }
  if (ctrl && !m.shift && k === "r") {
    for (const path of Object.keys(memory.previews)) delete memory.previews[path];
    v.previewKey = null;
    load(v, cx);
    schedule(v, cx);
    return true;
  }
  const nav = e.key === "down" || e.key === "up" || (ctrl && !m.shift && ["j", "k", "n", "p", "d", "u"].includes(k));
  if (!nav) return false;
  if (!count) return true;
  const half = Math.max(1, Math.floor(BODY / 2 / ROW));
  if (e.key === "down" || k === "j" || k === "n") move(v, (v.at + 1) % count, cx);
  else if (e.key === "up" || k === "k" || k === "p") move(v, (v.at + count - 1) % count, cx);
  else move(v, Math.max(0, Math.min(count - 1, v.at + (k === "d" ? half : -half))), cx);
  return true;
}

export function pickRender(v, cx) {
  const t = theme();
  const secs = filtered(v);
  const list = secs.flatMap((sec) => sec.rows.map((w) => ({ w, sec })));
  v.at = Math.min(v.at, Math.max(0, list.length - 1));
  const selected = list[v.at];
  const gone = removing();
  const here = hereOf(v, list);
  const spaceList = spaces();
  const paneList = panes();
  const tint = (f) => (f?.color ? (MARK[f.color] ?? t[f.color]) : t.dim);
  const wide = !v.size || v.size.width >= WIDE;
  const mono = settings()?.font_family ?? "Menlo";

  const row = (it, i) => {
    const { w, sec } = it;
    const on = i === v.at;
    const dying = gone.has(keyOf(v, w));
    const open = openIn(w.path, sec.list, v.on, spaceList, paneList);
    const ags = open.filter((p) => p.status);
    const terms = open.length - ags.length;
    const status = ags.reduce((a, p) => ((URGENCY[p.status] ?? 0) > (URGENCY[a] ?? 0) ? p.status : a), null);
    const tag = (text, color) => div().flex_none().px(5).rounded(4).bg(t.hover).text_size(10.5).text_color(color).child(text);
    const line1 = h_flex().gap(6).items_center()
      .child(div().min_w(0).truncate().text_color(dying ? t.dim : t.foreground).child(w.name))
      .when(w.main, (el) => el.child(tag("main", t.dim)))
      .when(here?.w === w, (el) => el.child(tag("here", t.accent)))
      .when(w.dirty, (el) => el.child(div().flex_none().size(6).rounded(3).bg(t.ansi3)))
      .child(div().flex_1())
      .when(dying, (el) => el.child(h_flex().flex_none().gap(4).text_size(11).text_color(t.dim).child(div().frames(SPIN, 90)).child("deleting")))
      .when(!dying && ags.length > 0, (el) => el.child(h_flex().flex_none().gap(3).items_center().text_size(11).text_color(t[status] ?? t.idle).child(svg(BOT).size(12)).child(String(ags.length))))
      .when(!dying && terms > 0, (el) => el.child(h_flex().flex_none().gap(3).items_center().text_size(11).text_color(t.muted).child(svg(ICON("terminal")).size(11)).child(String(terms))))
      .child(div().flex_none().w(30).text_right().text_size(11).text_color(t.dim).child(w.at ? ago(w.at) : ""));
    const line2 = h_flex().gap(6).items_center().text_size(11.5)
      .when(w.bookmarks.length > 0, (el) => el.child(div().flex_none().max_w(170).truncate().text_color(t.ansi5).child(w.bookmarks.join(" "))))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(w.about || "(no description)"));
    return h_flex().id(`ws-${sec.key}-${w.name}`).h(ROW).flex_none().px(10).gap(10).items_center().rounded(8).cursor_pointer()
      .when(on, (el) => el.bg(lit(t)))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(dying, (el) => el.opacity(0.6))
      .on_mouse_move((_e, cx) => {
        if (v.at === i) return;
        move(v, i, cx);
        cx.notify();
      })
      .on_click((e, cx) => go(v, it, e.modifiers.platform ? "tab" : e.modifiers.shift ? "pane" : "space"))
      .child(h_flex().w(14).flex_none().justify_center().child(svg(ICON(w.main ? "folder" : "git-branch")).size(12).text_color(tint(sec.folder))))
      .child(v_flex().flex_1().min_w(0).gap(2).child(line1).child(line2));
  };

  const children = [];
  v.childOf = [];
  let n = 0;
  for (const sec of secs) {
    if (!sec.rows.length && !(sec.loading && !v.text.trim())) continue;
    const note = sec.loading ? "loading…" : sec.rows.length < sec.list.length ? `${sec.rows.length} of ${sec.list.length}` : sec.rows.length;
    children.push(h_flex().h(HEAD).px(10).pt(6).flex_none().gap(6).items_center().text_size(11)
      .child(svg(ICON("folder")).size(11).flex_none().text_color(tint(sec.folder)))
      .child(div().flex_none().font_medium().text_color(t.muted).child(sec.title))
      .child(div().flex_none().text_color(t.dim).child(String(note)))
      .when(Boolean(sec.repo), (el) => el.child(div().flex_1().min_w(0).truncate().text_right().text_color(t.dim).child(tilde(sec.repo.main, v.userHome)))));
    for (const w of sec.rows) {
      v.childOf[n] = children.length;
      children.push(row({ w, sec }, n++));
    }
  }
  if (v.reveal) {
    v.reveal = false;
    v.scroll.scroll_to_item(v.childOf[v.at] ?? 0);
  }
  const loading = secs.some((s) => s.loading);
  const empty = !list.length && !loading;

  const preview = () => {
    if (!selected) return v_flex().flex_1().min_w(0).border_l_1().border_color(t.border);
    const { w, sec } = selected;
    const key = keyOf(v, w);
    const m = memory.previews[key];
    const lines = m?.text ? ansiLines(m.text, t).slice(0, 400) : [];
    const body = gone.has(key)
      ? div().p(14).text_color(t.dim).child("Deleting…")
      : m?.error
        ? div().p(14).text_color(t.blocked).child(m.error)
        : !m
          ? h_flex().p(14).gap(6).text_color(t.dim).child(div().frames(SPIN, 90)).child("jj lb")
          : v_flex().id("ws-lb").flex_1().min_h(0).px(14).py(10).overflow_y_scrollbar().font_family(mono).text_size(12).text_color(t.foreground)
              .children(lines.map((runs, j) => h_flex().id(`lb-${j}`).flex_none().h(15).items_center().overflow_hidden().whitespace_nowrap()
                .children(runs.map((r) => div().flex_none().whitespace_nowrap().when(Boolean(r.color), (el) => el.text_color(r.color)).when(r.bold, (el) => el.font_bold()).child(r.text)))));
    return v_flex().flex_1().min_w(0).min_h(0).border_l_1().border_color(t.border)
      .child(h_flex().h(36).flex_none().px(14).gap(8).items_center().border_b_1().border_color(t.border).text_size(11.5)
        .child(div().flex_none().font_medium().text_color(t.foreground).child(`${sec.title} › ${w.name}`))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(tilde(w.path, v.userHome)))
        .when(Boolean(w.change), (el) => el.child(div().flex_none().font_family(mono).text_color(t.dim).child(`@ ${w.change}`))))
      .child(body);
  };

  const open = selected ? openIn(selected.w.path, selected.sec.list, v.on, spaceList, paneList).length > 0 : false;
  const hint = v.confirm
    ? "↵ delete · esc cancel"
    : [selected && (open ? "↵ go to" : "↵ new space"), selected && "⌘↵ tab · ⇧↵ pane", selected && !selected.w.main && "⌃X delete", "⌃⇧X delete unopened", "esc close"].filter(Boolean).join(" · ");
  const note = loading ? "loading…" : `${list.length} workspace${list.length === 1 ? "" : "s"}${v.on ? ` on ${v.on}` : ""}`;

  return v_flex()
    .id("jj-workspaces")
    .key_context("JjWorkspaces")
    .on_action("jj_ws_escape", (_e, cx) => {
      if (!v.confirm) return hide();
      v.confirm = null;
      cx.notify();
    })
    .track_focus(v.handle)
    .on_key_down((e, cx) => {
      if (!key(v, e, cx)) return;
      cx.stop_propagation();
      cx.notify();
    })
    .on_size_change((size, cx) => {
      v.size = size;
      cx.notify();
    })
    .w_full()
    .bg(t.popover)
    .text_size(13)
    .child(searchBar(t, v.input, v.on ? `jj workspaces · ${v.on}` : "jj workspaces"))
    .child(
      h_flex().h(BODY).flex_none()
        .child(
          v_flex()
            .id("ws-list")
            .when(wide, (el) => el.w(LIST_W).flex_none())
            .when(!wide, (el) => el.flex_1())
            .h_full()
            .min_h(0)
            .px(6)
            .py(4)
            .overflow_y_scrollbar()
            .track_scroll(v.scroll)
            .children(children)
            .when(empty, (el) => el.child(div().p(10).text_color(t.dim).child(v.text.trim() ? "No matching workspaces." : "No jj repositories in the sidebar's folders here."))),
        )
        .when(wide, (el) => el.child(preview().h_full())),
    )
    .child(footer(t, hint, note, v.confirm ? confirmText(v.confirm) : v.error));
}
