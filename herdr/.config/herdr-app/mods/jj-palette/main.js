// The command palette (cmd-p): this setup's features by name, with the key keys.json binds to each.
// A row runs a keys.json action (a string or { command, args }) or opens a dialog (`open`). Empty,
// it lists the last picks, then every group; typed, one list with the best matches first. A new
// feature or key gets a row in entries() as well as in jj-help's DESCRIBE.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, ScrollHandle } from "gpui-base";
import { agents, closeOverlay, commands, focused, keys, layouts, machines, openOverlay, props, run, setShared, shared, spaces, terminals, theme, themes, updates, window } from "herdr";
import { HEAD, ROW, footer, kbd, rowFrame, searchBar, sectionHead } from "./ui.js";

const LIST = 440;
const RECENT = 6;

const CLAUDE = "Claude, tasks and links";
const SPACES = "Spaces and windows";
const TABS = "Tabs";
const PANES = "Panes and layouts";
const TERMINAL = "Terminal";
const FIND = "Go to and open";
const APP = "App";
const ORDER = [CLAUDE, SPACES, TABS, PANES, TERMINAL, FIND, APP];

const chrome = (name) => `mods/workspace-chrome/${name}.svg`;
const ICON = {
  [CLAUDE]: "mods/jj-agents/bot.svg",
  [SPACES]: chrome("monitor"),
  [TABS]: chrome("layers"),
  [PANES]: chrome("panel-right"),
  [TERMINAL]: chrome("terminal"),
  [FIND]: chrome("search"),
  [APP]: chrome("settings"),
};
const PR = "mods/jj-spaces/git-pull-request.svg";
const FILTER = "mods/jj-spaces/list-filter.svg";
const SLIDERS = "mods/jj-spacing/sliders.svg";

const SLIDER_TABS = [
  ["spacing", "Spacing", "Gaps, padding and bars around the panes", "gap padding margin bars"],
  ["hints", "Hints", "What hints (prefix f) pick out of the screen", "fingers patterns copy"],
  ["links", "Links", "GitHub, Trello and 1Password for links and the board", "trello github 1password token"],
  ["board", "Board", "The board's repos and Trello boards", "repos trello github"],
  ["sidebar", "Sidebar", "Agents tree, terminals, tabs, names and space cards", "agents tree terminals tabs names cards"],
  ["commands", "Commands", "Which programs count as commands in the sidebar", "skip programs running"],
  ["chat", "Chat", "What's folded in the chat view, its images, width and text size", "conversation folded edits images screenshots width font"],
];
const SETTINGS = [["look", "Look"], ["machines", "Machines"], ["alerts", "Alerts"], ["updates", "Updates"], ["privacy", "Privacy"]];

const isClaude = (a) => a.app === "claude-code" || a.program?.key === "claude";

// The machines whose spaces the sidebar hides, "" for this computer (as jj-menu's filter).
const hiddenMachines = () => shared("spaces.hidden-machines") ?? (shared("spaces.hide-remote") ? machines().filter((m) => m.name).map((m) => m.name) : []);
function toggleMachine(machine) {
  const off = hiddenMachines();
  setShared("spaces.hidden-machines", off.includes(machine) ? off.filter((k) => k !== machine) : [...off, machine]);
}

function newFolder() {
  const n = 1 + (shared("space-folders")?.machines ?? []).length;
  openOverlay({ mod: "jj-spaces", kind: "dialog", width: 560, height: Math.min(620, 230 + 62 * n), props: { folder: {} } });
}

function entries() {
  const f = focused();
  const space = spaces().find((s) => s.id === f?.space) ?? spaces().find((s) => s.active);
  const pane = f?.pane;
  const term = terminals().find((x) => x.address === f?.terminal);
  const agent = agents().find((a) => a.address === (f?.agent ?? f?.shown ?? f?.terminal)) ?? agents().find((a) => a.focused && a.space === space?.id);
  const waiting = space && (shared("spaces.waiting") ?? []).includes(space.id);
  const connected = (shared("space-folders")?.machines ?? []).filter((m) => m.state === "connected").map((m) => m.name);
  const off = hiddenMachines();
  const up = updates();

  const list = [
    { group: CLAUDE, title: "New Claude session", action: { command: "tab.new", args: { name: "Claude", argv: ["claude"] } }, detail: "A new tab with Claude Code", words: "claude code agent" },
    { group: CLAUDE, title: "New Claude session in a worktree", action: { command: "tab.new", args: { name: "Claude", argv: ["claude", "--worktree"] } }, detail: "A new tab with Claude Code in a worktree of its own", words: "claude code agent" },
    { group: CLAUDE, title: "Search sessions", action: "mod.open:jj-sessions", icon: chrome("search"), detail: "Running sessions, spaces, Waiting, tracked PRs and history, and what was said in them", words: "claude find resume history running transcript full text" },
    { group: CLAUDE, title: "Tasks", action: "jj-spaces.tasks", icon: chrome("layers"), detail: "Every PR, issue and card Claude sessions had, with those sessions", words: "pr issue card trello sessions" },
    { group: CLAUDE, title: "Board", action: "jj-spaces.board", icon: PR, detail: "PRs, issues and Trello boards, with their sessions and links", words: "github pull requests issues trello cards" },
    { group: CLAUDE, title: "Review a PR, branch or revision", action: "jj-spaces.review", icon: "mods/jj-spaces/file-diff.svg", detail: "/jj-review in a new worktree and space", words: "code review pull request" },
    { group: CLAUDE, title: "Describe the agent", action: "jj-spaces.describe", icon: chrome("square-pen"), when: agent, detail: "The focused agent's description", words: "description note" },
    { group: CLAUDE, title: "Move the Claude session to another machine", action: "jj-spaces.move", icon: chrome("server"), when: agent && isClaude(agent), detail: "Its conversation, not its code", words: "remote transfer" },
    { group: CLAUDE, title: "Link a PR, issue or card to the agent", action: "jj-spaces.link", icon: PR, when: agent, words: "github trello figma links" },
    agent && { group: CLAUDE, id: "pin", title: agent.pinned ? "Unpin the agent" : "Pin the agent to the top", action: { command: "terminal.pin", args: { terminal: agent.address, pinned: !agent.pinned } }, icon: chrome(agent.pinned ? "pin-off" : "pin") },
    { group: CLAUDE, title: shared("chat.on") ? "Show Claude's panes as terminals" : "Show Claude's panes as chats", action: "jj-tabs.chat", icon: chrome("square-pen"), detail: "A conversation in place of the terminal", words: "chat view conversation desktop terminal" },
    { group: CLAUDE, title: "Next agent", action: "jj-tabs.agent-next", detail: "As the sidebar lists them" },
    { group: CLAUDE, title: "Previous agent", action: "jj-tabs.agent-prev", detail: "As the sidebar lists them" },
    { group: CLAUDE, title: shared("waiting.open") ? "Hide the Waiting section" : "Show the Waiting section", action: "jj-tabs.waiting", icon: chrome("clock") },
    { group: CLAUDE, title: waiting ? "Move the space back from Waiting" : "Move the space to Waiting", action: "jj-tabs.wait", icon: chrome("clock"), when: space },

    { group: SPACES, title: "New space", action: "space.new", icon: chrome("plus") },
    { group: SPACES, title: "Exposé", action: "jj-spaces.expose", icon: "mods/jj-spaces/layout-grid.svg", detail: "Every space as a card, with its agents' latest replies and its links", words: "overview grid cards mission control expose" },
    { group: SPACES, title: "Exposé: this folder", action: "jj-spaces.expose-folder", icon: "mods/jj-spaces/layout-grid.svg", when: space, detail: "The shown space's folder's spaces as cards", words: "overview grid cards mission control expose folder" },
    ...(connected.length ? [{ group: SPACES, title: "New space on this computer", action: { command: "space.new", args: { machine: "" } }, icon: chrome("plus") }] : []),
    ...connected.map((m) => ({ group: SPACES, title: `New space on ${m}`, action: { command: "space.new", args: { machine: m } }, icon: chrome("server") })),
    { group: SPACES, id: "new-folder", title: "New folder…", open: newFolder, icon: chrome("folder-plus"), detail: "A folder of spaces in the sidebar", words: "sidebar group" },
    { group: SPACES, title: "Rename the space", action: "space.rename", icon: chrome("square-pen"), when: space },
    { group: SPACES, title: "Close the space", action: "space.close", icon: chrome("x"), when: space, detail: "Ends its terminals (asks first)" },
    { group: SPACES, title: "Next space", action: "jj-tabs.space-next", detail: "As the sidebar lists them" },
    { group: SPACES, title: "Previous space", action: "jj-tabs.space-prev", detail: "As the sidebar lists them" },
    { group: SPACES, title: "Fold every space, tab and agent", action: "jj-spaces.fold-all", icon: chrome("chevron-right"), words: "sidebar tree collapse" },
    { group: SPACES, title: "Unfold everything", action: "jj-spaces.unfold-all", icon: chrome("chevron-down"), detail: "Folders too", words: "sidebar tree expand" },
    ...["", ...machines().filter((m) => m.name).map((m) => m.name)].map((k) => ({
      group: SPACES, id: `filter:${k}`, title: `${off.includes(k) ? "Show" : "Hide"} the spaces on ${k || "this computer"}`, open: () => toggleMachine(k), icon: FILTER, detail: "The sidebar's filter", words: "sidebar filter machine",
    })),
    { group: SPACES, id: "filter:empty", title: `${shared("spaces.show-empty") ? "Hide" : "Show"} the empty folders`, open: () => setShared("spaces.show-empty", !shared("spaces.show-empty")), icon: FILTER, detail: "The sidebar's filter", words: "sidebar filter" },
    { group: SPACES, title: "New window", action: "jj-tabs.new-window", icon: chrome("plus"), detail: "Another Herdr window onto the same spaces" },
    { group: SPACES, title: "Close the window", action: "window.close", icon: chrome("x") },
    { group: SPACES, title: "Minimize the window", action: "window.minimize", icon: chrome("minus") },
    { group: SPACES, title: window()?.maximized ? "Restore the window's size" : "Maximize the window", action: "window.maximize", icon: chrome("square") },

    { group: TABS, title: "New tab", action: "tab.new", icon: chrome("plus") },
    { group: TABS, title: "Close the tab", action: "tab.close", icon: chrome("x"), when: space },
    { group: TABS, title: "Rename the tab", action: "tab.rename", icon: chrome("square-pen"), when: space },
    { group: TABS, title: "Next tab", action: "tab.next" },
    { group: TABS, title: "Previous tab", action: "tab.prev" },
    { group: TABS, title: "Move the tab left", action: { command: "tab.move", args: { by: -1 } }, icon: chrome("chevron-left"), when: space },
    { group: TABS, title: "Move the tab right", action: { command: "tab.move", args: { by: 1 } }, icon: chrome("chevron-right"), when: space },

    { group: PANES, title: "New pane to the right", action: "pane.split:right", icon: chrome("panel-right"), when: pane, detail: "Split the pane to the right", words: "split vertical" },
    { group: PANES, title: "New pane below", action: "pane.split:down", icon: chrome("panel-bottom"), when: pane, detail: "Split the pane downwards", words: "split horizontal" },
    { group: PANES, title: "Close the pane", action: "pane.close", icon: chrome("x"), when: pane },
    { group: PANES, title: "Zoom the pane", action: "pane.zoom", icon: chrome("square"), when: pane, detail: "Show only this pane, or all again", words: "maximize unzoom fullscreen" },
    { group: PANES, title: "Rename the pane", action: "pane.rename", icon: chrome("square-pen"), when: pane },
    ...[["left", "to the left"], ["right", "to the right"], ["up", "above"], ["down", "below"]].map(([d, where]) => (
      { group: PANES, title: `Swap the pane with the one ${where}`, action: `pane.swap:${d}`, when: pane, words: "move" })),
    { group: PANES, title: "Rotate the panes up", action: "jj-tabs.rotate-up", when: term, detail: "tmux's rotate-window" },
    { group: PANES, title: "Rotate the panes down", action: "jj-tabs.rotate-down", when: term },
    { group: PANES, title: "Move the pane to a new tab", action: "jj-tabs.pane-tab", icon: chrome("layers"), when: term, detail: "tmux's break-pane" },
    { group: PANES, title: "Move the pane to another space…", action: "jj-tabs.pane-space", icon: chrome("layers"), when: term },
    { group: PANES, title: "Layout: panes side by side", action: "jj-tabs.layout-even-horizontal", when: term, words: "even horizontal tmux" },
    { group: PANES, title: "Layout: panes stacked", action: "jj-tabs.layout-even-vertical", when: term, words: "even vertical tmux" },
    { group: PANES, title: "Layout: the pane on top, the rest below", action: "jj-tabs.layout-main-horizontal", when: term, words: "main horizontal tmux" },
    { group: PANES, title: "Layout: the pane on the left, the rest beside it", action: "jj-tabs.layout-main-vertical", when: term, words: "main vertical tmux" },
    { group: PANES, title: "Layout: tiled", action: "jj-tabs.layout-tiled", when: term, words: "grid tmux" },
    { group: PANES, title: "Show or hide the sidebar", action: "layout.toggle:sidebar", icon: chrome("sidebar"), words: "toggle" },
    { group: PANES, title: "Next layout", action: "layout.switch", icon: chrome("panel-left") },
    ...layouts().map((name) => ({ group: PANES, title: `Switch to the ${name} layout`, action: { command: "layout.switch", args: { name } }, icon: chrome("panel-left") })),

    { group: TERMINAL, title: "Copy mode", action: "jj-tabs.copy-mode", icon: chrome("file-text"), when: pane, detail: "Vim keys over the screen and history", words: "select yank vim" },
    { group: TERMINAL, title: "Hints", action: "jj-tabs.fingers", icon: chrome("file-text"), when: pane, detail: "Copy a hash, path, URL… from the screen", words: "fingers copy" },
    { group: TERMINAL, title: "Open the screen in Neovim", action: "jj-tabs.capture", icon: chrome("file-text"), when: term, detail: "The screen and history", words: "capture nvim history" },
    { group: TERMINAL, title: "Open the screen in Neovim, with colours", action: "jj-tabs.capture-colors", icon: chrome("file-text"), when: term, words: "capture nvim history colors" },
    { group: TERMINAL, title: "Scroll mode", action: "mod.open:jj-scroll", when: term, detail: "Vim keys scroll the terminal", words: "history" },
    { group: TERMINAL, title: "Find in the terminal", action: "terminal.search", icon: chrome("search"), when: term, words: "search" },
    { group: TERMINAL, title: "Select everything", action: "terminal.select_all", when: term, detail: "The screen and scrollback, ready to copy", words: "select all copy" },
    { group: TERMINAL, title: "Scroll to the top", action: { command: "terminal.scroll", args: { to: "top" } }, when: term, words: "history start" },
    { group: TERMINAL, title: "Scroll to the bottom", action: { command: "terminal.scroll", args: { to: "bottom" } }, when: term, words: "end" },
    term && {
      group: TERMINAL, id: "right-click",
      ...(term.labels?.["herdr.right-click"] === "program"
        ? { title: "Right-clicks to Herdr's menu", action: { command: "terminal.right_click", args: { to: "menu", terminal: term.address } } }
        : { title: "Right-clicks to the program", action: { command: "terminal.right_click", args: { to: "program", terminal: term.address } } }),
      words: "mouse context menu",
    },

    { group: FIND, title: "Open a folder", action: "mod.open:jj-open", icon: chrome("folder"), detail: "A recent folder as a space, tab or pane", words: "zoxide directory location" },
    { group: FIND, title: "jj workspaces", action: "mod.open:jj-workspace", icon: chrome("git-branch"), detail: "Go to one, preview its jj lb, delete it", words: "picker worktree" },
    space && { group: FIND, id: "workspace-new", title: "New jj workspace", open: () => openOverlay({ mod: "jj-workspace", kind: "dialog", width: 440, height: 260, props: { space: space.id, action: "new" } }), icon: chrome("git-branch"), detail: "Of the space's repo (a git worktree in a git repo)", words: "worktree branch" },
    space && { group: FIND, id: "workspace-remove", title: "Remove the jj workspace", open: () => openOverlay({ mod: "jj-workspace", kind: "dialog", width: 440, height: 260, props: { space: space.id, action: "remove" } }), icon: chrome("x"), detail: "The space's workspace (asks first)", words: "delete worktree" },

    { group: APP, title: "Settings", action: "app.settings", icon: chrome("settings"), words: "preferences" },
    ...SETTINGS.map(([section, name]) => ({ group: APP, title: `Settings: ${name}`, action: { command: "app.settings", args: { section } }, icon: chrome("settings"), words: "preferences" })),
    { group: APP, title: "Spacing, hints, links and sidebar", action: "mod.open:jj-spacing", icon: SLIDERS, detail: "The sliders dialog", words: "sliders" },
    ...SLIDER_TABS.map(([tab, name, detail, words]) => ({
      group: APP, id: `sliders:${tab}`, title: `Sliders: ${name}`, open: () => openOverlay({ mod: "jj-spacing", kind: "dialog", width: 500, height: 560, props: { tab } }), icon: SLIDERS, detail, words: `spacing ${words}`,
    })),
    { group: APP, title: "Keybinds", action: "mod.open:jj-help", icon: chrome("terminal"), detail: "Every key and what it does", words: "keys shortcuts help" },
    { group: APP, title: "Herdr's keybind list", action: "app.help", icon: chrome("terminal"), words: "keys shortcuts help" },
    { group: APP, title: "Herdr's command palette", action: "app.palette", icon: chrome("terminal"), detail: "Every app command by name" },
    ...themes().map((th) => ({ group: APP, title: `Theme: ${th.name}`, action: { command: "app.theme", args: { name: th.name } }, words: th.light ? "light colors" : "dark colors" })),
    { group: APP, title: "Zoom in", action: "app.zoom_in", icon: chrome("plus"), words: "bigger font size" },
    { group: APP, title: "Zoom out", action: "app.zoom_out", icon: chrome("minus"), words: "smaller font size" },
    { group: APP, title: "Reset zoom", action: "app.zoom_reset", icon: chrome("square"), words: "font size" },
    up?.checks !== false && { group: APP, title: "Check for updates", action: "app.check_updates", icon: chrome("circle-check") },
    up?.app?.ready && { group: APP, title: `Restart into Herdr ${up.app.ready}`, action: "app.update", icon: chrome("circle-check"), words: "update" },
    up?.core?.ready && !up.core.managed && { group: APP, title: `Update herdr-core to ${up.core.ready}`, action: "app.update_core", icon: chrome("circle-check"), detail: "Terminals keep running" },
    { group: APP, title: "What's new in Herdr", action: "app.whats_new", icon: chrome("file-text"), words: "release notes changelog" },
    { group: APP, title: "Herdr's welcome", action: "app.welcome", icon: chrome("file-text") },
    { group: APP, title: "Send feedback to Herdr", action: "app.feedback", icon: chrome("square-pen"), words: "bug report" },
    { group: APP, title: "Hide Herdr", action: "app.hide" },
    { group: APP, title: "Hide the other apps", action: "app.hide_others" },
    { group: APP, title: "Show all apps", action: "app.show_all" },
    { group: APP, title: "Quit Herdr", action: "app.quit", icon: chrome("x"), words: "exit" },
  ];
  return list
    .filter((e) => e && (!("when" in e) || e.when))
    .map((e) => ({ ...e, id: e.id ?? norm(e.action), icon: e.icon ?? ICON[e.group] }));
}

const norm = (action) => {
  if (typeof action !== "string") return JSON.stringify(action);
  if (!action.startsWith("{")) return action;
  try { return JSON.stringify(JSON.parse(action)); } catch { return action; }
};

const MODS = { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘" };
const NAMES = { left: "←", right: "→", up: "↑", down: "↓", enter: "↵", tab: "⇥", backspace: "⌫", escape: "esc", space: "space" };

// "cmd-shift-]" as ⌘⇧], modifiers in the order macOS writes them (jj-help's).
function chord(text) {
  const parts = text.split("-");
  const key = parts.length > 1 && parts.at(-1) === "" ? "-" : parts.pop();
  const held = parts.filter(Boolean);
  const mods = ["ctrl", "alt", "shift", "cmd"].filter((m) => held.includes(m)).map((m) => MODS[m]).join("");
  return mods + (NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key.replace(/^f(\d+)$/, "F$1")));
}

// The first key bound to an action: global first, then the terminal's.
function bindingOf(action, bound) {
  if (!action) return null;
  const want = norm(action);
  const k = bound.find((b) => b.section === "global" && norm(b.action) === want) ?? bound.find((b) => b.section === "terminal" && norm(b.action) === want);
  return k ? { raw: k.keys, caps: k.keys.split(" ").map(chord) } : null;
}

// Every token must be somewhere; a token at the title's start counts most, then at a word's start
// in it, then anywhere in it, then in the rest.
function score(e, tokens) {
  const title = e.title.toLowerCase();
  const rest = `${e.group} ${e.words ?? ""} ${e.detail ?? ""} ${e.id} ${e.key ? `${e.key.raw} ${e.key.caps.join(" ")}` : ""}`.toLowerCase();
  let s = 0;
  for (const tk of tokens) {
    const i = title.indexOf(tk);
    if (i === 0) s += 4;
    else if (i > 0 && /[\s:(/'-]/.test(title[i - 1])) s += 3;
    else if (i > 0) s += 2;
    else if (rest.includes(tk)) s += 1;
    else return -1;
  }
  return s;
}

export default class Palette extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.text = "";
    this.at = 0;
    this.childOf = [];
    this.scroll = ScrollHandle.new();
    this.args = Object.fromEntries(commands().map((c) => [c.name, c.args]));
    this.input = InputState.new({ placeholder: "Find a command…" });
    this.input.on("change", (_e, cx) => {
      this.text = this.input.value();
      this.at = 0;
      cx.notify();
    });
    this.input.on("submit", () => this.pick(this.items()[this.at]));
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
  }

  recent() {
    try { return JSON.parse(localStorage.getItem("recent") ?? "[]"); } catch { return []; }
  }

  sections() {
    const bound = keys();
    const all = entries().map((e) => ({ ...e, key: bindingOf(e.action, bound) }));
    const tokens = this.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length) {
      const hits = all.map((e, i) => ({ e, i, s: score(e, tokens) })).filter((x) => x.s >= 0);
      hits.sort((a, b) => b.s - a.s || a.i - b.i);
      return [{ name: null, list: hits.map((x) => x.e), tagged: true }];
    }
    const byId = new Map(all.map((e) => [e.id, e]));
    const recent = this.recent().map((id) => byId.get(id)).filter(Boolean);
    return [
      ...(recent.length ? [{ name: "Recent", list: recent }] : []),
      ...ORDER.map((name) => ({ name, list: all.filter((e) => e.group === name) })),
    ];
  }

  items() {
    return this.sections().flatMap((s) => s.list);
  }

  hide() {
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  pick(e) {
    if (!e) return;
    localStorage.setItem("recent", JSON.stringify([e.id, ...this.recent().filter((id) => id !== e.id)].slice(0, RECENT)));
    this.hide();
    if (e.open) return e.open();
    const a = e.action;
    if (typeof a !== "string") return run(a.command, a.args ?? {});
    const at = a.indexOf(":");
    if (at < 0) return run(a);
    const name = a.slice(0, at);
    run(name, { [this.args[name]?.[0]?.name ?? "name"]: a.slice(at + 1) });
  }

  render() {
    const t = theme();
    const sections = this.sections();
    const items = sections.flatMap((s) => s.list);
    this.at = Math.min(this.at, Math.max(0, items.length - 1));
    const selected = items[this.at];
    const row = (e, i, tagged) =>
      rowFrame(t, `cmd-${i}`, i === this.at)
        .on_click(() => this.pick(e))
        .child(svg(e.icon).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(e.title))
        .when(Boolean(tagged), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(e.group)))
        .when(Boolean(e.key), (el) => el.child(h_flex().flex_none().gap(3).items_center().children(e.key.caps.map((c) => kbd(t, c)))));
    const children = [];
    this.childOf = [];
    let n = 0;
    let headers = 0;
    for (const { name, list, tagged } of sections) {
      if (!list.length) continue;
      if (name) {
        headers++;
        children.push(sectionHead(t, name));
      }
      for (const e of list) {
        this.childOf[n] = children.length;
        children.push(row(e, n++, tagged));
      }
    }
    const height = Math.min(LIST, items.length ? headers * HEAD + items.length * ROW : 40) + 8;
    return v_flex()
      .id("palette")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        const count = items.length;
        const ctrl = e.modifiers.control && !e.modifiers.platform && !e.modifiers.alt && !e.modifiers.shift;
        const down = e.key === "down" || (ctrl && (e.key === "j" || e.key === "n"));
        const up = e.key === "up" || (ctrl && (e.key === "k" || e.key === "p"));
        if (e.key === "escape") return this.hide();
        if (down && count) this.at = (this.at + 1) % count;
        else if (up && count) this.at = (this.at + count - 1) % count;
        else return;
        this.scroll.scroll_to_item(this.childOf[this.at] ?? 0);
        cx.stop_propagation();
        cx.notify();
      })
      .w_full()
      .min_h(0)
      .bg(t.popover)
      .text_size(13)
      .child(searchBar(t, this.input, "Commands"))
      .child(
        v_flex()
          .id("palette-list")
          .h(height)
          .flex_none()
          .px(6)
          .py(4)
          .overflow_y_scrollbar()
          .track_scroll(this.scroll)
          .children(children)
          .when(!items.length, (el) => el.child(div().p(10).text_color(t.dim).child("No command does that."))),
      )
      .child(footer(t, "↵ run · ↑↓ move · esc close", selected?.detail ?? ""));
  }
}
