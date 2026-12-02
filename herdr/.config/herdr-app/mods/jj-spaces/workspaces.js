// jj workspaces, from the sidebar since it's the copy that's always running. It deletes those the
// workspace picker and jj-workspace's remove dialog ask for (shared("workspaces.rm.ask"), each
// { on, main, root, name }): `jj ws-rm` one at a time per repo, repos side by side, each
// "deleting" in shared("workspaces.removing") until it's done (then shared("workspaces.removed")
// changes, and the picker lists again), a toast if it fails. And when the last pane in a
// workspace other than the main one closes in this window, it asks whether to delete it
// (jj-workspace's remove dialog with { closed: true }).

import { exec, machines, notify, openOverlay, setShared, shared, spaces, terminals, window } from "herdr";

const keyOf = (on, root) => `${on ?? ""}|${root}`;
const repoOf = (a) => `${a.on ?? ""}|${a.main}`;
const inside = (p, dir) => p === dir || p.startsWith(`${dir}/`);
// The workspace a folder is in, and whether it's another workspace (its .jj/repo a file naming
// the main one's).
const ROOT = 'top=$(jj --ignore-working-copy --no-pager workspace root 2>/dev/null) || exit 1; printf "%s\\n" "$top"; [ -f "$top/.jj/repo" ] && printf linked; exit 0';

export function workspacesInit(view) {
  view.wsQueue = [];
  view.wsBusy = new Set();
  view.wsPanes = null;
  view.wsGone = new Map();
  view.wsAsked = new Set();
  // A reload ends the deletes this copy was waiting on: only those still asked for are deleting.
  const asked = new Set((shared("workspaces.rm.ask") ?? []).map((a) => keyOf(a.on, a.root)));
  const was = shared("workspaces.removing") ?? [];
  if (was.some((k) => !asked.has(k))) setShared("workspaces.removing", was.filter((k) => asked.has(k)));
}

export function workspacesDue(view, ps, cx) {
  removeDue(view, cx);
  closedDue(view, ps, cx);
}

function removeDue(view, cx) {
  const asks = shared("workspaces.rm.ask") ?? [];
  if (!asks.length) return;
  setShared("workspaces.rm.ask", []);
  setShared("workspaces.removing", [...new Set([...(shared("workspaces.removing") ?? []), ...asks.map((a) => keyOf(a.on, a.root))])]);
  for (const a of asks) if (!view.wsQueue.some((x) => keyOf(x.on, x.root) === keyOf(a.on, a.root))) view.wsQueue.push(a);
  pump(view, cx);
}

function pump(view, cx) {
  for (const a of [...view.wsQueue]) {
    const repo = repoOf(a);
    if (view.wsBusy.has(repo)) continue;
    view.wsBusy.add(repo);
    view.wsQueue = view.wsQueue.filter((x) => x !== a);
    cx.spawn(async (cx) => {
      let error = null;
      try {
        const r = await exec("jj", ["--no-pager", "--color=never", "ws-rm", a.name], { cwd: a.main, on: a.on, timeout: 600_000 });
        if (r.code !== 0) error = (r.stderr || r.stdout || "").trim().split("\n").pop() || `jj ws-rm exited with ${r.code}`;
      } catch (e) {
        error = String(e?.message ?? e);
      }
      if (error) notify({ level: "error", title: `Couldn't delete jj workspace ${a.name}`, body: error });
      setShared("workspaces.removing", (shared("workspaces.removing") ?? []).filter((k) => k !== keyOf(a.on, a.root)));
      setShared("workspaces.removed", Date.now());
      view.wsBusy.delete(repo);
      pump(view, cx);
    });
  }
}

// A pane counts as closed when its terminal ends within a few seconds too (a parked or moved one
// lives on) and its machine is still there; only the window you're in asks.
function closedDue(view, ps, cx) {
  const machineOf = new Map(spaces().flatMap((s) => s.tabs.map((tb) => [tb.id, s.machine ?? null])));
  const now = new Map();
  for (const p of ps) {
    const on = machineOf.get(p.tab);
    if (p.terminal && p.cwd && on !== undefined) now.set(p.pane, { terminal: p.terminal, cwd: p.cwd.replace(/\\/g, "/"), on });
  }
  const before = view.wsPanes;
  view.wsPanes = now;
  const at = Date.now();
  if (before && window()?.active) for (const [pane, x] of before) if (!now.has(pane)) view.wsGone.set(x.terminal, { ...x, until: at + 3000 });
  if (!view.wsGone.size) return;
  const live = new Set(terminals().filter((t) => t.state === "live").map((t) => t.address));
  const ready = new Set(machines().filter((m) => m.layout === "ready").map((m) => m.name ?? null));
  const ended = [];
  for (const [terminal, x] of view.wsGone) {
    if (!live.has(terminal)) ended.push(x);
    if (!live.has(terminal) || at > x.until) view.wsGone.delete(terminal);
  }
  const closed = new Map(ended.filter((x) => ready.has(x.on)).map((x) => [`${x.on ?? ""}\0${x.cwd}`, x]));
  for (const x of closed.values()) {
    cx.spawn(async () => {
      const r = await exec("sh", ["-c", ROOT], { cwd: x.cwd, on: x.on }).catch(() => null);
      const [top, linked] = r?.code === 0 ? r.stdout.split("\n") : [];
      if (!top || linked !== "linked") return;
      const k = keyOf(x.on, top);
      if (view.wsAsked.has(k) || (shared("workspaces.removing") ?? []).includes(k)) return;
      if ([...(view.wsPanes?.values() ?? [])].some((p) => p.on === x.on && inside(p.cwd, top))) return;
      view.wsAsked.add(k);
      openOverlay({ mod: "jj-workspace", kind: "dialog", width: 440, height: 220, props: { action: "remove", folder: top, machine: x.on, closed: true } });
    });
  }
}
