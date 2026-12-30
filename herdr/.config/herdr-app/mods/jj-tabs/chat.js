// The chat view's switch (jj-chat), here since this block is always shown and a hidden copy gets no
// commands: while shared("chat.on") the layout's main-stack shows the chat instead of the terminals
// whenever the shown tab's focused pane is a Claude agent, shared("chat.terminal"). The terminal is up
// anyway while Claude asks something only it can show, and while shared("chat.hold") names it: a
// command with a screen of its own was sent (until Claude's next turn), or a request the chat
// couldn't read (`asked`, until it's answered).

import { agents, focused, layout, notify, panes, run, setShared, shared, terminals } from "herdr";

const isClaude = (a) => a?.app === "claude-code" || a?.program?.key === "claude";
const ASKS = /^approve (?:AskUserQuestion|ExitPlanMode)\b/;

function stackIn(node) {
  if (node?.id === "main-stack") return node;
  for (const child of node?.children ?? []) {
    const found = stackIn(child);
    if (found) return found;
  }
  return null;
}

export const chatUp = () => stackIn(layout())?.active === "chat";

// focused().agent is any agent when the focused pane has none, so it's the pane's own terminal that counts.
function shownClaude() {
  const f = focused();
  const address = f?.shown ?? panes().find((p) => p.pane === f?.pane)?.terminal;
  const agent = address && agents().find((a) => a.address === address);
  return isClaude(agent) ? agent : null;
}

function heldBy(agent) {
  const t = terminals().find((x) => x.address === agent.address);
  const blocked = agent.status === "blocked";
  if (blocked && (t?.report?.kind === "question" || ASKS.test(t?.report?.msg ?? ""))) return "asks";
  const hold = shared("chat.hold");
  if (hold?.address !== agent.address) return null;
  if (hold.asked ? blocked : !(agent.status === "working" && t?.turn !== hold.turn)) return hold.asked ? "asks" : "screen";
  setShared("chat.hold", null);
  return null;
}

export function syncChat(view) {
  const stack = stackIn(layout());
  if (!stack) return;
  const agent = shared("chat.on") ? shownClaude() : null;
  const want = agent && !heldBy(agent) ? "chat" : "main";
  if (want === "chat" && shared("chat.terminal") !== agent.address) setShared("chat.terminal", agent.address);
  if ((stack.active ?? "main") === want || (view.flip?.want === want && Date.now() < view.flip.until)) return;
  view.flip = { want, until: Date.now() + 500 };
  run("layout.select", { stack: "main-stack", child: want });
}

export function toggleChat(view) {
  const on = Boolean(shared("chat.on"));
  const agent = shownClaude();
  const held = on && agent ? heldBy(agent) : null;
  if (held === "asks") return notify({ title: "Claude is asking in the terminal", body: "The chat is back once you've answered.", level: "info" });
  if (held) setShared("chat.hold", null);
  else setShared("chat.on", !on);
  if (!agent) notify({ title: on ? "Chat view off" : "Chat view on", body: on ? "Claude's tabs show the terminal." : "Claude's tabs show as a chat.", level: "info" });
  view.flip = null;
  syncChat(view);
}

// pane.go finds nothing while the terminals are hidden: the pane before or after in the tab instead.
export function paneBeside(direction) {
  const f = focused();
  const order = panes().filter((p) => p.tab === f?.tab);
  const at = order.findIndex((p) => p.pane === f?.pane);
  return at === -1 ? null : order[at + (direction === "left" || direction === "up" ? -1 : 1)]?.pane ?? null;
}
