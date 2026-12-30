// The chat view's switch (cmd-i), here since every pane has its own copy of jj-chat and each would get
// the command. shared("chat.on") shows every Claude pane as a chat; shared("chat.hold") has those whose
// terminal is up anyway (jj-chat/place.js), which cmd-i on one ends.

import { agents, focused, layout, notify, panes, setShared, shared, terminals } from "herdr";

const isClaude = (a) => a?.app === "claude-code" || a?.program?.key === "claude";
const ASKS = /^approve (?:AskUserQuestion|ExitPlanMode)\b/;

const frameIn = (node) => node?.content?.pane ?? (node?.children ?? []).map(frameIn).find(Boolean);

export function toggleChat() {
  const on = Boolean(shared("chat.on"));
  if (!on && frameIn(layout())?.header?.content?.mod !== "jj-chat") {
    return notify({ title: "The chat view needs the pane title bars off", body: "Turn them off in the sliders' Spacing tab.", level: "info" });
  }
  // focused().agent is any agent when the focused pane has none, so it's the pane's own terminal that counts.
  const f = focused();
  const address = f?.shown ?? panes().find((p) => p.pane === f?.pane)?.terminal;
  const agent = agents().find((a) => a.address === address && isClaude(a));
  if (on && agent) {
    const { [address]: held, ...rest } = shared("chat.hold") ?? {};
    const report = terminals().find((t) => t.address === address)?.report;
    if (agent.status === "blocked" && (held?.asked || report?.kind === "question" || ASKS.test(report?.msg ?? ""))) {
      return notify({ title: "Claude is asking in the terminal", body: "The chat is back once you've answered.", level: "info" });
    }
    if (held) return setShared("chat.hold", rest);
  }
  setShared("chat.hold", {});
  setShared("chat.on", !on);
  const tab = f?.tab;
  if (!agents().some((a) => a.tab === tab && isClaude(a))) notify({ title: on ? "Chat view off" : "Chat view on", body: on ? "Claude's panes show the terminal." : "Claude's panes show as a chat.", level: "info" });
}
