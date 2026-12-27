// Which Claude session each terminal runs, on every machine, as shared("claude.sessions"):
// { "<terminal address>": { sid, cwd, pid } }, null for one whose machine was asked and that runs none.
// Asked of Claude's own ~/.claude/sessions/<pid>.json there, each matched to its terminal by the
// HC_TERMINAL_ID its process started with, so it doesn't take the herdr-status mod's labels
// (claude.session, claude.cwd), which count only until a machine has been asked.
// jj-sessions/sessions.js has a copy of sessionIn.

import { exec, machines, setShared, shared, terminals, window } from "herdr";

const KEY = "claude.sessions";
const ASK = String.raw`for f in "$HOME"/.claude/sessions/*.json; do
  p=$(basename "$f" .json)
  t=$(ps eww -o command= -p "$p" 2>/dev/null | tr ' ' '\n' | sed -n 's/^HC_TERMINAL_ID=//p' | tail -n 1)
  [ -n "$t" ] && printf '%s\t%s\n' "$t" "$(tr -d '\n' < "$f")"
done; true`;

export function sessionIn(t) {
  if (t?.state !== "live") return null;
  const s = shared(KEY)?.[t.address];
  if (s !== undefined) return s;
  const sid = t.labels?.["claude.session"];
  return sid ? { sid, cwd: t.labels["claude.cwd"] ?? "" } : null;
}

export function claudeInit(view) {
  view.claudeAsked = new Set(); // machines ("" here) that have answered since this copy started
  view.claudeAt = 0;
  view.claudeAsking = false;
}

// The interactive session of each terminal on a machine, the newest where there are several.
async function ask(on) {
  const r = await exec("sh", ["-c", ASK], { on, timeout: 20000 });
  if (r.code !== 0) throw new Error((r.stderr || "couldn't list Claude's sessions").trim());
  const found = {};
  for (const line of r.stdout.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab < 1) continue;
    try {
      const s = JSON.parse(line.slice(tab + 1));
      const id = line.slice(0, tab);
      if (s.sessionId && (s.kind ?? "interactive") === "interactive" && !(found[id]?.at > s.startedAt)) found[id] = { sid: s.sessionId, cwd: s.cwd ?? "", pid: s.pid ?? null, at: s.startedAt ?? 0 };
    } catch {}
  }
  return found;
}

export function claudeSessionsDue(view, now, cx) {
  if (view.claudeAsking || now - view.claudeAt < (window().active ? 5000 : 30000)) return;
  view.claudeAsking = true;
  view.claudeAt = now;
  cx.spawn(async (cx) => {
    const ready = machines().filter((m) => m.layout === "ready").map((m) => m.name ?? null);
    const answers = new Map();
    await Promise.all(ready.map(async (on) => {
      try {
        answers.set(on ?? "", await ask(on));
      } catch {}
    }));
    const was = shared(KEY) ?? {};
    const next = {};
    for (const t of terminals()) {
      if (t.state !== "live") continue;
      const at = t.address.indexOf("/");
      const answer = answers.get(at === -1 ? "" : t.address.slice(0, at));
      if (!answer) {
        if (t.address in was) next[t.address] = was[t.address];
        continue;
      }
      const s = answer[t.address.slice(at + 1)];
      next[t.address] = s ? { sid: s.sid, cwd: s.cwd, pid: s.pid } : null;
    }
    if (JSON.stringify(next) !== JSON.stringify(was)) setShared(KEY, next);
    for (const on of answers.keys()) view.claudeAsked.add(on);
    view.claudeAsking = false;
    cx.notify();
  });
}
