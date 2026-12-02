// A program's --color=always output as lines of runs, { text, color, bold }: SGR's bold and
// colors (16 from the theme, 256 and 24-bit as hex); every other escape dropped.

const CUBE = [0, 95, 135, 175, 215, 255];
const hex = (n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");

function color256(n, t) {
  if (n < 16) return t[`ansi${n}`] ?? null;
  if (n >= 232) {
    const v = hex(8 + (n - 232) * 10);
    return `#${v}${v}${v}`;
  }
  const i = n - 16;
  return `#${hex(CUBE[Math.floor(i / 36)])}${hex(CUBE[Math.floor(i / 6) % 6])}${hex(CUBE[i % 6])}`;
}

export function ansiLines(text, t) {
  let color = null;
  let bold = false;
  const lines = text
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\r/g, "")
    .split("\n")
    .map((raw) => {
      const runs = [];
      const push = (s) => {
        if (!s) return;
        const last = runs[runs.length - 1];
        if (last && last.color === color && last.bold === bold) last.text += s;
        else runs.push({ text: s, color, bold });
      };
      const re = /\x1b\[([0-9;]*)([A-Za-z])/g;
      let from = 0;
      for (let m; (m = re.exec(raw)); ) {
        push(raw.slice(from, m.index));
        from = re.lastIndex;
        if (m[2] !== "m") continue;
        const codes = m[1] === "" ? [0] : m[1].split(";").map(Number);
        for (let i = 0; i < codes.length; i++) {
          const c = codes[i];
          if (c === 0) [color, bold] = [null, false];
          else if (c === 1) bold = true;
          else if (c === 22) bold = false;
          else if (c === 39) color = null;
          else if (c >= 30 && c <= 37) color = t[`ansi${c - 30}`] ?? null;
          else if (c >= 90 && c <= 97) color = t[`ansi${c - 82}`] ?? null;
          else if ((c === 38 || c === 48) && codes[i + 1] === 5) {
            if (c === 38) color = color256(codes[i + 2] ?? 7, t);
            i += 2;
          } else if ((c === 38 || c === 48) && codes[i + 1] === 2) {
            if (c === 38) color = `#${hex(codes[i + 2] ?? 0)}${hex(codes[i + 3] ?? 0)}${hex(codes[i + 4] ?? 0)}`;
            i += 4;
          }
        }
      }
      push(raw.slice(from).replace(/\x1b/g, ""));
      return runs;
    });
  while (lines.length && !lines[lines.length - 1].length) lines.pop();
  return lines;
}
