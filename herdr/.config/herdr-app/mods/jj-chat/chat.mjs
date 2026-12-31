// A Claude Code session's conversation for the chat view (main.js), a piece at a time: transcripts
// run to tens of MB, so it's read from the end back to a prompt, then only what's added.
// `node chat.mjs '<json>'`, or its source through `node --input-type=module -e "$src" '<json>'`:
//   { sid, path? }                     its end: the last prompts and what followed them
//   { sid, path, from }                what was written since byte `from`
//   { sid, path, before }              the piece ending at byte `before` ("Show earlier")
//   { …, from, wait, terminal, live? } waits up to `wait` ms for more of it, or (with live) for the
//                                      reply being written (live.json) to be newer than `live`
// `was` with any of them is the session it goes on from (moved to the background), read while it has no
// transcript of its own, which it gets once something is said in it.
// `images` with any of them is the folder to write the images to, or true for LIVE/images: a prompt or
// result then has `images`, { file, w, h } each.
// Prints { path, start, offset, items, live } or { error }: items in order, { k: "prompt" | "text" |
// "note", id, at, text }, { k: "tool", id, at, name, what, input } and { k: "result", id, … } for
// the tool call with that id. live is what the herdr-status Claude Code mod says of the reply being
// written; it writes it only while `want` beside it is fresh, which waiting here keeps so.
// prompt(), SKIP and what() are jj-sessions/peek.mjs's, uncapped: change both (and jj-spaces/latest.mjs).

import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

const ROOT = join(homedir(), ".claude", "projects");
const LIVE = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "herdr-chat");
const PIECE = 512 * 1024;
const MOST = 24 * 1024 * 1024;
const PROMPTS = 6;
const TEXT = 40_000;
const OUTPUT = 6_000;
const LINES = 400;
const SCREEN = 24_000;
const SKIP = /^(?:<(?:task-notification|local-command-stdout|local-command-stderr|local-command-caveat|bash-stdout|bash-stderr)[\s>]|\[Request interrupted)/;

const cap = (text, n) => (text.length > n ? `${text.slice(0, n)}…` : text);
// A command's output keeps its end too, where the error usually is.
const ends = (text, n) => (text.length > n ? `${text.slice(0, n / 3)}\n… ${text.length - n} characters …\n${text.slice(-(n * 2) / 3)}` : text);
const plain = (text) => String(text ?? "").replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\s+$/, "");
// A command's output as the terminal drew it, its colors kept.
const colored = (text) => cap(String(text ?? "").replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[A-Za-ln-z]/g, "").replace(/^\n+|\s+$/g, ""), SCREEN);
// Claude Code wraps a pasted text in tags, as it does a longer one the chat view sends.
const unpaste = (text) => text.replace(/\n*<pasted_content id="([^"]*)">\n?([\s\S]*?)\n?<\/pasted_content id="\1">\n*/g, "\n\n$2\n\n");
const tag = (text, name) => text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim() ?? null;
const atOf = (r) => (Date.parse(r.timestamp ?? "") || 0) / 1000;

function find(id) {
  let path = null;
  let newest = 0;
  for (const d of readdirSync(ROOT, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const p = join(ROOT, d.name, `${id}.jsonl`);
    try {
      const st = statSync(p);
      if (st.mtimeMs > newest) [path, newest] = [p, st.mtimeMs];
    } catch {}
  }
  return path;
}

function typed(content) {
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
  return out.length ? cap(out.join("\n\n"), TEXT) : null;
}

// What you typed in a record: a prompt, or one queued while Claude worked, which it reads mid-turn.
function prompt(r) {
  if (r.type === "user") return r.isMeta || r.isCompactSummary ? null : typed(r.message?.content);
  if (r.type === "attachment" && r.attachment?.type === "queued_command") return typed(r.attachment.prompt);
  return null;
}

function what(name, input = {}) {
  const line = (s) => String(s ?? "").split("\n")[0].slice(0, 140);
  if (name === "Bash") return line(input.description || input.command);
  if (input.file_path || input.notebook_path) return basename(input.file_path || input.notebook_path);
  if (name === "Grep" || name === "Glob") return line(input.pattern);
  if (name === "WebFetch") return line(input.url);
  if (name === "WebSearch") return line(input.query);
  if (name === "Skill") return line(input.skill);
  return line(input.description ?? "");
}

// What an expanded call shows of its input: a command, an edit until its result has the patch, else its fields.
function inputOf(name, input = {}) {
  if (name === "Bash") return { command: cap(String(input.command ?? ""), OUTPUT) };
  if (name === "Edit") return { file: input.file_path, old: cap(String(input.old_string ?? ""), OUTPUT), new: cap(String(input.new_string ?? ""), OUTPUT) };
  if (name === "Write") return { file: input.file_path, new: cap(String(input.content ?? ""), OUTPUT) };
  if (input.file_path) return { file: input.file_path };
  const text = JSON.stringify(input, null, 2);
  return text === "{}" ? {} : { json: cap(text, OUTPUT) };
}

// An image's width and height, from its first bytes.
function sizeOf(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString("latin1", 0, 3) === "GIF") return [b.readUInt16LE(6), b.readUInt16LE(8)];
  if (b.toString("latin1", 8, 12) === "WEBP") {
    const kind = b.toString("latin1", 12, 16);
    if (kind === "VP8X") return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (kind === "VP8 ") return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (kind === "VP8L") return [1 + (b.readUInt32LE(21) & 0x3fff), 1 + ((b.readUInt32LE(21) >>> 14) & 0x3fff)];
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < b.length; at += 2 + b.readUInt16BE(at + 2)) {
    if (b[at] !== 0xff) return null;
    if (b[at + 1] >= 0xc0 && b[at + 1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(b[at + 1])) return [b.readUInt16BE(at + 7), b.readUInt16BE(at + 5)];
  }
  return null;
}

// The images in a message as files, { file, w, h }, named by their content (images.js draws them).
let imagesIn = null;
let swept = false;
function imagesOf(content) {
  if (!imagesIn || !Array.isArray(content)) return [];
  return content.filter((b) => b?.type === "image" && b.source?.data).flatMap(({ source }) => {
    try {
      const bytes = Buffer.from(source.data, "base64");
      const [w, h] = sizeOf(bytes);
      if (!w || !h) return [];
      const file = `${createHash("sha1").update(bytes).digest("hex").slice(0, 20)}.${/^image\/(\w+)/.exec(source.media_type)?.[1] ?? "png"}`;
      const path = join(imagesIn, file);
      const at = stamp(path);
      if (!at) {
        mkdirSync(imagesIn, { recursive: true, mode: 0o700 });
        writeFileSync(`${path}.${process.pid}`, bytes, { mode: 0o600 });
        renameSync(`${path}.${process.pid}`, path);
        sweepImages();
      } else if (Date.now() - at > 86_400_000) utimesSync(path, new Date(), new Date());
      return [{ file, w, h }];
    } catch {
      return [];
    }
  });
}

// Those no conversation read has had for a week.
function sweepImages() {
  if (swept) return;
  swept = true;
  for (const dir of [imagesIn, join(imagesIn, "small")]) {
    if (!stamp(dir)) continue;
    for (const name of readdirSync(dir)) {
      const original = stamp(join(imagesIn, name)) || stamp(join(dir, name));
      if (/\.\w+$/.test(name) && Date.now() - original > 7 * 86_400_000) rmSync(join(dir, name), { force: true });
    }
  }
}

const textOf = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((b) => (b?.type === "text" ? b.text : b?.type === "image" ? "[image]" : "")).filter(Boolean).join("\n") : "");

function resultOf(b, r) {
  const t = r.toolUseResult;
  const images = imagesOf(b.content);
  const out = { k: "result", id: b.tool_use_id, at: atOf(r), ...(images.length && { images }) };
  if (b.is_error) return { ...out, error: ends(plain(textOf(b.content).replace(/<\/?tool_use_error>/g, "")), OUTPUT) };
  if (Array.isArray(t?.structuredPatch) && t.structuredPatch.length) {
    let left = LINES;
    const patch = [];
    for (const h of t.structuredPatch) {
      if (left <= 0) break;
      patch.push({ at: h.newStart, was: h.oldStart, lines: h.lines.slice(0, left).map((l) => cap(l, 500)) });
      left -= h.lines.length;
    }
    return { ...out, patch, ...(left < 0 && { more: -left }) };
  }
  if (typeof t?.stdout === "string") return { ...out, out: ends(plain([t.stdout, t.stderr].filter(Boolean).join("\n")), OUTPUT) };
  if (t?.file && typeof t.file.numLines === "number") return { ...out, out: `${t.file.numLines} line${t.file.numLines === 1 ? "" : "s"}` };
  // Beside an image Claude Code says where it's from and its size.
  if (images.length) return { ...out, out: ends(plain(textOf(b.content.filter((x) => x?.type !== "image")).replace(/<system-reminder>[\s\S]*?<\/system-reminder>|^\[Image: [^\n]*\]$/gm, "")).trim(), OUTPUT) };
  return { ...out, out: ends(plain(textOf(b.content).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")), OUTPUT) };
}

const WORTH = ['"type":"user"', '"type":"assistant"', '"queued_command"', '"local_command"', '"compact_boundary"'];

function parse(line) {
  if (!WORTH.some((w) => line.includes(w))) return null;
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

// What a slash command printed.
function printed(text, id, at) {
  const said = tag(text, "local-command-stdout") || tag(text, "local-command-stderr");
  if (!said || said === "(no content)") return [];
  return /\x1b\[[0-9;]*m/.test(said) && said.includes("\n") ? [{ k: "screen", id, at, text: colored(said) }] : [{ k: "note", id, at, text: ends(plain(said), OUTPUT) }];
}

function itemsOf(r) {
  if (!r || r.isSidechain) return [];
  const at = atOf(r);
  const id = r.uuid ?? `${at}`;
  if (r.type === "system") {
    if (r.subtype === "compact_boundary") return [{ k: "note", id, at, text: "Conversation compacted" }];
    if (r.subtype !== "local_command" || r.isMeta) return [];
    // The herdr-status mod names sessions with /rename: its output says so.
    const ran = typed(r.content ?? "");
    if (ran) return /^\/rename\b/.test(ran) ? [] : [{ k: "prompt", id, at, text: ran }];
    return printed(r.content ?? "", id, at);
  }
  const text = prompt(r);
  if (text) {
    const images = imagesOf(r.message?.content ?? r.attachment?.prompt);
    return [{ k: "prompt", id, at, ...(images.length ? { text: text.split("\n\n").filter((s) => s !== "[image]").join("\n\n"), images } : { text }) }];
  }
  if (r.type === "user" && !r.isMeta && typeof r.message?.content === "string") return printed(r.message.content, id, at);
  const blocks = Array.isArray(r.message?.content) ? r.message.content : [];
  if (r.type === "user") {
    if (blocks.some((b) => b?.type === "text" && b.text?.startsWith("[Request interrupted"))) return [{ k: "note", id, at, text: "Interrupted" }];
    return blocks.filter((b) => b?.type === "tool_result").map((b) => resultOf(b, r));
  }
  if (r.type !== "assistant") return [];
  return blocks.flatMap((b, i) => {
    if (b?.type === "text" && b.text?.trim()) return [{ k: "text", id: `${id}-${i}`, at, text: cap(b.text.trim(), TEXT) }];
    if (b?.type === "tool_use") return [{ k: "tool", id: b.id, at, name: b.name ?? "?", what: what(b.name, b.input), input: inputOf(b.name, b.input) }];
    return [];
  });
}

function bytes(path, from, to) {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(Math.max(0, to - from));
    let got = 0;
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, from + got);
      if (!n) break;
      got += n;
    }
    return buf.subarray(0, got);
  } finally {
    closeSync(fd);
  }
}

// The whole lines of bytes from..to, each with where it starts; `offset` is after the last one, so
// a record still being written is left for the next read.
function linesIn(path, from, to, skipFirst = false) {
  const buf = bytes(path, from, to);
  const lines = [];
  let at = skipFirst ? buf.indexOf(10) + 1 : 0;
  if (skipFirst && at === 0) return { lines, offset: from };
  for (let end = buf.indexOf(10, at); end !== -1; end = buf.indexOf(10, at)) {
    if (end > at) lines.push({ at: from + at, text: buf.toString("utf8", at, end) });
    at = end + 1;
  }
  return { lines, offset: from + at };
}

// The last PROMPTS prompts before byte `to` and what followed them, reading twice as far back each
// time until they turn up (at MOST bytes it settles for what it has).
function back(path, to) {
  for (let size = PIECE; ; size *= 2) {
    const from = Math.max(0, to - size);
    const { lines, offset } = linesIn(path, from, to, from > 0);
    const read = lines.map((l) => ({ at: l.at, r: parse(l.text) })).filter((x) => x.r);
    const asked = read.filter((x) => !x.r.isSidechain && prompt(x.r));
    const enough = asked.length >= PROMPTS;
    if (!enough && from > 0 && size < MOST) continue;
    const start = enough ? asked[asked.length - PROMPTS].at : from === 0 ? 0 : (asked[0]?.at ?? lines[0]?.at ?? from);
    return { start, offset, items: read.filter((x) => x.at >= start).flatMap((x) => itemsOf(x.r)) };
  }
}

function since(path, from) {
  const size = statSync(path).size;
  // Rewritten shorter: from the end again.
  if (size < from) return { ...back(path, size), again: true };
  const { lines, offset } = linesIn(path, from, size);
  return { offset, items: lines.flatMap((l) => itemsOf(parse(l.text))) };
}

// What "/" offers in a terminal's session, from the herdr-status Claude Code mod (commands.ts). For a
// Claude without it, the newest list another one here has, rather one in the same folder.
function commandsFor(terminal, cwd) {
  const list = (name) => {
    try {
      const path = join(LIVE, name, "commands.json");
      return { ...JSON.parse(readFileSync(path, "utf8")), at: stamp(path) };
    } catch {
      return null;
    }
  };
  const own = list(terminal);
  if (own) return own.commands;
  if (!stamp(LIVE)) return [];
  const others = readdirSync(LIVE).map(list).filter(Boolean);
  return others.sort((a, b) => (b.cwd === cwd) - (a.cwd === cwd) || b.at - a.at)[0]?.commands ?? [];
}

// The folders of terminals nobody has looked at for a day, or for a month where a session's commands are.
function sweep() {
  for (const name of readdirSync(LIVE)) {
    if (name === "images") continue;
    const days = stamp(join(LIVE, name, "commands.json")) ? 30 : 1;
    if (/^\w+$/.test(name) && Date.now() - Math.max(stamp(join(LIVE, name, "want")), stamp(join(LIVE, name))) > days * 86_400_000) rmSync(join(LIVE, name), { recursive: true, force: true });
  }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const stamp = (path) => {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
};

async function main() {
  const ask = JSON.parse(process.argv.at(-1));
  if (ask.commands) return { commands: /^\w+$/.test(ask.terminal ?? "") ? commandsFor(ask.terminal, ask.cwd) : [] };
  if (!/^[\w-]+$/.test(ask.sid ?? "")) return { error: "No session." };
  if (ask.images) imagesIn = typeof ask.images === "string" ? ask.images : join(LIVE, "images");
  const own = ask.path && basename(ask.path) === `${ask.sid}.jsonl` && stamp(ask.path) ? ask.path : find(ask.sid);
  let path = own || (/^[\w-]+$/.test(ask.was ?? "") ? find(ask.was) : null);
  // A session has no transcript until its first prompt.
  if (!path) {
    if (ask.wait) await sleep(Math.min(ask.wait, 1000));
    return { path: null, start: 0, offset: 0, items: [], live: null };
  }
  const next = own ? null : join(dirname(path), `${ask.sid}.jsonl`);
  const dir = ask.terminal && /^\w+$/.test(ask.terminal) ? join(LIVE, ask.terminal) : null;
  const livePath = dir && join(dir, "live.json");
  if (ask.wait) {
    const until = Date.now() + ask.wait;
    let wanted = 0;
    while (Date.now() < until) {
      if (dir && Date.now() - wanted > 5000) {
        wanted = Date.now();
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "want"), "");
        sweep();
      }
      if ((next && stamp(next)) || statSync(path).size !== ask.from || (ask.live != null && livePath && stamp(livePath) > ask.live)) break;
      await sleep(80);
    }
  }
  if (next && stamp(next)) path = next;
  const size = statSync(path).size;
  const other = ask.from != null && ask.path && ask.path !== path;
  const read = ask.before != null ? back(path, Math.min(ask.before, size)) : ask.from != null && !other ? since(path, ask.from) : { ...back(path, size), ...(other && { again: true }) };
  let live = null;
  if (livePath && ask.before == null) {
    try {
      const at = stamp(livePath);
      const said = JSON.parse(readFileSync(livePath, "utf8"));
      if (said.sid === ask.sid) live = { ...said, stamp: at };
      else live = { stamp: at };
    } catch {}
  }
  return { path, ...read, live };
}

process.stdout.write(JSON.stringify(await main().catch((e) => ({ error: String(e?.message ?? e) }))));
