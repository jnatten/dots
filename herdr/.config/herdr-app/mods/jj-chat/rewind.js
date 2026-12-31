// Going back to an earlier message: Claude Code's own /rewind, worked in its terminal, as only that restores
// the code too. The chat shows the messages itself (chat.mjs' prompts) and finds the one picked in Claude's
// list there, then shows the options Claude has for it and presses the one picked.
// `term` is that terminal: { read(), keys(...names), type(text), sleep(ms) }.

const RULE = /^\s*▔{10,}\s*$/;
const bare = (text) => text.replace(/\[Image(?: #\d+)?\]/g, "").replace(/\s+/g, "");

// What's under the dialog's rule, or null.
function dialog(screen) {
  const lines = String(screen ?? "").split("\n").map((l) => l.trimEnd());
  const top = lines.findLastIndex((l) => RULE.test(l));
  return top !== -1 && lines.slice(top + 1).find((l) => l.trim())?.trim() === "Rewind" ? lines.slice(top + 1) : null;
}

// Its list: { rows: [{ n, text, picked }], more }, n being how far up from "(current)", which is 0, and more
// whether there are others above.
export function listIn(screen) {
  const lines = dialog(screen);
  const from = lines?.findIndex((l) => /to the point before…$/.test(l)) ?? -1;
  const to = lines?.findLastIndex((l) => /to navigate\b.*\besc to cancel/.test(l)) ?? -1;
  if (from === -1 || to <= from) return null;
  const rows = [];
  let more = false;
  let below = 0;
  let blank = true;
  for (const line of lines.slice(from + 1, to)) {
    const hidden = line.match(/^\s*([↑↓]) (\d+) more$/);
    if (hidden?.[1] === "↑") more = true;
    else if (hidden) below = Number(hidden[2]);
    else if (line.trim() && (blank || /^\s*(?:❯ )?\(current\)$/.test(line))) rows.push({ text: line.replace(/^\s*(?:❯ )?/, ""), picked: /^\s*❯ /.test(line) });
    blank = !line.trim() || Boolean(hidden);
  }
  rows.forEach((row, i) => { row.n = below + rows.length - 1 - i; });
  return rows.some((r) => r.picked) ? { rows, more } : null;
}

// What it offers for one: { said, notes, options: [{ n, text }] }, notes being what it says about the code.
export function optionsIn(screen) {
  const lines = dialog(screen);
  const to = lines?.findLastIndex((l) => /^\s*enter to confirm\b/.test(l)) ?? -1;
  const first = lines?.findIndex((l) => /^\s*(?:❯ )?1\. /.test(l)) ?? -1;
  if (first === -1 || to < first) return null;
  const options = lines.slice(first, to).map((l) => l.match(/^\s*(?:❯ )?(\d)\. (.+)$/)).filter(Boolean).map((m) => ({ n: Number(m[1]), text: m[2] }));
  const about = lines.slice(0, first);
  const quoted = about.filter((l) => /^\s*│/.test(l)).map((l) => l.replace(/^\s*│ ?/, "")).filter((l, i, all) => i < all.length - 1 || !/^\(.+\)$/.test(l));
  const last = lines.findLastIndex((l) => /^\s*(?:❯ )?\d\. /.test(l));
  const notes = [about.slice(about.findLastIndex((l) => /^\s*│/.test(l)) + 1), lines.slice(last + 1, to)].map((some) => some.map((l) => l.trim()).filter(Boolean).join(" ")).filter(Boolean);
  return { said: quoted.join("\n"), notes, options };
}

// A row has the message's first line, cut where it doesn't fit.
export function isRow(row, text) {
  const [a, b] = [bare(row), bare(text)];
  return a.endsWith("…") ? b.startsWith(a.slice(0, -1)) : a === b;
}

export const isOpen = (screen) => dialog(screen) !== null;

async function until(term, look, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const found = look(await term.read());
    if (found) return found;
    if (Date.now() > end) return null;
    await term.sleep(60);
  }
}

// Opens Claude's options for prompts[i]. A message can be there more than once, so its row is the one with the
// same message after it too, and of those as many up as there are such in `prompts`.
export async function openFor(term, prompts, i) {
  // `hc send` types it at once, but may then wait 5 s for Claude to start working, which this doesn't have it do.
  let failed = "";
  term.type("/rewind").then((error) => { failed = error; }, (e) => { failed = String(e?.message ?? e); });
  let list = await until(term, (screen) => listIn(screen) ?? (failed || null), 20_000);
  if (failed) throw new Error(failed);
  if (!list) throw new Error("Claude's list of messages didn't come up.");
  const next = (k) => prompts[k + 1]?.text ?? null;
  let count = prompts.slice(i).filter((p, k) => p.text === prompts[i].text && next(i + k) === next(i)).length;
  const texts = [];
  let target = null;
  for (;;) {
    for (const row of list.rows) texts[row.n] = row.text;
    let seen = 0;
    for (let n = 1; n < texts.length && texts[n] !== undefined; n++) {
      const after = n === 1 ? next(i) === null : next(i) !== null && isRow(texts[n - 1], next(i));
      if (after && isRow(texts[n], prompts[i].text) && ++seen === count) target = n;
      if (target) break;
    }
    const at = list.rows.find((r) => r.picked).n;
    if (target === at) break;
    if (target === null && !list.more) throw new Error("Claude's list doesn't have that message.");
    const by = target === null ? list.rows.length : target - at;
    const error = await term.keys(...Array(Math.abs(by)).fill(by > 0 ? "up" : "down"));
    if (error) throw new Error(error);
    list = await until(term, (screen) => {
      const now = listIn(screen);
      const to = now?.rows.find((r) => r.picked).n;
      return now && (target === null ? to !== at && (to === at + by || !now.more) : to === target) ? now : null;
    }, 3000);
    if (!list) throw new Error("Claude's list didn't move.");
  }
  await term.keys("enter");
  const shown = await until(term, optionsIn);
  if (!shown) throw new Error("Claude's options didn't come up.");
  return shown;
}

export const sameOptions = (a, b) => Boolean(a && b) && a.said === b.said && JSON.stringify(a.options) === JSON.stringify(b.options);

// Presses an option, if those shown are still what's there, and waits for Claude's prompt.
export async function press(term, shown, n) {
  if (!sameOptions(optionsIn(await term.read()), shown)) throw new Error("Claude's dialog has changed.");
  const error = await term.keys(String(n));
  if (error) throw new Error(error);
  if (!(await until(term, (screen) => boxIn(screen) !== null, 20_000))) throw new Error("Claude hasn't gone back yet.");
}

export async function close(term) {
  for (let i = 0; i < 4 && dialog(await term.read()); i++) {
    await term.keys("esc");
    await term.sleep(150);
  }
}

// What's in Claude's prompt box, "" for nothing; null without one on the screen.
export function boxIn(screen) {
  const lines = String(screen ?? "").split("\n");
  const rules = lines.flatMap((l, i) => (/^\s*─{4,}/.test(l) ? [i] : []));
  const end = rules.at(-1);
  const top = rules.findLast((i) => i < end && /^\s*[❯>!#&]/.test(lines[i + 1] ?? ""));
  return top === undefined || lines.slice(end).some((l) => RULE.test(l)) ? null : lines.slice(top + 1, end).join("\n").replace(/^\s*[❯>]\s?/, "").trim();
}

// Whether that's this message, which Claude puts back there. (An empty prompt can have a suggestion in it.)
export function isBack(box, text) {
  const [a, b] = [bare(box ?? ""), bare(text)];
  return a.length > 0 && (/^\[Pastedtext#\d+/.test(a) || b.startsWith(a) || (a.length > 40 && b.includes(a)));
}

// Takes it out again. ctrl-c empties the prompt, but leaves Claude when it is empty, so never twice in a row.
export async function empty(term, text) {
  const there = await until(term, (screen) => isBack(boxIn(screen), text), 1500);
  if (!there) return true;
  await term.keys("ctrl+c");
  return Boolean(await until(term, (screen) => boxIn(screen) !== null && !isBack(boxIn(screen), text), 1500));
}

// Presses esc as often as it takes: with vim keys the first only leaves INSERT, though `hc interrupt`, which
// waits for Claude to stop, then says that did it once Claude is done by itself.
export async function stop(term) {
  if (/^\s*-- INSERT --/m.test((await term.read()).split("\n").slice(-6).join("\n"))) {
    await term.keys("esc");
    await term.sleep(120);
  }
  await term.interrupt();
}
