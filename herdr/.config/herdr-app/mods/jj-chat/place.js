// Where each chat goes: over its own pane. It's the pane's header (the layout's `pane.header`, with no
// height, at the bottom), which draws up over the terminal; the pane's frame cuts it off. A header
// isn't told how high its pane is, so that's worked out: the tab area's height, from a copy of this mod
// beside it with no width (the layout's `chat-ruler`), divided as Herdr's own document has the splits.
// (Not the terminal's rows: another window showing the same terminal can have set those.)

import { agents, exec, focused, layout, panes, settings, setShared, shared, terminals } from "herdr";
import { localOf, machineOf } from "./session.js";

export const area = { height: 0 };

// Herdr's state as every function here takes it. Each of these calls copies all there is, so the
// copies' timers share a look at it (seen), and only drawing takes a new one, which also has Herdr
// draw again when it changes.
let last = null;
export const look = () => (last = { at: Date.now(), panes: panes(), agents: agents(), terminals: terminals(), focused: focused() });
export const seen = () => (last && Date.now() - last.at < 50 ? last : look());

const trees = {}; // each machine's: { tabs: { "<tab id>": root }, at, reading }

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export const frame = () => find(layout(), "main")?.content?.pane ?? {};
export const paneOf = (now, id) => now.panes.find((p) => p.pane === id) ?? null;
export const isShown = (now, p) => p.tab === now.focused?.tab && (p.zoomed || !now.panes.some((q) => q.tab === p.tab && q.zoomed));

export const terminalOf = (now, p) => (now.focused?.pane === p.pane && now.focused.shown) || p.terminal;

export function heightIn(node, id, height, gap) {
  if (node.id === id) return height;
  const children = node.children ?? [];
  const column = node.type === "column";
  const weight = (c) => c.size?.weight ?? 1;
  const all = children.reduce((sum, c) => sum + weight(c), 0);
  for (const c of children) {
    const found = heightIn(c, id, column ? ((height - gap * (children.length - 1)) * weight(c)) / all : height, gap);
    if (found !== null) return found;
  }
  return null;
}

const alone = (now, p) => p.zoomed || now.panes.filter((q) => q.tab === p.tab).length === 1;

// Inside the pane's border; null until it's known. Sizes are reported as on the screen, but set before
// the app's zoom.
export function heightOf(now, p) {
  if (!area.height) return null;
  const { border, gap = 0, lone } = frame();
  const lonely = alone(now, p);
  const edge = lonely && !lone ? 0 : 2 * (border?.width ?? 0);
  const whole = area.height / (settings().zoom || 1);
  if (lonely) return whole - edge;
  const root = trees[machineOf(p.tab) ?? ""]?.tabs[localOf(p.tab)];
  const height = root ? heightIn(root, localOf(p.pane), whole, gap) : null;
  return height === null ? null : height - edge;
}

async function readTabs(on) {
  const req = { jsonrpc: "2.0", id: 1, method: "doc.get", params: { name: "herdr-app", ...(on && { on }) } };
  const r = await exec("sh", ["-c", 'PATH="$HOME/.local/bin:$PATH"; printf "%s\\n" "$1" | hc connect', "sh", JSON.stringify(req)], { timeout: 20000 });
  for (const line of r.stdout.split("\n")) {
    if (!line.includes('"result"')) continue;
    const { spaces = [] } = JSON.parse(line).result.value ?? {};
    return Object.fromEntries(spaces.flatMap((s) => s.tabs ?? []).map((t) => [t.id, t.root]));
  }
  return null;
}

// Reads the splits again when the tab's panes or this one's rows have changed, once more a moment
// later (a drag is written when it ends), and every few seconds beside other panes.
export function keepSplits(now, view, p, rows) {
  if (alone(now, p)) return;
  const on = machineOf(p.tab);
  const t = (trees[on ?? ""] ??= { tabs: {}, at: 0, reading: false });
  const splits = `${now.panes.filter((q) => q.tab === p.tab).map((q) => q.pane)} ${rows} ${area.height}`;
  if (splits !== view.splits) {
    view.splits = splits;
    view.splitsAgain = Date.now() + 500;
    t.at = 0;
  } else if (view.splitsAgain && Date.now() > view.splitsAgain) {
    view.splitsAgain = 0;
    t.at = 0;
  }
  if (t.reading || Date.now() - t.at < 4000) return;
  t.reading = true;
  t.at = Date.now();
  readTabs(on).then((tabs) => { if (tabs) t.tabs = tabs; }).catch(() => {}).finally(() => { t.reading = false; });
}

// shared("chat.hold") says which terminals are up although the chat view is on, by address:
// { screen } for a command with a screen of its own (until that closes), { turn } for a message with images
// that went back into Claude's prompt (until Claude's next turn), { asked } for a request
// the chat couldn't read (until it's answered), {} by the chat's Terminal button (until cmd-i).
export const holdOf = (address) => shared("chat.hold")?.[address] ?? null;

export function hold(address, how) {
  const { [address]: _, ...rest } = shared("chat.hold") ?? {};
  setShared("chat.hold", how ? { ...rest, [address]: how } : rest);
}
