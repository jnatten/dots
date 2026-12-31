// The last prompt you typed in each of this machine's Claude Code sessions and Claude's latest
// reply after it, for the exposé (expose.js): { [entry]: { id, prompt, reply, at } }, at in
// seconds. An entry is a session id, or pid:<n> for a terminal's foreground process: its
// ~/.claude/sessions/<pid>.json, else a child's (a shell that launched Claude).
// `node --input-type=module -e "$src" <entry>...`. prompt() and SKIP are a copy of
// jj-sessions/peek.mjs's, as are jj-chat/chat.mjs's: change all.

import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const ROOT = join(homedir(), ".claude", "projects");
const SESSIONS = join(homedir(), ".claude", "sessions");
const TAIL = 256 * 1024;
const PROMPT_CAP = 300;
const REPLY_CAP = 800;
const SKIP = /^(?:<(?:task-notification|local-command-stdout|local-command-stderr|local-command-caveat|bash-stdout|bash-stderr)[\s>]|\[Request interrupted)/;

const cap = (text, n) => (text.length > n ? `${text.slice(0, n)}…` : text);
// Claude Code wraps a pasted text in tags, as it does a longer one the chat view sends.
const unpaste = (text) => text.replace(/\n*<pasted_content id="([^"]*)">\n?([\s\S]*?)\n?<\/pasted_content id="\1">\n*/g, "\n\n$2\n\n");
const tag = (text, name) => text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim() ?? null;
const atOf = (r) => Math.floor((Date.parse(r.timestamp ?? "") || 0) / 1000);

function prompt(r) {
  const content = r.message?.content;
  const blocks = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
  if (blocks.some((b) => b?.type === "tool_result")) return null;
  const out = [];
  for (const b of blocks) {
    if (b?.type === "image") out.push("[image]");
    if (b?.type !== "text") continue;
    const text = unpaste((b.text ?? "").replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")).trim();
    if (!text || SKIP.test(text)) continue;
    const command = tag(text, "command-name");
    const bash = tag(text, "bash-input");
    if (command) out.push([command.startsWith("/") ? command : `/${command}`, tag(text, "command-args")].filter(Boolean).join(" "));
    else if (bash) out.push(`! ${bash}`);
    else out.push(text);
  }
  return out.length ? out.join("\n\n") : null;
}

let dirs = null;
function find(id) {
  dirs ??= readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  let path = null;
  let newest = 0;
  for (const d of dirs) {
    const p = join(ROOT, d, `${id}.jsonl`);
    try {
      const st = statSync(p);
      if (st.mtimeMs > newest) [path, newest] = [p, st.mtimeMs];
    } catch {}
  }
  return path;
}

function sessionOf(pid) {
  const read = (p) => {
    try {
      return JSON.parse(readFileSync(join(SESSIONS, `${p}.json`), "utf8"))?.sessionId ?? null;
    } catch {
      return null;
    }
  };
  const own = read(pid);
  if (own) return own;
  let kids = [];
  try {
    kids = execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" }).split(/\s+/).filter(Boolean);
  } catch {}
  for (const k of kids) {
    const id = read(k);
    if (id) return id;
  }
  return null;
}

// The file's last `bytes`, whole lines only (all of it when that's more than it has).
function tail(path, bytes) {
  const size = statSync(path).size;
  const from = Math.max(0, size - bytes);
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(size - from);
    readSync(fd, buf, 0, buf.length, from);
    const lines = buf.toString("utf8").split("\n");
    return { lines: from > 0 ? lines.slice(1) : lines, whole: from === 0 };
  } finally {
    closeSync(fd);
  }
}

// The main thread's last prompt and the last thing Claude wrote after it, read from the end,
// twice as far back each time until a prompt turns up.
function latest(path) {
  for (let bytes = TAIL; ; bytes *= 2) {
    const { lines, whole } = tail(path, bytes);
    let last = null;
    let reply = null;
    let at = 0;
    for (const line of lines) {
      if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
      let r;
      try {
        r = JSON.parse(line);
      } catch {
        continue;
      }
      if ((r.type !== "user" && r.type !== "assistant") || r.isSidechain || r.isMeta || r.isCompactSummary) continue;
      if (r.type === "user") {
        const text = prompt(r);
        if (!text) continue;
        last = { prompt: text, at: atOf(r) };
        reply = null;
        continue;
      }
      for (const b of Array.isArray(r.message?.content) ? r.message.content : []) {
        if (b?.type === "text" && b.text?.trim()) {
          reply = b.text.trim();
          at = atOf(r);
        }
      }
    }
    if (last || whole) return { prompt: last ? cap(last.prompt, PROMPT_CAP) : null, reply: reply ? cap(reply, REPLY_CAP) : null, at: at || last?.at || 0 };
  }
}

const out = {};
for (const entry of process.argv.slice(process.argv[1]?.endsWith(".mjs") ? 2 : 1)) {
  try {
    const id = entry.startsWith("pid:") ? sessionOf(entry.slice(4)) : entry;
    const path = id && /^[\w-]+$/.test(id) ? find(id) : null;
    if (path) out[entry] = { id, ...latest(path) };
  } catch {}
}
process.stdout.write(JSON.stringify(out));
