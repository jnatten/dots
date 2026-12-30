// Which Claude session each terminal runs, on every machine, as shared("claude.sessions"):
// { "<terminal address>": { sid, cwd, pid, was? } }, null for one whose machine was asked and that runs none.
// Asked of Claude's own ~/.claude/sessions/<pid>.json there, each matched to its terminal by the
// HC_TERMINAL_ID its process started with, so it doesn't take the herdr-status mod's labels
// (claude.session, claude.cwd), which count only until a machine has been asked.
// A session moved to the background (← in Claude) goes on as another one, `was` the one before, while the
// terminal's own process stays the one it was: that names the job it shows (parkedJobId), as `claude attach`
// does on its command line, and ~/.claude/jobs/<id>/state.json the job's session. Which other job was opened
// from Claude's list of them isn't said anywhere.
// jj-sessions/sessions.js has a copy of sessionIn.

import { exec, machines, setShared, shared, terminals, window } from "herdr";

const KEY = "claude.sessions";
const ASK = String.raw`row() {
  t=$(ps eww -o command= -p "$1" 2>/dev/null | tr ' ' '\n' | sed -n 's/^HC_TERMINAL_ID=//p' | tail -n 1)
  [ -n "$t" ] && printf '%s\t%s\t%s\n' "$t" "$2" "$([ -n "$3" ] && tr -d '\n' 2>/dev/null < "$HOME/.claude/jobs/$3/state.json")"
}
for f in "$HOME"/.claude/sessions/*.json; do
  row "$(basename "$f" .json)" "$(tr -d '\n' < "$f")" "$(sed -n 's/.*"parkedJobId": *"\([[:alnum:]]*\)".*/\1/p' "$f")"
done
for p in $(pgrep -f 'claude.* attach '); do
  j=$(ps -o command= -p "$p" 2>/dev/null | sed -n 's/.* attach \([0-9a-f]\{8\}\)\( .*\)*$/\1/p')
  [ -n "$j" ] && row "$p" "{\"pid\":$p}" "$j"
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
    const [id, said, about] = line.split("\t");
    if (!id || !said) continue;
    try {
      const s = JSON.parse(said);
      const job = about ? JSON.parse(about) : null;
      // After a /clear a job's sessionId is still its first.
      const sid = job?.resumeSessionId ?? job?.sessionId ?? s.sessionId;
      if (!sid || (s.kind ?? "interactive") !== "interactive" || found[id]?.at > s.startedAt) continue;
      const was = job && sid === job.sessionId && s.sessionId !== sid ? s.sessionId : null;
      found[id] = { sid, cwd: job?.cwd ?? s.cwd ?? "", pid: s.pid ?? null, at: s.startedAt ?? 0, ...(was && { was }) };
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
      next[t.address] = s ? { sid: s.sid, cwd: s.cwd, pid: s.pid, ...(s.was && { was: s.was }) } : null;
    }
    if (JSON.stringify(next) !== JSON.stringify(was)) setShared(KEY, next);
    for (const on of answers.keys()) view.claudeAsked.add(on);
    view.claudeAsking = false;
    cx.notify();
  });
}
