// The permission dialog on Claude's terminal, read off its screen, so the chat view can show it and
// press the number picked. Claude Code keeps permission requests from the mods a person installs, so
// the terminal's own dialog stays the one that asks: this only reads it and types into it.

const RULE = /^\s*─{20,}\s*$/;
const DOTS = /^\s*╌{10,}\s*$/;
const OPTION = /^\s*(?:❯\s*)?(\d)\.\s+(.*\S)\s*$/;

// { body, options: [{ n, text }] }, or null when the screen has no numbered dialog that esc cancels.
export function dialogIn(screen) {
  const lines = String(screen ?? "").split("\n").map((l) => l.replace(/\s+$/, ""));
  const end = lines.findLastIndex((l) => /\besc to cancel\b/.test(l));
  if (end === -1) return null;
  let first = end - 1;
  while (first >= 0 && !/^\s*(?:❯\s*)?1\.\s/.test(lines[first])) {
    if (RULE.test(lines[first])) return null;
    first--;
  }
  if (first < 0) return null;
  const options = [];
  for (const line of lines.slice(first, end)) {
    const m = line.match(OPTION);
    if (m && Number(m[1]) === options.length + 1) options.push({ n: options.length + 1, text: m[2] });
    else if (!line.trim()) break;
    else options[options.length - 1].text += ` ${line.trim()}`;
  }
  let top = first - 1;
  while (top >= 0 && !RULE.test(lines[top])) top--;
  if (top < 0 || options.length < 2) return null;
  const body = lines.slice(top + 1, first).filter((l) => !DOTS.test(l)).map((l) => l.replace(/^ /, ""));
  while (body.length && !body[0].trim()) body.shift();
  while (body.length && !body.at(-1).trim()) body.pop();
  return { body: body.join("\n"), options };
}

// What the terminal calls some tools.
const NAMES = { Update: "Edit", Create: "Write", Fetch: "WebFetch" };

export const sameDialog = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The call it's about, when that's certain: the only one without a result that has the name and the
// words the terminal reports ("approve Bash: touch x"). Questions and plans are answered in the terminal.
export function askedCall(msg, tools, results) {
  const m = String(msg ?? "").match(/^approve ([^:]+): ?([\s\S]*)$/);
  if (!m) return null;
  const words = m[2].replace(/…$/, "").trim();
  const said = (t) => [t.input?.command, t.input?.file, t.input?.json].filter(Boolean).join("\n");
  const open = tools.filter((t) => !results[t.id] && (t.name === m[1] || t.name === NAMES[m[1]]) && said(t).includes(words));
  return open.length === 1 ? open[0] : null;
}

export const inTerminal = (msg) => /^approve (?:AskUserQuestion|ExitPlanMode)\b/.test(String(msg ?? ""));
