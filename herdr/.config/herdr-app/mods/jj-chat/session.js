// The Claude session a terminal runs, and reading its conversation (chat.mjs) where it runs.
// sessionIn and script are copies of jj-sessions/sessions.js's.

import { imageDir } from "./images.js";
import { appHome, exec, home, readTextFile, shared } from "herdr";

export function sessionIn(t) {
  if (t?.state !== "live") return null;
  const s = shared("claude.sessions")?.[t.address];
  if (s !== undefined) return s;
  const sid = t.labels?.["claude.session"];
  return sid ? { sid, cwd: t.labels["claude.cwd"] ?? "" } : null;
}

export const machineOf = (address) => (address.includes("/") ? address.slice(0, address.indexOf("/")) : null);
export const localOf = (address) => address.slice(address.indexOf("/") + 1);
export const tilde = (path, on) => (on ? path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~") : path === home() || path.startsWith(`${home()}/`) ? `~${path.slice(home().length)}` : path);

let node = null;
const nodejs = async () => (node ??= (await exec("sh", ["-lc", "command -v node"])).stdout.trim() || "node");

export async function readChat(ask, on) {
  const path = `${appHome()}/mods/jj-chat/chat.mjs`;
  const asked = JSON.stringify({ ...ask, images: on ? true : imageDir() });
  const options = { timeout: (ask.wait ?? 0) + 30000 };
  const r = on
    ? await exec("sh", ["-lc", 'exec node --input-type=module -e "$1" "$2"', "sh", await readTextFile(path), asked], { on, ...options })
    : await exec(await nodejs(), [path, asked], options);
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "Couldn't read the conversation.");
  const data = JSON.parse(r.stdout);
  if (data.error) throw new Error(data.error);
  return data;
}

// hc without HC_TERMINAL_ID, which Herdr has when it was opened from a terminal: hc would head the
// message as one from the agent there. "" or what went wrong.
export async function hcAs(args, timeout = 90000) {
  const r = await exec("sh", ["-c", 'unset HC_TERMINAL_ID; PATH="$HOME/.local/bin:$PATH"; exec hc "$@"', "sh", ...args], { timeout });
  if (r.code === 0) return "";
  const said = (r.stderr || r.stdout).trim().split("\n").pop();
  try {
    const { message, hint } = JSON.parse(said).error;
    return message || hint;
  } catch {
    return said || `hc: exit ${r.code}`;
  }
}
