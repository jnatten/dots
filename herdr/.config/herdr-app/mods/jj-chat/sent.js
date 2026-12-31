// Messages on their way: each has its bubble after the conversation until the transcript has it as a prompt
// of yours. { text, at, queued, command, error, done, lost }: done is when it was typed into the terminal.

const LOST = 15_000;
const bare = (text) => text.replace(/\s+/g, "");

// Claude Code changes some: tabs are spaces there, `!ls` is `! ls`, a pasted path to an image is the image,
// with "[Image #1]" in its place. A very long one is cut (chat.mjs' TEXT).
export function isSame(sent, said) {
  const [a, b] = [bare(sent), bare(said)];
  return a === b || (b.length > 10_000 && b.endsWith("…") && a.startsWith(b.slice(0, -1))) || (/\[Image#\d+\]/.test(b) && /\.(?:png|jpe?g|gif|webp)\b/i.test(sent));
}

// What's still on its way once a prompt is in the transcript. They arrive in order, so those sent before it
// are done too, and a prompt that's none of them is taken for the oldest, or that one would stay for good.
// A command's bubble goes by itself (main.js), a failed one stays.
export function settle(sent, { text, at }) {
  const i = sent.findIndex((s) => at * 1000 >= s.at - 5000 && isSame(s.text, text));
  if (i >= 0) return sent.filter((s, n) => n > i || (n < i && (s.command || s.error)));
  const oldest = sent.find((s) => s.done && !s.command && !s.error && at * 1000 >= s.at);
  return sent.filter((s) => s !== oldest);
}

// Marks those Claude has been idle for a while without: taken back from its queue, or left in its prompt.
export function lose(sent, idleSince) {
  const late = sent.filter((s) => s.done && !s.command && !s.error && !s.lost && Date.now() - Math.max(s.done, idleSince) > LOST);
  for (const s of late) s.lost = true;
  return late.length > 0;
}
