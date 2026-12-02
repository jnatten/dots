// Trello cards for the sidebar: board, list and name, and the Figma links in their description,
// comments and attachments; and whole boards for the board
// (ctrl-a t), asked of Trello's API with a key and token read from 1Password (`op`)
// once per Herdr run and kept only in memory (copies of jj-spaces share it).
// What to link and where the key and token are: shared("jj-links"), set in the
// spacing dialog's Links tab (jj-spacing keeps a copy of DEFAULTS).

import { exec } from "herdr";
import { figmaIn, figmaUrl, unknown } from "./github.js";

export const DEFAULTS = { related: true, trello: true, account: "my.1password.com", key: "op://Private/Trello/key", token: "op://Private/Trello/token" };
export const linkSettings = (s) => ({ ...DEFAULTS, ...(s ?? {}) });
export const refsOf = (cfg) => JSON.stringify([cfg.account, cfg.key, cfg.token]);

let auth = null; // { refs, key, token }

// 1Password's own failure (locked, denied, no such item): asking again only asks
// for Touch ID again, so the sidebar waits to be told to.
export class OpError extends Error {}

async function credentials(cfg) {
  const refs = refsOf(cfg);
  if (auth?.refs === refs) return auth;
  // One op for both, so at most one Touch ID prompt.
  const r = await exec("sh", ["-c", 'printf "{{ %s }}\\n{{ %s }}\\n" "$1" "$2" | op inject --account "$3"', "sh", cfg.key, cfg.token, cfg.account], { timeout: 120000 })
    .catch((e) => { throw new OpError(`Couldn't run op: ${e?.message ?? e}`); });
  if (r.code !== 0) throw new OpError((r.stderr || r.stdout).trim().replace(/^\[ERROR\] \S+ \S+ /, "") || "op failed.");
  const [key, token] = r.stdout.split("\n").map((s) => s.trim());
  if (!key || !token) throw new OpError("1Password gave an empty key or token.");
  auth = { refs, key, token };
  return auth;
}

export const figmaOf = (c) => [...new Set([...figmaIn([c.desc, ...(c.actions ?? []).map((a) => a.data?.text)].filter(Boolean).join("\n")), ...(c.attachments ?? []).map((a) => figmaUrl(a.url)).filter(Boolean)])];

// Each card's state. Throws OpError when 1Password won't say, or Trello refuses
// the key and token; anything else (offline) throws plainly.
export async function fetchCards(urls, cfg) {
  const { key, token } = await credentials(cfg);
  const headers = { Authorization: `OAuth oauth_consumer_key="${key}", oauth_token="${token}"` };
  const at = Date.now();
  const items = {};
  for (const url of urls) {
    const short = url.split("/").pop();
    const r = await fetch(`https://api.trello.com/1/cards/${short}?fields=name,closed,dueComplete,idShort,desc&board=true&board_fields=name&list=true&list_fields=name&attachments=true&attachment_fields=url&actions=commentCard&actions_limit=50`, { headers });
    if (r.status === 401) {
      const why = (await r.text()).trim();
      // A board this token's member can't see: only that card stays unknown.
      if (/permission/i.test(why)) {
        items[url] = unknown(url, at);
        continue;
      }
      auth = null;
      throw new OpError(`Trello refused the key and token: ${why || "401"}. The token comes from trello.com/1/authorize with the key, not the app's secret.`);
    }
    if (!r.ok) {
      items[url] = unknown(url, at);
      continue;
    }
    const c = await r.json();
    items[url] = {
      kind: "trello", url, repo: c.board?.name ?? "", list: c.list?.name ?? "", number: c.idShort ?? null, title: c.name ?? "",
      state: c.closed ? "trello-archived" : c.dueComplete ? "trello-done" : "trello-open", at,
      figma: figmaOf(c),
    };
  }
  return items;
}

// The header Trello's API and its attachment downloads take.
export async function authHeader(cfg) {
  const { key, token } = await credentials(cfg);
  return `OAuth oauth_consumer_key="${key}", oauth_token="${token}"`;
}

// GET a path of Trello's API, as JSON.
export async function ask(path, cfg) {
  const r = await fetch(`https://api.trello.com/1/${path}`, { headers: { Authorization: await authHeader(cfg) } });
  if (r.status === 401) {
    const why = (await r.text()).trim();
    if (/permission/i.test(why)) throw new Error("This token's member can't see this board.");
    auth = null;
    throw new OpError(`Trello refused the key and token: ${why || "401"}.`);
  }
  if (!r.ok) throw new Error(`Trello said ${r.status}: ${(await r.text()).trim().slice(0, 200)}`);
  return r.json();
}

// The open boards the token's member is on: [{ id, name }].
export async function fetchBoardList(cfg) {
  const boards = await ask("members/me/boards?filter=open&fields=name", cfg);
  return boards.map((b) => ({ id: b.id, name: b.name ?? "" })).sort((a, b) => a.name.localeCompare(b.name));
}

const GITHUB = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/\d+/g;

// A board's open lists in order, each with its open cards as items (trello: the GitHub
// PRs and issues in a card's description).
export async function fetchBoard(id, cfg) {
  const b = await ask(`boards/${id}?fields=name,url&lists=open&list_fields=name,pos&cards=open&card_fields=name,desc,idList,idShort,shortLink,labels,due,dueComplete,idMembers,pos&members=all&member_fields=initials,fullName`, cfg);
  const at = Date.now();
  const members = Object.fromEntries((b.members ?? []).map((m) => [m.id, { initials: m.initials ?? "?", name: m.fullName ?? "" }]));
  const lists = [...(b.lists ?? [])].sort((x, y) => x.pos - y.pos).map((l) => ({ id: l.id, name: l.name ?? "", cards: [] }));
  const byId = Object.fromEntries(lists.map((l) => [l.id, l]));
  for (const c of [...(b.cards ?? [])].sort((x, y) => x.pos - y.pos)) {
    const list = byId[c.idList];
    if (!list) continue;
    list.cards.push({
      kind: "trello", url: `https://trello.com/c/${c.shortLink}`, repo: b.name ?? "", list: list.name, number: c.idShort ?? null, title: c.name ?? "",
      state: c.dueComplete ? "trello-done" : "trello-open", at,
      labels: (c.labels ?? []).map((l) => ({ name: l.name ?? "", color: l.color ?? null })),
      due: c.due ? Date.parse(c.due) : null, dueComplete: Boolean(c.dueComplete),
      members: (c.idMembers ?? []).map((m) => members[m]).filter(Boolean),
      github: [...new Set((c.desc ?? "").match(GITHUB) ?? [])],
    });
  }
  return { id, name: b.name ?? "", url: b.url ?? "", lists, at };
}
