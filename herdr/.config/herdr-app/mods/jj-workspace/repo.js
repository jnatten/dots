// What the jj workspace dialog and picker know about a repo and its workspaces.

import { exec, panes, readTextFile, run, setShared, shared } from "herdr";

// Where a space is now: its first terminal's live folder, else where it was made.
export function place(s, all = panes()) {
  if (!s) return null;
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return all.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder || null;
}

// New workspaces come from Claude Code's WorktreeCreate hook, as `claude --worktree`
// and Claude desktop make theirs: <main workspace>/.claude/worktrees/<name>.
export const HOOK = (home) => `${home}/.claude/hooks/jj-workspace.sh`;
// Home as ~ (git says C:/Users/x where Windows says C:\Users\x).
export const tilde = (path, userHome) => {
  const [p, h] = [path, userHome].map((s) => s.replace(/\\/g, "/"));
  return h && p.startsWith(h) ? `~${p.slice(h.length)}` : path;
};
export const slug = (name) => name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
export const ago = (s) => {
  const d = Date.now() / 1000 - s;
  return d < 3600 ? `${Math.max(1, Math.round(d / 60))}m` : d < 86400 ? `${Math.round(d / 3600)}h` : d < 86400 * 60 ? `${Math.round(d / 86400)}d` : `${Math.round(d / 86400 / 30)}mo`;
};
export const normalize = (path) =>
  path
    .split("/")
    .reduce((out, part) => (part === ".." ? out.slice(0, -1) : part === "." || (part === "" && out.length) ? out : [...out, part]), [])
    .join("/");
export const inside = (p, dir) => p === dir || p.startsWith(`${dir}/`);

// An undescribed @ (the usual) says what it's on: its parents' first lines and bookmarks.
const LIST = String.raw`name ++ "\t" ++ if(root, root.absolute()) ++ "\t" ++ if(target.current_working_copy(), "*") ++ "\t" ++ target.committer().timestamp().format("%s") ++ "\t" ++ target.change_id().shortest(8) ++ "\t" ++ if(target.empty(), "", "+") ++ "\t" ++ target.bookmarks().map(|b| b.name()).join(" ") ++ " " ++ target.parents().map(|p| p.bookmarks().map(|b| b.name()).join(" ")).join(" ") ++ "\t" ++ coalesce(target.description().first_line(), target.parents().map(|p| p.description().first_line()).join(" | ")) ++ "\n"`;

// Every workspace of a repo, the main one first, then the most recently
// snapshotted: { name, path, main, current, at, change, dirty, bookmarks, about }.
export async function workspaces(repo, on) {
  const r = await jj(repo.top, ["--ignore-working-copy", "workspace", "list", "-T", LIST], on);
  if (!r.ok) return [];
  return r.out
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name, path, current, at, change, dirty, marks, ...about] = line.split("\t");
      return {
        name,
        path,
        main: path === repo.main,
        current: current === "*",
        at: Number(at) || 0,
        change: change ?? "",
        dirty: dirty === "+",
        bookmarks: [...new Set((marks ?? "").split(" ").filter(Boolean))],
        about: about.join("\t"),
      };
    })
    .sort((a, b) => b.main - a.main || b.at - a.at);
}

// The space showing a workspace: its first terminal is in it (the deepest workspace wins).
export function spaceOf(path, all, on, spaceList, paneList) {
  return spaceList.find((s) => (s.machine ?? null) === (on ?? null) && (() => {
    const at = place(s, paneList)?.replace(/\\/g, "/");
    if (!at || !inside(at, path)) return false;
    return !all.some((c) => c.path !== path && c.path.length > path.length && inside(at, c.path));
  })());
}

export async function jj(cwd, args, on, timeout) {
  const r = await exec("jj", ["--color=never", "--no-pager", ...args], { cwd, on, ...(timeout === undefined ? {} : { timeout }) });
  return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr || r.stdout || "").trim() };
}

const ok = async (cmd, args, on) => (await exec(cmd, args, { on })).code === 0;

// The repo a folder belongs to: its workspace's root, the main workspace's
// root and name, and whether the folder is in another workspace. null outside jj.
export async function repoOf(folder, on) {
  const top = await jj(folder, ["--ignore-working-copy", "workspace", "root"], on);
  if (!top.ok) return null;
  // Another workspace's .jj/repo is a file naming the main one's, relative to its .jj.
  const store = (await ok("test", ["-f", `${top.out}/.jj/repo`], on)) ? (await readTextFile(`${top.out}/.jj/repo`, { on }).catch(() => null))?.trim() : null;
  const main = store ? normalize(store.startsWith("/") ? store : `${top.out}/.jj/${store}`).replace(/\/\.jj\/repo$/, "") : top.out;
  return { top: top.out, main, name: main.split("/").pop(), linked: main !== top.out };
}

// What's open in a workspace: the terminal panes on its machine whose folder is in it and in no
// deeper workspace of the list (a repo's .claude/worktrees are inside its main workspace).
export function openIn(path, all, on, spaceList, paneList) {
  const machineOf = new Map(spaceList.flatMap((s) => s.tabs.map((tb) => [tb.id, s.machine ?? null])));
  return paneList.filter((p) => {
    if (!p.terminal || !p.cwd || machineOf.get(p.tab) !== (on ?? null)) return false;
    const at = p.cwd.replace(/\\/g, "/");
    return inside(at, path) && !all.some((c) => c.path !== path && c.path.length > path.length && inside(at, c.path));
  });
}

// Deletes workspaces ({ on, main, root, name }) in the background: jj-spaces' sidebar runs
// `jj ws-rm` for them (workspaces.js), and they're "deleting" in shared("workspaces.removing")
// at once, so the picker and the sidebar's close prompt leave them be.
export const removeKey = (on, root) => `${on ?? ""}|${root}`;
export function askRemove(asks) {
  setShared("workspaces.removing", [...new Set([...(shared("workspaces.removing") ?? []), ...asks.map((a) => removeKey(a.on, a.root))])]);
  setShared("workspaces.rm.ask", [...(shared("workspaces.rm.ask") ?? []), ...asks.map((a) => ({ ...a, on: a.on ?? null }))]);
}

// Closes what's open in a workspace: a space or tab when all its terminals are in it, else
// the panes one by one.
export function closeIn(open, spaceList, paneList) {
  const inIt = new Set(open.map((p) => p.pane));
  const terms = (tabs) => paneList.filter((p) => p.terminal && tabs.has(p.tab));
  for (const s of spaceList) {
    const tabs = new Set(s.tabs.map((tb) => tb.id));
    const all = terms(tabs);
    if (!all.some((p) => inIt.has(p.pane))) continue;
    if (all.every((p) => inIt.has(p.pane))) {
      run("space.close", { id: s.id, confirmed: true });
      continue;
    }
    for (const tb of s.tabs) {
      const mine = terms(new Set([tb.id]));
      if (mine.length && mine.every((p) => inIt.has(p.pane))) run("tab.close", { id: tb.id, confirmed: true });
      else for (const p of mine) if (inIt.has(p.pane)) run("pane.close", { pane: p.pane });
    }
  }
}
