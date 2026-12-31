// Full-text search of this machine's Claude Code transcripts, for the session search (main.js):
// a SQLite FTS5 index in ~/.cache/herdr-jj-sessions.db, one row per message, who wrote it and
// its kind, which ranks it: its title (kind 0), the opening (1: the first prompt and Claude's first
// reply), your prompts (2), Claude's replies (3), its tool calls (4) and their output (5), the
// last two capped. Sidechains, meta records, system reminders and compact summaries are left out.
//   node search.mjs index                 adds what was written since the last run
//   node search.mjs query <text>          { hits: [{ id, kind, who, seq, at, r, n, snip, marks }], pending, total }
//   node search.mjs context <id> <seq> <text>   { rows: [{ kind, who, seq, at, text, marks }] } around a hit
// Each word is a prefix; a hit is a message with every word. A session's best hit is its lowest
// kind, then its best bm25 (r); n is how many of its messages match. marks are [start, end)
// ranges of the words in snip or text. Also run through `node --input-type=module -e "$src"`.

import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

const ROOT = join(homedir(), ".claude", "projects");
const DB = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "herdr-jj-sessions.db");
const VERSION = 2;
const CHUNK = 4 << 20;
const CAP = 4096;
const LIMIT = 100;
const SHOWN = 6000;
const [TITLE, OPENING, PROMPT, REPLY, TOOL, OUTPUT] = [0, 1, 2, 3, 4, 5];
const SKIP = /^(?:<(?:task-notification|local-command-stdout|local-command-stderr|local-command-caveat|bash-stdout|bash-stderr)[\s>]|\[Request interrupted)/;

const out = (value) => process.stdout.write(JSON.stringify(value));
const cap = (text, n = CAP) => (text.length > n ? `${text.slice(0, n)}…` : text);
// Claude Code wraps a pasted text in tags, as it does a longer one the chat view sends.
const unpaste = (text) => text.replace(/\n*<pasted_content id="([^"]*)">\n?([\s\S]*?)\n?<\/pasted_content id="\1">\n*/g, "\n\n$2\n\n");
const tag = (text, name) => text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim() ?? null;
const atOf = (r) => Math.floor((Date.parse(r.timestamp ?? "") || 0) / 1000);

let sqlite;
try {
  sqlite = await import("node:sqlite");
} catch {
  out({ error: `Node ${process.version} has no node:sqlite (22.13 or newer has).` });
  process.exit(0);
}

function open() {
  mkdirSync(dirname(DB), { recursive: true });
  const db = new sqlite.DatabaseSync(DB);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 30000;");
  if (db.prepare("PRAGMA user_version").get().user_version !== VERSION) {
    db.exec(`
      DROP TABLE IF EXISTS fts; DROP TABLE IF EXISTS m; DROP TABLE IF EXISTS files;
      CREATE TABLE files(id INTEGER PRIMARY KEY, path TEXT UNIQUE, sid TEXT, size INT, mtime REAL, offset INT,
        seq INT, prompts INT, replies INT, first TEXT, named TEXT, ai TEXT, title TEXT);
      CREATE TABLE m(rowid INTEGER PRIMARY KEY, file INT, sid TEXT, seq INT, kind INT, who TEXT, at INT, text TEXT);
      CREATE INDEX m_sid ON m(sid, seq);
      CREATE INDEX m_file ON m(file);
      CREATE VIRTUAL TABLE fts USING fts5(text, content='m', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');
      CREATE TRIGGER m_ai AFTER INSERT ON m BEGIN INSERT INTO fts(rowid, text) VALUES (new.rowid, new.text); END;
      CREATE TRIGGER m_ad AFTER DELETE ON m BEGIN INSERT INTO fts(fts, rowid, text) VALUES ('delete', old.rowid, old.text); END;
      PRAGMA user_version = ${VERSION};
    `);
  }
  return db;
}

// What you typed in a user record, as peek.mjs reads it: a slash command as `/name args`, a !
// command as `! cmd`, without system reminders; null for what Claude Code wrote there itself.
function prompt(blocks) {
  const said = [];
  for (const b of blocks) {
    if (b?.type !== "text") continue;
    const text = unpaste((b.text ?? "").replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")).trim();
    if (!text || SKIP.test(text)) continue;
    const command = tag(text, "command-name");
    const bash = tag(text, "bash-input");
    if (command) said.push([command.startsWith("/") ? command : `/${command}`, tag(text, "command-args")].filter(Boolean).join(" "));
    else if (bash) said.push(`! ${bash}`);
    else if (!text.startsWith("<")) said.push(text);
  }
  return said.length ? said.join("\n\n") : null;
}

// A tool call as text: its name, then its input's strings (a command, a path, a pattern, what
// was written), one level deep.
function call(b) {
  const strings = [];
  const walk = (v, depth) => {
    if (typeof v === "string") strings.push(v);
    else if (v && typeof v === "object" && depth < 2) for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(b.input ?? {}, 0);
  return cap([b.name ?? "", ...strings].join("\n"));
}

function result(b) {
  const c = b.content;
  const text = typeof c === "string" ? c : Array.isArray(c) ? c.filter((x) => x?.type === "text").map((x) => x.text ?? "").join("\n") : "";
  return text.trim() ? cap(text.trim()) : null;
}

// Reads `path` from its stored offset, a transaction of its own, so a run cut short keeps the
// files it finished and two runs at once don't both add the same lines.
function indexFile(db, path, st, q) {
  db.exec("BEGIN IMMEDIATE");
  try {
    let f = q.file.get(path);
    if (f && f.size === st.size && f.mtime === st.mtimeMs) return db.exec("COMMIT");
    if (f && st.size < f.offset) {
      q.dropRows.run(f.id);
      q.dropFile.run(f.id);
      f = null;
    }
    if (!f) {
      q.addFile.run(path, basename(path, ".jsonl"));
      f = q.file.get(path);
      f.offset = 0;
    }
    const s = { ...f };
    const add = (kind, who, at, text) => q.addRow.run(f.id, f.sid, s.seq++, kind, who, at, text);
    const record = (r) => {
      if (r.type === "custom-title" && (r.customTitle || "").trim()) s.named = r.customTitle.trim();
      else if (r.type === "ai-title" && (r.aiTitle || "").trim()) s.ai = r.aiTitle.trim();
      if ((r.type !== "user" && r.type !== "assistant") || r.isSidechain || r.isMeta || r.isCompactSummary) return;
      const at = atOf(r);
      const c = r.message?.content;
      const blocks = typeof c === "string" ? [{ type: "text", text: c }] : Array.isArray(c) ? c : [];
      if (r.type === "user") {
        const results = blocks.filter((b) => b?.type === "tool_result");
        for (const b of results) {
          const text = result(b);
          if (text) add(OUTPUT, "output", at, text);
        }
        if (results.length) return;
        const text = prompt(blocks);
        if (!text) return;
        s.first ||= text.split(/\s+/).filter(Boolean).join(" ").slice(0, 300);
        add(s.prompts++ ? PROMPT : OPENING, "you", at, cap(text, 4 * CAP));
        return;
      }
      for (const b of blocks) {
        if (b?.type === "text" && b.text?.trim()) add(s.prompts && !s.replies++ ? OPENING : REPLY, "claude", at, cap(b.text.trim(), 4 * CAP));
        else if (b?.type === "tool_use") add(TOOL, "tool", at, call(b));
      }
    };
    const fd = openSync(path, "r");
    let at = f.offset;
    let rest = Buffer.alloc(0);
    try {
      while (at < st.size) {
        const buffer = Buffer.alloc(Math.min(CHUNK, st.size - at));
        const n = readSync(fd, buffer, 0, buffer.length, at);
        if (!n) break;
        at += n;
        const data = rest.length ? Buffer.concat([rest, buffer.subarray(0, n)]) : buffer.subarray(0, n);
        const end = data.lastIndexOf(10);
        if (end < 0) {
          rest = data;
          continue;
        }
        for (const line of data.subarray(0, end).toString("utf8").split("\n")) {
          if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"') && !line.includes('"type":"custom-title"') && !line.includes('"type":"ai-title"')) continue;
          let r;
          try {
            r = JSON.parse(line);
          } catch {
            continue;
          }
          if (r && typeof r === "object") record(r);
        }
        rest = data.subarray(end + 1);
      }
    } finally {
      closeSync(fd);
    }
    try {
      s.named = (JSON.parse(readFileSync(join(path.slice(0, -".jsonl".length), "custom-title.json"), "utf8")).customTitle || "").trim() || s.named;
    } catch {}
    const title = (s.named || s.ai || s.first || "").slice(0, 200);
    if (title !== (f.title ?? "")) {
      q.dropTitle.run(f.id);
      if (title) q.addTitle.run(f.id, f.sid, title);
    }
    q.saveFile.run(st.size, st.mtimeMs, at - rest.length, s.seq ?? 0, s.prompts ?? 0, s.replies ?? 0, s.first, s.named, s.ai, title, f.id);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

function transcripts() {
  const found = [];
  let dirs = [];
  try {
    dirs = readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {}
  for (const dir of dirs) {
    let files = [];
    try {
      files = readdirSync(join(ROOT, dir.name)).filter((f) => f.endsWith(".jsonl"));
    } catch {
      continue;
    }
    for (const file of files) {
      const path = join(ROOT, dir.name, file);
      try {
        found.push([path, statSync(path)]);
      } catch {}
    }
  }
  return found;
}

function index() {
  const started = Date.now();
  const db = open();
  const q = {
    file: db.prepare("SELECT * FROM files WHERE path = ?"),
    addFile: db.prepare("INSERT INTO files(path, sid, size, mtime, offset, seq, prompts, replies) VALUES (?, ?, -1, 0, 0, 0, 0, 0)"),
    dropFile: db.prepare("DELETE FROM files WHERE id = ?"),
    dropRows: db.prepare("DELETE FROM m WHERE file = ?"),
    addRow: db.prepare("INSERT INTO m(file, sid, seq, kind, who, at, text) VALUES (?, ?, ?, ?, ?, ?, ?)"),
    dropTitle: db.prepare(`DELETE FROM m WHERE file = ? AND kind = ${TITLE}`),
    addTitle: db.prepare(`INSERT INTO m(file, sid, seq, kind, who, at, text) VALUES (?, ?, -1, ${TITLE}, 'title', 0, ?)`),
    saveFile: db.prepare("UPDATE files SET size = ?, mtime = ?, offset = ?, seq = ?, prompts = ?, replies = ?, first = ?, named = ?, ai = ?, title = ? WHERE id = ?"),
  };
  const known = new Map(db.prepare("SELECT path, size, mtime FROM files").all().map((f) => [f.path, f]));
  const files = transcripts();
  let changed = 0;
  for (const [path, st] of files) {
    const f = known.get(path);
    known.delete(path);
    if (f && f.size === st.size && f.mtime === st.mtimeMs) continue;
    try {
      indexFile(db, path, st, q);
      changed++;
    } catch {}
  }
  for (const path of known.keys()) {
    const f = q.file.get(path);
    if (!f || existsSync(path)) continue;
    db.exec("BEGIN IMMEDIATE");
    q.dropRows.run(f.id);
    q.dropFile.run(f.id);
    db.exec("COMMIT");
  }
  out({ files: files.length, changed, ms: Date.now() - started });
}

// The query's words, each a phrase of its tokens ("jj-tabs" is jj then tabs) and a prefix.
const wordsOf = (text) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
const matchOf = (words) => words.map((w) => `"${w.replaceAll('"', '""')}" *`).join(" ");
// Each word as FTS5 reads it: its tokens one after the other, the last a prefix.
const patternsOf = (words) => words.map((w) => fold(w).split(/[^\p{L}\p{N}]+/u).filter(Boolean)).filter((t) => t.length)
  .map((t) => new RegExp(`(?<![\\p{L}\\p{N}])${t.join("[^\\p{L}\\p{N}]+")}[\\p{L}\\p{N}]*`, "gu"));

// Lowercase without diacritics, the same length (UTF-16 units) as text, so offsets carry over.
function fold(text) {
  let s = "";
  for (const unit of text) {
    const base = unit.normalize("NFD").toLowerCase();
    s += unit.length === 1 ? base[0] : base.length >= unit.length ? base.slice(0, unit.length) : unit;
  }
  return s;
}

// Where the words are in text, as [start, end) ranges.
function marks(text, patterns) {
  const folded = fold(text);
  const found = [];
  for (const re of patterns) for (const m of folded.matchAll(re)) found.push([m.index, m.index + m[0].length]);
  found.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const m of found) {
    if (merged.length && m[0] <= merged.at(-1)[1]) merged.at(-1)[1] = Math.max(merged.at(-1)[1], m[1]);
    else merged.push(m);
  }
  return merged;
}

// One line of text around its first mark.
function snippet(text, patterns) {
  const flat = text.replace(/\s+/g, " ").trim();
  const first = marks(flat, patterns)[0]?.[0] ?? 0;
  let from = Math.max(0, first - 24);
  if (from > 0) from = flat.indexOf(" ", from) + 1 || from;
  const line = `${from > 0 ? "…" : ""}${flat.slice(from, from + 240)}`;
  return { snip: line, marks: marks(line, patterns) };
}

function query(text) {
  const words = wordsOf(text);
  const db = open();
  const total = db.prepare("SELECT count(*) AS n FROM files").get().n;
  const files = new Map(db.prepare("SELECT path, size, mtime FROM files").all().map((f) => [f.path, f]));
  const pending = transcripts().filter(([path, st]) => files.get(path)?.size !== st.size || files.get(path)?.mtime !== st.mtimeMs).length;
  if (!words.length) return out({ hits: [], pending, total });
  const patterns = patternsOf(words);
  const rows = db.prepare(`
    WITH f AS MATERIALIZED (SELECT rowid AS row, bm25(fts) AS r FROM fts WHERE fts MATCH ?)
    SELECT m.sid, f.row, m.kind, m.who, m.seq, m.at, f.r, min(m.kind * 1000 + f.r) AS best, count(*) AS n
    FROM f JOIN m ON m.rowid = f.row GROUP BY m.sid ORDER BY best LIMIT ${LIMIT}
  `).all(matchOf(words));
  const textOf = db.prepare("SELECT text FROM m WHERE rowid = ?");
  const hits = rows.map((h) => ({ id: h.sid, kind: h.kind, who: h.who, seq: h.seq, at: h.at, r: h.r, n: h.n, ...snippet(textOf.get(h.row)?.text ?? "", patterns) }));
  out({ hits, pending, total });
}

// A long message is cut to SHOWN around its first mark.
function shown(row, patterns) {
  let text = row.text;
  if (text.length > SHOWN) {
    const first = marks(text, patterns)[0]?.[0] ?? 0;
    const from = Math.max(0, Math.min(first - SHOWN / 3, text.length - SHOWN));
    text = `${from > 0 ? "…" : ""}${text.slice(from, from + SHOWN)}${from + SHOWN < text.length ? "…" : ""}`;
  }
  return { kind: row.kind, who: row.who, seq: row.seq, at: row.at, text, marks: patterns.length ? marks(text, patterns) : [] };
}

// The hit, the prompt that led to it and Claude's reply after it; for a title hit or none, the
// opening and the latest prompt and reply.
function context(id, seq, text) {
  const db = open();
  const patterns = patternsOf(wordsOf(text ?? ""));
  const f = db.prepare("SELECT id FROM files WHERE sid = ? ORDER BY mtime DESC LIMIT 1").get(id);
  if (!f) return out({ rows: [], error: "Its transcript isn't indexed on this machine." });
  const row = (sql, ...args) => db.prepare(`SELECT kind, who, seq, at, text FROM m WHERE file = ? AND ${sql}`).get(f.id, ...args);
  const hit = seq >= 0 ? row("seq = ?", seq) : null;
  let rows;
  if (hit) {
    const asked = hit.who === "you" ? null : row("seq < ? AND who = 'you' ORDER BY seq DESC LIMIT 1", seq);
    const next = row("seq > ? AND who IN ('you', 'claude') ORDER BY seq LIMIT 1", seq);
    rows = [asked, hit, next?.who === "claude" ? next : null];
  } else {
    const opening = db.prepare(`SELECT kind, who, seq, at, text FROM m WHERE file = ? AND kind = ${OPENING} ORDER BY seq`).all(f.id);
    const lastPrompt = row(`kind = ${PROMPT} ORDER BY seq DESC LIMIT 1`);
    const lastReply = lastPrompt ? row("seq > ? AND who = 'claude' ORDER BY seq DESC LIMIT 1", lastPrompt.seq) : null;
    rows = [...opening, lastPrompt, lastReply];
  }
  out({ rows: rows.filter(Boolean).map((r) => shown(r, patterns)) });
}

// `node search.mjs a b` has the script at argv[1]; `node -e "$src" a b` doesn't.
const [mode, ...args] = process.argv.slice(process.argv[1]?.endsWith(".mjs") ? 2 : 1);
try {
  if (mode === "index") index();
  else if (mode === "query") query(args.join(" "));
  else if (mode === "context") context(args[0], Number(args[1]), args.slice(2).join(" "));
  else out({ error: `Unknown mode ${mode}` });
} catch (e) {
  out({ error: String(e?.message ?? e) });
}
