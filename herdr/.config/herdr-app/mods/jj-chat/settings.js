// How the chat view shows a session, shared("jj-chat"), set in the sliders dialog's Chat tab
// (jj-spacing/chat-tab.js has a copy of DEFAULTS): only what differs is kept.

import { shared } from "herdr";

const DEFAULTS = { edits: "folded", commands: "folded", tools: "folded", images: "shown", width: 760, size: 14 };

export const chatSettings = () => ({ ...DEFAULTS, ...(shared("jj-chat") ?? {}) });

const EDITS = new Set(["Edit", "Write", "NotebookEdit"]);
export const opensAs = (name, cfg) => (EDITS.has(name) ? cfg.edits : name === "Bash" ? cfg.commands : cfg.tools) === "open";
