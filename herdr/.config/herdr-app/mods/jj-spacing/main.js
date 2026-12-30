// Spacing dialog: the gap between panes (and around them), the panes' corner radius, the
// terminals' padding and the panes' title bars, written into the shown layout's file as they change.
// ↑/↓ pick a row, ←/→ or the buttons change it. Its Hints tab picks what hint
// mode (ctrl-a f, jj-copy/patterns.json) highlights, kept as shared("jj-copy.hints").
// Its Links tab picks what the sidebar's GitHub badges bring along (a PR's issues,
// an issue's PRs, Trello cards) and where 1Password keeps the Trello key and token,
// kept as shared("jj-links"); Connect asks 1Password again (shared("jj-links.connect")).
// Its Board tab picks the board's (ctrl-a t) repos and Trello boards (board-tab.js).
// Its Sidebar tab picks whether space rows (jj-spaces) show their icon and branch, whether
// their agents go under them as a tree instead of in a list of their own, which of their
// terminals go under them too, whether those go under a header per tab, what the spaces and
// tabs nobody named are called, whether each space sits on a card of its own, whether a space's
// only agent or terminal goes on the space's own line (Compact) and how long a merged or closed
// tracked PR stays, kept as
// shared("jj-spaces"), and whether the agents list (jj-agents) shows each agent's icon (or, under
// their space, a longer line in its place: Indented),
// its machine (by name, by an icon before it, or not at all) and what it says of it: its own
// title or nothing, and under it its space and tab, its latest update or nothing, kept as
// shared("jj-agents").
// Its Commands tab picks which programs and command lines don't count as a running command for the space and
// tab marks (jj-spaces/commands.js), kept as shared("jj-commands") (commands-tab.js).
// Its Chat tab picks how the chat view shows a session, kept as shared("jj-chat") (chat-tab.js).
// What isn't in the layout is saved in jj-settings.json by jj-limits.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { layout, theme, props, closeOverlay, appHome, readTextFile, writeTextFile, shared, setShared } from "herdr";
import { keys, lit } from "./ui.js";
import { boardTab, boardTabInit, boardKey } from "./board-tab.js";
import { commandsTab, commandsTabInit, commandsKey } from "./commands-tab.js";
import { chatTab, chatKey } from "./chat-tab.js";

const DEFAULT = { gap: 6, radius: 8, padX: 14, padY: 12 };
const ROWS = [
  { key: "gap", label: "Pane gap", max: 16 },
  { key: "radius", label: "Pane corner radius", max: 24 },
  { key: "padX", label: "Terminal padding, sides", max: 32 },
  { key: "padY", label: "Terminal padding, top and bottom", max: 32 },
];
const STEP = 2;
const BARS = [["always", "Shown"], ["hover", "On hover"], ["none", "Hidden"]];
const HEADER = { content: { mod: "pane" }, height: 26, position: "top" };
// With no title bars, the chat view has their place (jj-chat/place.js).
const CHAT = { content: { mod: "jj-chat" }, height: 0, position: "bottom", reveal: "always" };
const isChat = (header) => header?.content?.mod === "jj-chat";
const HINTS = "jj-copy.hints";
const TABS = [["spacing", "Spacing"], ["hints", "Hints"], ["links", "Links"], ["board", "Board"], ["sidebar", "Sidebar"], ["commands", "Commands"], ["chat", "Chat"]];

// jj-spaces/trello.js's DEFAULTS.
const LINKS = "jj-links";
const LINK_DEFAULTS = { related: true, trello: true, account: "my.1password.com", key: "op://Private/Trello/key", token: "op://Private/Trello/token" };
const SWITCHES = [
  { key: "related", label: "Linked issues and PRs", about: "a PR's issues, an issue's PRs" },
  { key: "trello", label: "Trello cards", about: "from their descriptions and comments" },
];
const FIELDS = [
  { key: "account", label: "1Password account" },
  { key: "key", label: "Trello API key" },
  { key: "token", label: "Trello token" },
];
const linkValue = (key) => shared(LINKS)?.[key] ?? LINK_DEFAULTS[key];
// Tab and shift-tab: its own bindings, ahead of the app's (which moves the keyboard to the next
// tab stop, such as a Links field, before on_key_down sees it).
let bound = false;

// jj-spaces' and jj-agents' PREF_DEFAULTS, and how the session search starts: its pane open, its
// results in groups.
const PREFS = { "jj-spaces": { icon: "shown", branch: "hidden", agents: "list", terminals: "off", tabs: "off", names: "auto", card: "off", compact: "off", closed: "day" }, "jj-agents": { icon: "shown", description: "title", line: "space", machine: "name" }, "jj-sessions": { preview: "open", results: "groups" } };
const SHOWN = [["shown", "Shown"], ["hidden", "Hidden"]];
const SIDEBAR_ROWS = [
  { store: "jj-spaces", key: "icon", label: "Icon", options: SHOWN },
  { store: "jj-spaces", key: "branch", label: "Branch", options: SHOWN },
  { store: "jj-spaces", key: "agents", label: "Agents", options: [["list", "Own list"], ["tree", "Under their space"]] },
  { store: "jj-spaces", key: "terminals", label: "Terminals", options: [["off", "Off"], ["commands", "With a command"], ["all", "All"]] },
  { store: "jj-spaces", key: "tabs", label: "Tabs", options: [["off", "Off"], ["several", "When several"], ["always", "Always"]] },
  { store: "jj-spaces", key: "names", label: "Names", options: [["herdr", "Herdr's"], ["auto", "Automatic"]] },
  { store: "jj-spaces", key: "card", label: "Space cards", options: [["off", "Off"], ["on", "On"]] },
  { store: "jj-spaces", key: "compact", label: "Compact", options: [["off", "Off"], ["on", "On"]] },
  { store: "jj-agents", key: "icon", label: "Icon", options: [["shown", "Shown"], ["indent", "Indented"], ["hidden", "Hidden"]] },
  { store: "jj-agents", key: "machine", label: "Machine", options: [["name", "Name"], ["icon", "Icon"], ["off", "Off"]] },
  { store: "jj-agents", key: "description", label: "Description", options: [["title", "Agent's title"], ["off", "Off"]] },
  { store: "jj-agents", key: "line", label: "Second line", options: [["space", "Space \u00b7 tab"], ["update", "Latest update"], ["off", "Off"]] },
  { store: "jj-spaces", key: "closed", label: "Merged or closed", section: "Tracked PRs", options: [["now", "Gone at once"], ["hour", "1 hour"], ["day", "24 hours"]] },
  { store: "jj-sessions", key: "preview", label: "Preview pane", section: "Session search", options: [["open", "Open"], ["closed", "Closed"]] },
  { store: "jj-sessions", key: "results", label: "Results", section: "Session search", options: [["groups", "In groups"], ["ranked", "One list"]] },
];
const SECTIONS = { "jj-spaces": "Spaces", "jj-agents": "Agents" };
const sectionOf = (row) => row && (row.section ?? SECTIONS[row.store]);
const prefValue = (row) => shared(row.store)?.[row.key] ?? PREFS[row.store][row.key];

function setPref(row, value) {
  const { [row.key]: _, ...rest } = shared(row.store) ?? {};
  setShared(row.store, value === PREFS[row.store][row.key] ? rest : { ...rest, [row.key]: value });
}

function cyclePref(row, delta) {
  const i = row.options.findIndex(([v]) => v === prefValue(row));
  setPref(row, row.options[(i + delta + row.options.length) % row.options.length][0]);
}

// Options side by side, the chosen one raised.
// Choices on a track, the picked one raised on it.
const segmented = (t, id, options, value, pick) => h_flex().flex_none().p(2).gap(2).rounded(8).bg(t.hover).text_size(12).children(options.map(([v, label]) => div()
  .id(`${id}-${v}`).px(9).py(3).rounded(6).cursor_pointer()
  .text_color(value === v ? t.foreground : t.muted)
  .when(value === v, (el) => el.bg(t.raised).border_1().border_color(t.border))
  .when(value !== v, (el) => el.border_1().border_color("#00000000").hover((s) => s.text_color(t.foreground)))
  .on_click((_e, cx) => { pick(v); cx.notify(); })
  .child(label)));

// Only what differs from the defaults is kept.
function setLink(key, value) {
  const { [key]: _, ...rest } = shared(LINKS) ?? {};
  setShared(LINKS, value === LINK_DEFAULTS[key] || value === "" ? rest : { ...rest, [key]: value });
}

function find(node, test) {
  if (!node) return null;
  if (test(node)) return node;
  for (const child of node.children ?? []) {
    const found = find(child, test);
    if (found) return found;
  }
  return null;
}

// The tab block's pane frame, and the row around it (and around the stack it shares with the chat
// view) whose padding is the margin.
const frameOf = (root) => find(root, (n) => n.content?.pane)?.content.pane ?? null;
// main-row is only there for the chat view's ruler beside the panes.
const holdsFrame = (n) => (n.children ?? []).some((c) => c.content?.pane || (c.id === "main-row" && holdsFrame(c)));
const areaOf = (root) => find(root, (n) => n.id !== "main-row" && holdsFrame(n));

function current(root = layout()) {
  const [padX, padY] = root?.terminal_padding ?? [DEFAULT.padX, DEFAULT.padY];
  const header = frameOf(root)?.header;
  return { gap: frameOf(root)?.gap ?? DEFAULT.gap, radius: frameOf(root)?.radius ?? DEFAULT.radius, padX, padY, bars: !header || isChat(header) ? "none" : header.reveal === "hover" ? "hover" : "always" };
}

// Into the layout's own file, which Herdr picks up while keeping its clicks (sizes, hidden blocks,
// a stack's tab: layouts/.state), so they stay out of dots. layout.set would drop every click, and
// a tree read from layout() would carry them into the file. One edit at a time, each on the last.
let edits = Promise.resolve();
function edit(change) {
  edits = edits.then(async () => {
    const path = `${appHome()}/layouts/${shared("layout") ?? "jj"}.json`;
    const text = await readTextFile(path);
    const root = JSON.parse(text);
    change(root);
    const next = JSON.stringify(root, null, 2) + "\n";
    if (JSON.stringify(root) !== JSON.stringify(JSON.parse(text))) await writeTextFile(path, next, text);
  }).catch(() => null);
}

function spacing(root, values) {
  const frame = frameOf(root);
  const area = areaOf(root);
  if (frame) {
    frame.gap = values.gap;
    frame.radius = values.radius;
  }
  if (area) {
    area.padding = values.gap;
    area.gap = values.gap;
  }
  root.terminal_padding = [values.padX, values.padY];
}

// A hidden header is kept as shared("jj-spacing.header"), so showing it again brings back its mod and size.
function bars(root, mode) {
  const frame = frameOf(root);
  if (!frame) return;
  if (mode === "none") {
    if (frame.header && !isChat(frame.header)) setShared("jj-spacing.header", frame.header);
    if (find(root, (n) => n.id === "chat-ruler")) frame.header = { ...CHAT };
    else delete frame.header;
    return;
  }
  frame.header = { ...((isChat(frame.header) ? null : frame.header) ?? shared("jj-spacing.header") ?? HEADER), reveal: mode };
}

const isOn = (p) => shared(HINTS)?.[p.id] ?? p.on;

function toggle(p) {
  const { [p.id]: _, ...rest } = shared(HINTS) ?? {};
  setShared(HINTS, isOn(p) === p.on ? { ...rest, [p.id]: !p.on } : rest);
}

export default class Spacing extends View {
  init(_props, cx) {
    this.at = 0;
    this.hint = 0;
    this.link = 0;
    this.side = 0;
    this.scrolls = Object.fromEntries(TABS.map(([id]) => [id, ScrollHandle.new()]));
    this.reveal = 0;
    this.tab = TABS.find(([id]) => id === (props()?.tab ?? localStorage.getItem("tab")))?.[0] ?? "spacing";
    this.patterns = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (!bound) {
      try {
        cx.bind_keys([
          { keystroke: "tab", action: "jj_spacing_next", context: "JjSpacing" },
          { keystroke: "shift-tab", action: "jj_spacing_prev", context: "JjSpacing" },
        ]);
        bound = true;
      } catch {}
    }
    // Saved on ↵ or leaving the field: each save may have the sidebar ask 1Password.
    this.editing = null;
    this.fields = {};
    for (const f of FIELDS) {
      const input = InputState.new({ placeholder: LINK_DEFAULTS[f.key], value: linkValue(f.key) });
      const save = () => { const v = input.value().trim(); if (v !== linkValue(f.key)) setLink(f.key, v); };
      input.on("focus", (_e, cx) => { this.editing = f.key; cx.notify(); });
      input.on("blur", (_e, cx) => { this.editing = null; save(); cx.notify(); });
      input.on("submit", (_e, cx) => { save(); this.handle.focus(); cx.notify(); });
      this.fields[f.key] = input;
    }
    boardTabInit(this);
    commandsTabInit(this);
    cx.spawn(async (cx) => {
      try {
        this.patterns = JSON.parse((await readTextFile(`${appHome()}/mods/jj-copy/patterns.json`)) ?? "[]");
      } catch {
        this.patterns = [];
      }
      cx.notify();
    });
  }

  change(key, delta) {
    const row = ROWS.find((r) => r.key === key);
    edit((root) => {
      const values = current(root);
      spacing(root, { ...values, [key]: Math.max(0, Math.min(row.max, values[key] + delta)) });
    });
  }

  cycle(delta) {
    edit((root) => {
      const i = BARS.findIndex(([mode]) => mode === current(root).bars);
      bars(root, BARS[(i + delta + BARS.length) % BARS.length][0]);
    });
  }

  show(tab) {
    this.tab = tab;
    localStorage.setItem("tab", tab);
  }

  // In a Links field, to the next or previous one, past the ends (or out of the Board or Commands tab's)
  // back to the dialog; otherwise to the next or previous tab.
  tabKey(by) {
    if (!this.editing) return this.show(TABS[(TABS.findIndex(([id]) => id === this.tab) + by + TABS.length) % TABS.length][0]);
    const at = FIELDS.findIndex((f) => f.key === this.editing);
    const next = at >= 0 && FIELDS[at + by];
    (next ? this.fields[next.key] : this.handle).focus();
  }

  key(e) {
    if (this.editing) return false;
    const up = e.key === "up" || e.key === "k";
    const down = e.key === "down" || e.key === "j";
    const step = e.key === "left" || e.key === "h" || e.key === "-" ? -1 : e.key === "right" || e.key === "l" || e.key === "+" || e.key === "=" ? 1 : 0;
    if (this.tab === "sidebar") {
      const n = SIDEBAR_ROWS.length;
      if (up) this.side = (this.side + n - 1) % n;
      else if (down) this.side = (this.side + 1) % n;
      else if (step) cyclePref(SIDEBAR_ROWS[this.side], step);
      else return false;
      return true;
    }
    if (this.tab === "board") return boardKey(this, e);
    if (this.tab === "commands") return commandsKey(this, e);
    if (this.tab === "chat") return chatKey(this, e);
    if (this.tab === "links") {
      const n = SWITCHES.length;
      if (up) this.link = (this.link + n - 1) % n;
      else if (down) this.link = (this.link + 1) % n;
      else if (e.key === "space" || e.key === "enter") setLink(SWITCHES[this.link].key, !linkValue(SWITCHES[this.link].key));
      else return false;
      return true;
    }
    if (this.tab === "hints") {
      const n = this.patterns?.length ?? 0;
      if (up && n) this.hint = (this.hint + n - 1) % n;
      else if (down && n) this.hint = (this.hint + 1) % n;
      else if ((e.key === "space" || e.key === "enter") && n) toggle(this.patterns[this.hint]);
      else return false;
      return true;
    }
    const n = ROWS.length + 1;
    if (up) this.at = (this.at + n - 1) % n;
    else if (down) this.at = (this.at + 1) % n;
    else if (step && this.at === ROWS.length) this.cycle(step);
    else if (step) this.change(ROWS[this.at].key, step * STEP);
    else return false;
    return true;
  }

  spacing(t) {
    const values = current();
    const button = (id, icon, on) => div().id(id).size(24).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { on(); cx.notify(); })
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(12));
    const row = (r, i) => h_flex()
      .id(`row-${r.key}`)
      .h(34)
      .px(8)
      .gap(6)
      .flex_none()
      .items_center()
      .rounded(7)
      .when(i === this.at, (el) => el.bg(lit(t)))
      .on_click((_e, cx) => { this.at = i; cx.notify(); })
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.label))
      .child(button(`less-${r.key}`, "minus", () => this.change(r.key, -STEP)))
      .child(div().w(44).flex_none().text_center().text_color(t.foreground).child(`${values[r.key]} px`))
      .child(button(`more-${r.key}`, "plus", () => this.change(r.key, STEP)));
    const titleBars = h_flex()
      .id("row-bars")
      .h(34)
      .px(8)
      .gap(6)
      .flex_none()
      .items_center()
      .rounded(7)
      .when(this.at === ROWS.length, (el) => el.bg(lit(t)))
      .on_click((_e, cx) => { this.at = ROWS.length; cx.notify(); })
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child("Pane title bars (no chat view with them)"))
      .child(segmented(t, "bars", BARS, values.bars, (mode) => { this.at = ROWS.length; edit((root) => bars(root, mode)); }));
    const changed = ROWS.some((r) => values[r.key] !== DEFAULT[r.key]) || values.bars !== "none";
    return {
      children: [...ROWS.map(row), titleBars],
      at: this.at,
      gap: 4,
      reset: changed ? () => edit((root) => (spacing(root, DEFAULT), bars(root, "none"))) : null,
      resetLabel: "Reset to defaults",
      hint: "↑↓ choose · ←→ change · tab hints · esc close",
    };
  }

  hints(t) {
    const row = (p, i) => {
      const on = isOn(p);
      return h_flex()
        .id(`hint-${p.id}`)
        .h(30)
        .px(8)
        .gap(10)
        .flex_none()
        .items_center()
        .rounded(7)
        .cursor_pointer()
        .when(i === this.hint, (el) => el.bg(lit(t)))
        .when(i !== this.hint, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => { this.hint = i; toggle(p); cx.notify(); })
        .child(div().size(14).flex_none().flex().items_center().justify_center().rounded(4).border_1()
          .border_color(on ? t.accent : t.input).when(on, (el) => el.bg(t.accent).text_color(t.accent_foreground))
          .when(on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(10))))
        .child(div().flex_none().text_color(on ? t.foreground : t.muted).child(p.label))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(11.5).text_color(t.dim).child(p.example));
    };
    return {
      children: this.patterns?.length === 0 ? [div().p(8).flex_none().text_color(t.dim).child("Couldn't read jj-copy/patterns.json.")] : (this.patterns ?? []).map(row),
      at: this.hint,
      gap: 2,
      reset: Object.keys(shared(HINTS) ?? {}).length ? () => setShared(HINTS, {}) : null,
      resetLabel: "Reset to defaults",
      hint: "↑↓ choose · space toggle · tab links · esc close",
    };
  }

  links(t) {
    const trello = shared("github")?.trello;
    const on = (key) => Boolean(linkValue(key));
    const row = (sw, i) => h_flex()
      .id(`link-${sw.key}`)
      .h(30)
      .px(8)
      .gap(10)
      .flex_none()
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .when(i === this.link, (el) => el.bg(lit(t)))
      .when(i !== this.link, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { this.link = i; setLink(sw.key, !on(sw.key)); cx.notify(); })
      .child(div().size(14).flex_none().flex().items_center().justify_center().rounded(4).border_1()
        .border_color(on(sw.key) ? t.accent : t.input).when(on(sw.key), (el) => el.bg(t.accent).text_color(t.accent_foreground))
        .when(on(sw.key), (el) => el.child(svg("mods/workspace-chrome/check.svg").size(10))))
      .child(div().flex_none().text_color(on(sw.key) ? t.foreground : t.muted).child(sw.label))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(11.5).text_color(t.dim).child(sw.about));
    const field = (f) => h_flex()
      .h(34)
      .px(8)
      .gap(10)
      .flex_none()
      .items_center()
      .child(div().w(120).flex_none().text_color(t.muted).child(f.label))
      .child(Input.new(this.fields[f.key]).flex_1().min_w(0).h(28).px(8).items_center().rounded(6).border(1)
        .border_color(this.editing === f.key ? t.accent : t.input).bg(t.background).text_color(t.foreground));
    const cards = trello?.cards ?? 0;
    const status = {
      off: "Trello cards are off.",
      idle: "1Password is asked the first time a card shows.",
      busy: "Asking 1Password and Trello…",
      ok: `Connected · ${cards} card${cards === 1 ? "" : "s"}`,
      error: trello?.error,
    }[on("trello") ? (trello?.state ?? "idle") : "off"];
    const connect = div().id("connect").flex_none().px(8).py(3).rounded(5).bg(t.raised).text_color(t.foreground)
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { setShared("jj-links.connect", Date.now()); cx.notify(); })
      .child(trello?.state === "ok" ? "Refresh" : "Connect");
    return {
      children: [
        ...SWITCHES.map(row),
        div().px(8).pt(10).pb(2).flex_none().text_size(11).text_color(t.dim).child("Where 1Password keeps Trello's key and token"),
        ...FIELDS.map(field),
        h_flex().px(8).pt(6).gap(8).flex_none().items_center()
          .child(div().flex_1().min_w(0).text_size(11.5).text_color(trello?.state === "error" && on("trello") ? t.blocked : t.dim).child(status ?? ""))
          .when(on("trello") && trello?.state !== "busy", (el) => el.child(connect)),
      ],
      at: this.link,
      gap: 4,
      reset: Object.keys(shared(LINKS) ?? {}).length ? () => {
        setShared(LINKS, {});
        for (const f of FIELDS) this.fields[f.key].set_value(LINK_DEFAULTS[f.key]);
      } : null,
      resetLabel: "Reset to defaults",
      hint: this.editing ? "tab next field · ↵ save · esc close" : "↑↓ choose · space toggle · tab board · esc close",
    };
  }

  sidebar(t) {
    const row = (r, i) => h_flex()
      .id(`side-${r.store}-${r.key}`)
      .h(34)
      .px(8)
      .gap(6)
      .flex_none()
      .items_center()
      .rounded(7)
      .when(i === this.side, (el) => el.bg(lit(t)))
      .on_click((_e, cx) => { this.side = i; cx.notify(); })
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.label))
      .child(segmented(t, `side-${r.store}-${r.key}`, r.options, prefValue(r), (v) => { this.side = i; setPref(r, v); }));
    const section = (name) => div().px(8).pt(6).flex_none().text_size(11).text_color(t.dim).child(name);
    const children = [];
    const rowAt = [];
    SIDEBAR_ROWS.forEach((r, i) => {
      if (sectionOf(SIDEBAR_ROWS[i - 1]) !== sectionOf(r)) children.push(section(sectionOf(r)));
      rowAt.push(children.length);
      children.push(row(r, i));
    });
    children.push(div().px(8).pt(10).flex_none().text_size(11.5).text_color(t.dim)
      .child("The agent's title is Claude's /rename or AI title, or the title another agent sets. The latest update is Claude's summary of its last turn. Right-click an agent to give it a description of its own or hide its description. Under their space, the agents list shows only on the narrow rail. Terminals go under their space after its agents: those running a command or that finished one you haven't focused since, or all of them. Tabs puts them under a header per tab, always or when they're in more than one; click a header to show that tab. Automatic names call a space nobody named after its worktree or branch, and a tab after its panes' programs; a name you give wins. Space cards put each space and what's under it on a card of its own, edged in its folder's color (all of it for the shown space), in place of the folder's line. Compact draws a space's only agent or terminal on the space's own line, in place of its name. An Indented agent has no icon, but under their space its line runs on a level further, so it sits in from the spaces as under a tab's header; in the agents' own list it's as Hidden. A tracked PR that's merged or closed stays under the spaces for a day after it, an hour, or goes at once. The session search (cmd-k) opens with its preview pane beside the list or without it; ⌃O there shows or hides it. Its results start in groups (agents by what they need, spaces, history…) or in one list ranked against each other, where an agent counts a little more than a match as good of another kind; ⌃G there switches."));
    return {
      children,
      rowAt,
      at: this.side,
      gap: 4,
      reset: Object.keys(PREFS).some((store) => Object.keys(shared(store) ?? {}).length) ? () => { for (const store of Object.keys(PREFS)) setShared(store, {}); } : null,
      resetLabel: "Reset to defaults",
      hint: "↑↓ choose · ←→ change · tab commands · esc close",
    };
  }

  render() {
    const t = theme();
    const view = this.tab === "hints" ? this.hints(t) : this.tab === "links" ? this.links(t) : this.tab === "board" ? boardTab(this, t) : this.tab === "sidebar" ? this.sidebar(t) : this.tab === "commands" ? commandsTab(this, t) : this.tab === "chat" ? chatTab(this, t, segmented) : this.spacing(t);
    // Moving up shows what heads the picked row too (a section's name), as does wrapping to the first.
    if (this.reveal) {
      const child = (i) => view.rowAt?.[i] ?? i;
      this.scrolls[this.tab].scroll_to_item(this.reveal > 0 && view.at > 0 ? child(view.at) : view.at > 0 ? child(view.at - 1) + 1 : 0);
      this.reveal = 0;
    }
    const tab = ([id, label]) => div().id(`tab-${id}`).px(10).py(5).rounded(7).cursor_pointer()
      .text_color(this.tab === id ? t.foreground : t.muted)
      .when(this.tab === id, (el) => el.bg(lit(t)))
      .when(this.tab !== id, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => { this.show(id); cx.notify(); })
      .child(label);
    return v_flex()
      .id("spacing")
      .key_context("JjSpacing")
      .on_action("jj_spacing_next", (_e, cx) => { this.tabKey(1); cx.notify(); })
      .on_action("jj_spacing_prev", (_e, cx) => { this.tabKey(-1); cx.notify(); })
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") return closeOverlay(props().overlay);
        if (!this.key(e)) return;
        this.reveal = { up: -1, k: -1, down: 1, j: 1 }[e.key] ?? 0;
        cx.stop_propagation();
        cx.notify();
      })
      .size_full()
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().h(48).flex_none().px(12).gap(2).items_center().border_b_1().border_color(t.border).font_medium().children(TABS.map(tab)))
      .child(v_flex().id(`body-${this.tab}`).flex_1().min_h(0).px(12).py(10).gap(view.gap).overflow_y_scrollbar().track_scroll(this.scrolls[this.tab]).children(view.children))
      .child(h_flex().h(42).flex_none().px(12).gap(10).items_center().border_t_1().border_color(t.border).text_size(11.5).text_color(t.dim)
        .child(div().id("reset").flex_none().px(9).py(4).rounded(7).border_1().border_color(t.border).text_color(view.reset ? t.muted : t.dim)
          .when(!view.reset, (el) => el.opacity(0.5))
          .when(Boolean(view.reset), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { view.reset(); cx.notify(); }))
          .child(view.resetLabel))
        .child(div().flex_1())
        .child(keys(t, view.hint)));
  }
}
