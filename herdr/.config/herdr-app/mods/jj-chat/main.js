// The chat view: a pane's Claude session as a conversation, over its terminal (place.js), with an
// input that types into that terminal, with a list of the session's commands after a slash (commands.js).
// Every pane has a copy of this, which draws nothing unless the
// pane runs Claude and shared("chat.on") is on (cmd-i, jj-tabs/chat.js). Claude runs in its terminal as
// always; this draws its transcript (chat.mjs, by session.js) and, while it writes, the reply so far
// (live.json, from the herdr-status Claude Code mod's chat.ts). A permission request shows as a card
// with the terminal dialog's own options (ask.js); other questions bring up the terminal, as does a
// command that opens a screen there, until that closes. Esc stops Claude, and twice goes back to an earlier
// message (goback.js), by Claude's own dialog in the terminal (rewind.js).
// How it looks is shared("jj-chat") (settings.js), from the sliders dialog's Chat tab.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, Textarea, TextareaState, VirtualListScrollHandle } from "gpui-base";
import { agents, appHome, exec, hc, home, props, readTextFile, run, settings, shared, terminals, theme, watchFolder, window } from "herdr";
import { askedCall, dialogIn, inTerminal, sameDialog } from "./ask.js";
import { commandList, matching, promptBoxIn, typedCommand } from "./commands.js";
import { backPanel } from "./goback.js";
import { prepare } from "./images.js";
import { area, frame, heightOf, hold, holdOf, isShown, keepSplits, look, paneOf, seen, terminalOf } from "./place.js";
import * as rewind from "./rewind.js";
import { blockRow, blocksOf, bubble, callDetail, markdown } from "./rows.js";
import { hcAs, localOf, machineOf, readChat, sessionIn, tilde } from "./session.js";
import { chatSettings } from "./settings.js";
import { lose, settle } from "./sent.js";

const icon = (name) => `mods/workspace-chrome/${name}.svg`;
const PAGE = 80; // blocks drawn, and as many more for each "Show earlier"
const WAIT = 20000;
const TWICE = 800; // for the second esc

// What's known of each session, kept past a reload of the layout: { path, start, offset, items,
// tools, results, live, sent, page, more, error, scroll, draft, folds, reader }.
const memory = {};

const isClaude = (a) => a?.app === "claude-code" || a?.program?.key === "claude";

async function dialogOpen() {
  const r = await exec("sh", ["-c", 'PATH="$HOME/.local/bin:$PATH"; HERDR_APP_HOME="$1" exec herdr-app status', "sh", appHome()], { timeout: 5000 });
  return JSON.parse(r.stdout).overlays.length > 0;
}

// Whether Claude's prompt box is on a terminal's screen; null when that can't be read.
async function hasPromptBox(address) {
  const r = await hc(["read", address]).catch(() => null);
  return r?.code === 0 ? promptBoxIn(r.stdout) : null;
}

let bound = false;

export default class Chat extends View {
  init(_props, cx) {
    if (props()?.ruler) return;
    this.key = null;
    this.up = false;
    this.card = null;
    this.input = TextareaState.new({ placeholder: "Message Claude, or / for commands", rows: 1 });
    this.input.set_auto_grow(1, 12);
    this.listed = VirtualListScrollHandle.new();
    this.backed = VirtualListScrollHandle.new();
    this.input.on("change", (_e, cx) => this.edited(cx));
    this.input.on("focus", () => { this.typing = true; });
    this.input.on("blur", () => { this.typing = false; });
    this.input.on("submit", (e, cx) => { if (!e?.shift) this.send(cx); });
    if (!bound) {
      // The input's own bindings are deeper than this view's, so these name it.
      for (const context of ["JjChat", "JjChat > Input", "JjChatCommands > Input"]) {
        try {
          cx.bind_keys([
            { keystroke: "enter", action: "jj_chat_send", context },
            { keystroke: "shift-enter", action: "jj_chat_newline", context },
            { keystroke: "escape", action: "jj_chat_stop", context },
            ...(context.startsWith("JjChatCommands") ? [
              { keystroke: "up", action: "jj_chat_prev", context },
              { keystroke: "ctrl-p", action: "jj_chat_prev", context },
              { keystroke: "down", action: "jj_chat_next", context },
              { keystroke: "ctrl-n", action: "jj_chat_next", context },
              { keystroke: "tab", action: "jj_chat_complete", context },
            ] : []),
          ]);
          bound = true;
        } catch {}
      }
    }
    cx.timer.every(60, (cx) => this.tick(cx));
  }

  edited(cx) {
    const text = this.input.value();
    if (this.key) Object.assign(this.of(this.key), { failed: "", note: "", draft: text });
    if (this.back && text !== this.back.typed) this.leaveBack(cx);
    this.at = null;
    if (typedCommand(text) === null) this.closed = false;
    if (text.startsWith("/")) this.loadCommands(cx);
    cx.notify();
  }

  // The pane's Claude, while it shows as a chat: null when its terminal does.
  terminal(now = look()) {
    const p = shared("chat.on") ? paneOf(now, props()?.pane) : null;
    const address = p && terminalOf(now, p);
    const agent = address && now.agents.find((a) => a.address === address);
    if (!isClaude(agent)) return null;
    const t = now.terminals.find((x) => x.address === address && x.state === "live");
    if (!t || (agent.status === "blocked" && (t.report?.kind === "question" || inTerminal(t.report?.msg)))) return null;
    return this.isHeld(agent, t) ? null : t;
  }

  isHeld(agent, t) {
    const how = holdOf(agent.address);
    if (!how) return false;
    if (how.asked) return agent.status === "blocked";
    if (how.screen) return agent.status !== "blocked";
    return how.turn === undefined || t.turn === how.turn;
  }

  status(address, now) {
    return (now?.agents ?? agents()).find((a) => a.address === address)?.status ?? null;
  }

  // Follows what the pane shows: the chat coming up or going away, another session, a request.
  tick(cx) {
    if (!shared("chat.on") && !this.key && !this.mine) return;
    const now = seen();
    const p = paneOf(now, props()?.pane);
    if (!p) return;
    const t = this.terminal(now);
    if (!t && shared("chat.on")) this.endHold(now, terminalOf(now, p), cx);
    else if (t && holdOf(t.address) && !holdOf(t.address).screen) hold(t.address, null);
    const sid = t && sessionIn(t)?.sid;
    const key = sid ? `${machineOf(t.address) ?? ""}/${sid}` : null;
    const shown = Boolean(t) && isShown(now, p);
    if (key !== this.key) {
      // What's typed goes along to the terminal's next session: its first, known only a few seconds after
      // Claude starts, or the one after a /clear.
      const text = this.input.value();
      const along = key && text && (!this.key || this.address === t.address);
      if (this.key) this.of(this.key).draft = along ? "" : text;
      this.key = key;
      this.address = t?.address;
      this.card = null;
      if (this.back) this.leaveBack(cx);
      if (along) this.of(key).draft = text;
      else this.input.set_value(key ? this.of(key).draft : "");
      cx.notify();
    }
    this.keepKeyboard(p, shown, cx);
    this.up = shown && window()?.visible !== false;
    if (!this.up) return;
    keepSplits(now, this, p, t.rows);
    const height = heightOf(now, p);
    if (height !== null && height !== this.height) {
      this.height = height;
      cx.notify();
    }
    if (!key) return;
    if (this.following !== key) this.follow(key, t.address, sid, cx);
    this.lookAtDialog(t, this.status(t.address, now), cx);
    this.keepPlace(this.of(key), cx);
  }

  endHold(now, address, cx) {
    const agent = address && holdOf(address) && now.agents.find((a) => a.address === address);
    const t = agent && now.terminals.find((x) => x.address === address);
    if (!t) return;
    if (!this.isHeld(agent, t)) return hold(address, null);
    if (!holdOf(address).screen || this.peeking || Date.now() - (this.peeked ?? 0) < (this.backs ? 60 : 250)) return;
    this.peeking = true;
    cx.spawn(async () => {
      const back = await hasPromptBox(address);
      this.peeking = false;
      this.peeked = Date.now();
      this.backs = back ? (this.backs ?? 0) + 1 : 0;
      if (this.backs < 2) return;
      this.backs = 0;
      if (holdOf(address)?.screen) hold(address, null);
    });
  }

  // Brings up the terminal if a command sent opens a screen there, which one queued behind a reply does
  // only after it. Done once the command is in the transcript, or 5 s after Claude had time for it. The
  // prompt box has to be gone twice, as it also is for a moment when the screen is redrawn.
  async showScreen(address, m, entry, cx) {
    const sent = Date.now();
    let free = sent;
    let gone = 0;
    while (m.sent.includes(entry) && Date.now() - free < 5000) {
      const status = this.status(address);
      if (status === "working" || status === "blocked") free = Date.now();
      gone = status !== "blocked" && (await hasPromptBox(address)) === false ? gone + 1 : 0;
      if (gone === 2) return hold(address, { screen: true });
      await cx.sleep(gone || Date.now() - sent < 5000 ? 80 : 300);
    }
  }

  // The session's commands, asked for again when a slash is typed and they're from a while ago.
  loadCommands(cx) {
    const m = this.key && this.of(this.key);
    const t = m && this.terminal();
    if (!t || m.asking || Date.now() - (m.askedAt ?? 0) < 10000) return;
    m.asking = true;
    cx.spawn(async (cx) => {
      try {
        const { commands } = await readChat({ commands: true, terminal: localOf(t.address), cwd: sessionIn(t)?.cwd }, machineOf(t.address));
        // An MCP prompt with a space in its name can't be typed.
        m.commands = commands.filter((c, i) => !/\s/.test(c.name.replace(/ \(MCP\)$/, "")) && commands.findIndex((x) => x.name === c.name) === i);
        m.askedAt = Date.now();
      } catch {}
      m.asking = false;
      cx.notify();
    });
  }

  // The list over the input, while a command's name is being typed: { found, at }, `at` -1 when none
  // is picked.
  commandsNow() {
    const typed = this.closed || !this.key ? null : typedCommand(this.input.value());
    const all = typed !== null && this.of(this.key).commands;
    if (!all) return null;
    if (this.found?.all !== all || this.found.typed !== typed) this.found = { all, typed, list: matching(all, typed) };
    const found = this.found.list;
    return found.length ? { found, at: Math.min(this.at ?? (found[0].sure ? 0 : -1), found.length - 1) } : null;
  }

  moveTo(by, cx) {
    if (this.back) {
      const { stage, prompts, options, at, pick } = this.back;
      if (stage === "pick") this.backed.scroll_to_item(this.back.at = Math.min(Math.max(at + by, 0), prompts.length - 1));
      if (stage === "options") this.back.pick = (pick + by + options.length + 1) % (options.length + 1);
      return cx.notify();
    }
    const now = this.commandsNow();
    if (!now) return;
    this.at = (Math.max(now.at, by > 0 ? -1 : 0) + by + now.found.length) % now.found.length;
    this.listed.scroll_to_item(this.at);
    cx.notify();
  }

  complete(command, cx) {
    const now = this.commandsNow();
    const c = command ?? now?.found[Math.max(0, now.at)];
    if (!c) return;
    const text = `/${c.name} `;
    this.input.set_value(text);
    this.input.set_selected_range({ start: text.length, end: text.length });
    this.of(this.key).draft = text;
    this.input.focus();
    cx.notify();
  }

  // Herdr gives the keyboard to the pane's terminal, also when a dialog over it closes: while the chat
  // covers the terminal it takes it from there, but not from an open dialog, or from what was clicked
  // in the side panel or in the conversation (a selection).
  keepKeyboard(p, shown, cx) {
    const mine = shown && p.focused;
    const now = Date.now();
    if (mine !== this.mine) {
      this.mine = mine;
      this.lost = 0;
      this.until = mine ? now + 250 : 0;
      if (!mine && this.typing && p.focused) run("pane.focus", { pane: p.pane });
    }
    if (!mine) return;
    if (this.typing) {
      this.lost = 0;
      this.had = true;
      return;
    }
    if (now < this.until) return this.input.focus();
    if (this.had) {
      this.had = false;
      this.lost = now;
      this.elsewhere = now - (this.pressed ?? 0) < 400;
      this.look = now + 60;
    }
    if (!this.lost || this.checking || now < this.look || window()?.active === false) return;
    this.checking = true;
    cx.spawn(async (cx) => {
      const open = await dialogOpen().catch(() => false);
      this.checking = false;
      if (!this.mine || this.typing || !this.lost) return;
      if (open) {
        this.elsewhere = false;
        this.look = Date.now() + 250;
      } else {
        this.lost = 0;
        if (!this.elsewhere) this.input.focus();
      }
      cx.notify();
    });
  }

  of(key) {
    return (memory[key] ??= { path: null, start: 0, offset: null, items: [], tools: [], results: {}, ids: new Set(), live: null, sent: [], page: PAGE, error: "", scroll: ScrollHandle.new(), stick: true, y: 0, place: null, draft: "", folds: {}, reader: null });
  }

  take(m, data, front = false) {
    if (data.again) Object.assign(m, { items: [], tools: [], results: {}, ids: new Set() });
    const fresh = [];
    for (const it of data.items) {
      if (it.k === "result") {
        m.results[it.id] = it;
        continue;
      }
      if (m.ids.has(it.id)) continue;
      m.ids.add(it.id);
      fresh.push(it);
      if (it.k === "tool") m.tools.push(it);
      if (it.k === "prompt") m.sent = settle(m.sent, it);
    }
    m.items = front ? [...fresh, ...m.items] : [...m.items, ...fresh];
    if (data.path) m.path = data.path;
    if (data.start != null && (front || m.offset === null || data.again)) Object.assign(m, { start: data.start, tip: data.tip });
    if (!front) m.offset = data.path ? data.offset : null;
    return data.items.length > 0;
  }

  prepareImages(data, on, cx) {
    const images = data.items.flatMap((it) => it.images ?? []);
    if (images.length) cx.spawn((cx) => prepare(images, on, () => cx.notify()));
  }

  // Stays at the end as the conversation grows, until you scroll up; back at the end it does again.
  // Asked again each tick while there's more below: Markdown gets its height a frame after it's drawn.
  keepPlace(m, cx) {
    const [y, view, all] = [m.scroll.offset().y, m.scroll.viewport_size().height, m.scroll.content_size().height];
    if (!view) return;
    const below = all - view - y;
    if (below < 24) m.stick = true;
    else if (y < m.y - 1) m.stick = false;
    m.y = y;
    if ((m.stick && below >= 24) || (m.place && Date.now() < m.place.until)) cx.notify();
  }

  // Reads a session while it's the one shown: all the time while Claude works (chat.mjs waits for
  // more, so nothing polls), else only when its status or turn has changed.
  follow(key, address, sid, cx) {
    this.following = key;
    const m = this.of(key);
    m.reader = this;
    const on = machineOf(address);
    const terminal = localOf(address);
    const live = () => this.key === key && this.up && m.reader === this;
    cx.spawn(async (cx) => {
      let seen = null;
      let busyAt = 0;
      let idleSince = Date.now();
      try {
        while (live()) {
          const t = terminals().find((x) => x.address === address);
          const status = this.status(address);
          const now = `${status} ${t?.turn}`;
          if (status === "working" || status === "blocked" || m.sent.some((s) => !s.error && !s.lost)) busyAt = Date.now();
          if (status === "working" || status === "blocked") idleSince = Date.now();
          if (lose(m.sent, idleSince)) cx.notify();
          const busy = Date.now() - busyAt < 4000;
          if (m.offset !== null && !busy && now === seen && !m.redo) {
            await cx.sleep(250);
            continue;
          }
          seen = now;
          try {
            const ask = { sid, was: sessionIn(t)?.was, path: m.path, terminal };
            const anew = m.redo;
            m.redo = false;
            if (m.offset !== null && !anew) Object.assign(ask, { from: m.offset, last: m.items.findLast((it) => it.k === "prompt" && !it.local)?.id }, busy && { wait: status === "working" ? WAIT : 2000, ...(on && { live: m.live?.stamp ?? 0 }) });
            else if (busy && !anew) ask.wait = 1000;
            const first = m.offset === null;
            const data = await readChat(ask, on);
            // Gone back to an earlier message meanwhile: what's shown may be gone.
            if (anew) data.again = true;
            else if (m.mark !== undefined && data.mark !== undefined && data.mark !== m.mark) m.redo = true;
            m.mark = data.mark ?? m.mark;
            const more = this.take(m, data) || anew;
            this.prepareImages(data, on, cx);
            if (on && data.live && data.live.stamp !== m.live?.stamp) m.live = data.live;
            m.ready = true;
            m.error = "";
            if (more || on || first) cx.notify();
            if (!data.path) await cx.sleep(700);
          } catch (e) {
            m.error = String(e?.message ?? e);
            m.ready = true;
            cx.notify();
            await cx.sleep(3000);
          }
        }
      } finally {
        if (this.following === key) this.following = null;
      }
    });
    if (!on) this.followLive(key, m, terminal, sid, cx);
  }

  // The reply being written, here: its file as it changes. (From another machine it comes with the reads.)
  followLive(key, m, terminal, sid, cx) {
    const dir = `${home()}/.cache/herdr-chat/${terminal}`;
    this.watch?.cancel();
    const mine = (this.watching = {});
    cx.spawn(async (cx) => {
      while (this.watching === mine && this.key === key && this.up && m.reader === this) {
        try {
          const watch = (this.watch = watchFolder(dir));
          const text = await readTextFile(`${dir}/live.json`);
          if (text && text !== m.liveText) {
            m.liveText = text;
            const said = JSON.parse(text);
            m.live = said.sid === sid ? said : null;
            cx.notify();
          }
          const back = await readTextFile(`${dir}/back.json`).catch(() => "");
          if (back && back !== m.backText) {
            m.backText = back;
            const said = JSON.parse(back);
            if (said.sid === sid && m.mark !== undefined && said.at !== m.mark) m.redo = true;
          }
          await watch;
        } catch {
          await cx.sleep(300);
        }
      }
    });
  }

  // What was first stays on the screen, under what came before it.
  earlier(m, cx) {
    const blocks = blocksOf(m.items, chatSettings()).length;
    const shown = Math.min(blocks, m.page);
    const more = () => {
      m.page += PAGE;
      m.stick = false;
      m.place = { shown, until: Date.now() + 500 };
      cx.notify();
    };
    if (blocks > m.page || m.start === 0) return more();
    if (m.loading) return;
    m.loading = true;
    const t = this.terminal();
    const sid = this.key.slice(this.key.indexOf("/") + 1);
    cx.spawn(async (cx) => {
      try {
        const data = await readChat({ sid, was: sessionIn(t)?.was, path: m.path, before: m.start, tip: m.tip }, machineOf(t.address));
        this.take(m, data, true);
        this.prepareImages(data, machineOf(t.address), cx);
        m.page += PAGE;
        m.stick = false;
        m.place = { shown, until: Date.now() + 500 };
      } catch (e) {
        m.error = String(e?.message ?? e);
      }
      m.loading = false;
      cx.notify();
    });
  }

  isOpen(id, byDefault) {
    return this.of(this.key).folds[id] ?? byDefault;
  }

  toggle(id, open) {
    this.of(this.key).folds[id] = !open;
  }

  send(cx) {
    if (this.back) return this.chooseBack(cx);
    const t = this.terminal();
    const list = this.commandsNow();
    const text = list && list.at >= 0 ? `/${list.found[list.at].name}` : this.input.value().replace(/\s+$/, "");
    if (!t || !text.trim()) return;
    // Which session it runs isn't known until a moment after Claude starts.
    const m = this.key ? this.of(this.key) : { sent: [] };
    // What's typed now would answer the request.
    if (this.status(t.address) === "blocked") {
      m.failed = "Answer Claude's request first.";
      return cx.notify();
    }
    if (/^\s*\/(?:rewind|checkpoint)$/.test(text) && this.key) {
      this.input.set_value("");
      return this.goBack(null, cx);
    }
    const entry = { text, at: Date.now(), queued: this.status(t.address) === "working", command: /^\s*\/[\w:-]+(?:\s|$)/.test(text) };
    m.sent.push(entry);
    this.input.set_value("");
    m.draft = "";
    m.stick = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const shown = entry.command && this.showScreen(t.address, m, entry, cx);
      let error;
      try {
        await this.closing;
        // Just after Claude starts hc may type nothing yet, and says so.
        do error = await hcAs(["send", t.address, "--", text]);
        while (/ is still starting/.test(error) && Date.now() - entry.at < 30000);
      } catch (e) {
        error = String(e?.message ?? e);
      }
      if (error) {
        entry.error = error;
        if ((!this.key || this.of(this.key) === m) && !this.input.value()) {
          this.input.set_value(text);
          m.sent = m.sent.filter((s) => s !== entry);
          m.failed = error;
        }
      } else {
        m.failed = "";
        entry.done = Date.now();
        // A command may leave no prompt in the transcript, so its bubble goes by itself.
        if (entry.command) {
          await shown;
          m.sent = m.sent.filter((s) => s !== entry);
        }
      }
      cx.notify();
    });
  }

  // Esc as in the terminal: closes what's open here, else stops Claude, and twice goes back to an earlier message.
  escape(cx) {
    if (this.back) return this.leaveBack(cx);
    if (this.commandsNow()) {
      this.closed = true;
      return cx.notify();
    }
    const t = this.terminal();
    if (!t || !this.key || this.stopping) return;
    if (this.isBusy(t.address)) return this.stop(cx);
    if (Date.now() < (this.once ?? 0)) return this.goBack(null, cx);
    this.once = Date.now() + TWICE;
    cx.notify();
    cx.spawn(async (cx) => {
      await cx.sleep(TWICE + 20);
      cx.notify();
    });
  }

  isBusy(address) {
    return ["working", "blocked"].includes(this.status(address));
  }

  // A terminal as rewind.js works it.
  hands(address, cx) {
    return {
      read: async () => (await hc(["read", address])).stdout,
      keys: (...names) => hcAs(["keys", address, ...names]),
      type: (text) => hcAs(["send", address, "--", text]),
      interrupt: () => hcAs(["interrupt", address]),
      sleep: (ms) => cx.sleep(ms),
    };
  }

  askAbout(key, m, address, what) {
    const t = terminals().find((x) => x.address === address);
    return readChat({ sid: key.slice(key.indexOf("/") + 1), was: sessionIn(t)?.was, path: m.path, terminal: localOf(address), ...what }, machineOf(address));
  }

  stop(cx) {
    const t = this.terminal();
    if (!t || !this.isBusy(t.address) || this.stopping) return;
    const [key, address, from] = [this.key, t.address, Date.now()];
    this.stopping = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const term = this.hands(address, cx);
        await rewind.stop(term);
        while (this.isBusy(address) && Date.now() - from < 5000) await cx.sleep(50);
        await cx.sleep(200);
        // Stopped before it said anything, Claude takes the message back into its prompt: it goes into this one.
        const box = key && rewind.boxIn(await term.read());
        if (box) {
          const last = (await this.askAbout(key, this.of(key), address, { prompts: true })).prompts.at(-1);
          if (last && !last.said && rewind.isBack(box, last.text)) await this.tookBack(key, address, last.id, from, cx);
        }
      } catch {}
      this.stopping = false;
      cx.notify();
    });
  }

  canGoBack(b) {
    return !b.local && !this.back && !this.stopping && Boolean(this.address) && !this.isBusy(this.address);
  }

  // Lists your messages to go back to before one of them, or goes on with that one.
  goBack(id, cx) {
    const t = this.terminal();
    if (!t || !this.key || this.back) return;
    this.once = 0;
    const m = this.of(this.key);
    if (this.isBusy(t.address)) {
      m.note = "Stop Claude first (esc).";
      return cx.notify();
    }
    const prompts = m.items.filter((it) => it.k === "prompt" && !it.local);
    const back = { key: this.key, address: t.address, stage: "pick", prompts, at: prompts.length - 1, typed: this.input.value() };
    this.back = back;
    m.note = "";
    this.backed.scroll_to_item(back.at);
    // Those here may not be all.
    back.all = this.askAbout(back.key, m, back.address, { prompts: true }).then(({ prompts }) => {
      const now = back.prompts[back.at]?.id;
      const at = prompts.findIndex((p) => p.id === now);
      Object.assign(back, { prompts, at: at < 0 ? prompts.length - 1 : at });
      if (!prompts.length && this.back === back) {
        this.back = null;
        m.note = "There's no message to go back to yet.";
      }
      this.backed.scroll_to_item(back.at);
      cx.notify();
    });
    back.all.catch(() => {});
    this.input.focus();
    if (id) this.askBack(id, cx);
    cx.notify();
  }

  // Has Claude say what it can restore for a message.
  askBack(id, cx) {
    const back = this.back;
    Object.assign(back, { stage: "opening", id });
    cx.notify();
    cx.spawn(async (cx) => {
      const term = this.hands(back.address, cx);
      try {
        await back.all;
        const i = back.prompts.findIndex((p) => p.id === id);
        if (i < 0) throw new Error("Claude can't go back to before that message: the conversation was compacted since.");
        await this.closing;
        if (this.back !== back) return;
        const shown = await rewind.openFor(term, back.prompts, i);
        if (this.back !== back) return void (await (this.closing = rewind.close(term)));
        Object.assign(back, { stage: "options", shown, notes: shown.notes, options: shown.options.filter((o) => /^Restore /.test(o.text)), pick: 0 });
      } catch (e) {
        await this.failBack(back, term, e);
      }
      cx.notify();
    });
  }

  // What's still open in the terminal then comes up, to go on there.
  async failBack(back, term, e) {
    const left = this.back !== back;
    if (!left) this.back = null;
    this.of(back.key).note = String(e?.message ?? e);
    if (left) await rewind.close(term).catch(() => {});
    else if (rewind.isOpen(await term.read().catch(() => ""))) hold(back.address, { screen: true });
  }

  chooseBack(cx) {
    const { stage, prompts, at, options, pick } = this.back;
    if (stage === "pick" && prompts[at]) this.askBack(prompts[at].id, cx);
    if (stage === "options") (options[pick] ? this.restore(options[pick], cx) : this.leaveBack(cx));
  }

  restore(option, cx) {
    const back = this.back;
    if (back?.stage !== "options") return;
    const from = Date.now();
    back.stage = "going";
    cx.notify();
    cx.spawn(async (cx) => {
      const term = this.hands(back.address, cx);
      try {
        await rewind.press(term, back.shown, option.n);
        if (/conversation/.test(option.text)) await this.tookBack(back.key, back.address, back.id, from, cx);
        if (this.back === back) this.back = null;
      } catch (e) {
        await this.failBack(back, term, e);
      }
      cx.notify();
    });
  }

  // Claude has put a message back in its prompt: it goes into the input here, over what's typed there. One with
  // images stays in the terminal, as only that prompt has them.
  async tookBack(key, address, id, from, cx) {
    const m = this.of(key);
    await cx.sleep(150);
    const { text, images } = await this.askAbout(key, m, address, { undo: id, since: from });
    Object.assign(m, { sent: [], redo: true, stick: true });
    if (images) return hold(address, { turn: terminals().find((x) => x.address === address)?.turn });
    const emptied = await rewind.empty(this.hands(address, cx), text);
    const here = this.key === key;
    const now = [text, here ? this.input.value() : m.draft].filter((s) => s?.trim()).join("\n\n");
    m.draft = now;
    if (here) {
      if (this.back) this.back.typed = now;
      this.input.set_value(now);
      this.input.set_selected_range({ start: text.length, end: text.length });
      this.input.focus();
    }
    if (!emptied) m.note = "The message is still in Claude's prompt in the terminal too.";
  }

  leaveBack(cx) {
    const back = this.back;
    if (back.stage === "going") return;
    this.back = null;
    if (back.stage === "options") this.closing = rewind.close(this.hands(back.address, cx)).catch(() => {});
    cx.notify();
  }

  // A permission request: its dialog, read off the terminal's screen once it's there. What can't be
  // read as one brings up the terminal.
  lookAtDialog(t, status, cx) {
    const report = t.report ?? {};
    const asks = status === "blocked";
    if (!asks) {
      if (this.card) {
        this.card = null;
        cx.notify();
      }
      return;
    }
    if (this.looking || (this.card?.msg === report.msg && this.card.dialog)) return;
    this.looking = true;
    const tries = this.card?.msg === report.msg ? this.card.tries + 1 : 1;
    cx.spawn(async (cx) => {
      const r = await hc(["read", t.address]).catch(() => null);
      const dialog = r?.code === 0 ? dialogIn(r.stdout) : null;
      this.looking = false;
      if (this.status(t.address) !== "blocked") return;
      this.card = { address: t.address, msg: report.msg, dialog, tries };
      if (!dialog && tries >= 8) hold(t.address, { asked: true });
      cx.notify();
    });
  }

  // Presses the option's number in the terminal, if the dialog there is still the one shown here.
  answer(card, option, cx) {
    if (card.busy) return;
    card.busy = option.n;
    card.note = "";
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await hc(["read", card.address]).catch(() => null);
      const now = r?.code === 0 ? dialogIn(r.stdout) : null;
      if (!sameDialog(now, card.dialog)) {
        card.busy = null;
        if (now) Object.assign(card, { dialog: now, note: "Claude's request changed. Check it again." });
        else if (this.card === card) this.card = null;
        return cx.notify();
      }
      const error = await hcAs(["keys", card.address, String(option.n)]).catch((e) => String(e?.message ?? e));
      if (error) Object.assign(card, { busy: null, note: error });
      else {
        await cx.sleep(1500);
        if (this.card === card) this.card = null;
      }
      cx.notify();
    });
  }

  cardRow(card, m, t, cfg) {
    const call = askedCall(card.msg, m.tools, m.results);
    const lines = card.dialog.body.split("\n");
    const question = lines.at(-1).trim() || "Claude needs your permission";
    const option = (o, i) => h_flex().id(`opt-${o.n}`).w_full().min_h(34).px(12).py(7).gap(10).items_start().rounded(9).border_1()
      .border_color(i ? t.border : t.accent).cursor_pointer().hover((s) => s.bg(t.hover)).text_color(t.foreground)
      .when(Boolean(card.busy) && card.busy !== o.n, (el) => el.opacity(0.4))
      .on_click((_e, cx) => this.answer(card, o, cx))
      .child(div().flex_1().min_w(0).child(o.text));
    return v_flex().id("ask").w_full().p(14).gap(10).rounded(14).border_1().border_color(t.blocked).bg(t.surface).text_size(cfg.size - 0.5)
      .child(h_flex().gap(8).items_center()
        .child(div().size(7).flex_none().rounded(4).bg(t.blocked))
        .child(div().flex_1().min_w(0).font_medium().text_color(t.foreground).child(question))
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child(call?.name ?? "")))
      .child(v_flex().id("ask-what").w_full().max_h(280).overflow_y_scrollbar()
        .child(call ? callDetail(call, null, t, cfg.size - 2) : callDetail({ id: "ask", input: { command: lines.slice(0, -1).join("\n").trimEnd() } }, null, t, cfg.size - 2)))
      .child(v_flex().w_full().gap(6).children(card.dialog.options.map(option)))
      .when(Boolean(card.note), (el) => el.child(div().text_size(12).text_color(t.blocked).child(card.note)));
  }

  header(term, s, status, t) {
    const color = { working: t.working, blocked: t.blocked, done: t.done }[status] ?? t.idle;
    return h_flex().h(34).flex_none().px(14).gap(9).items_center().border_b_1().border_color(t.border)
      .child(status === "working" ? svg(icon("spinner")).size(12).flex_none().text_color(t.working).spin(900) : div().size(8).flex_none().rounded(4).bg(color))
      .child(div().min_w(0).max_w(460).truncate().text_size(13).font_medium().text_color(t.foreground).child(term.title || "Claude"))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child([machineOf(term.address), tilde(s?.cwd ?? "", machineOf(term.address))].filter(Boolean).join(" · ")))
      .child(h_flex().id("to-terminal").flex_none().h(24).px(8).gap(6).items_center().rounded(6).text_size(12).text_color(t.dim).cursor_pointer()
        .hover((st) => st.bg(t.hover).text_color(t.foreground)).tooltip("Show this terminal (⌘I for the chat again)")
        .on_click(() => hold(term.address, {}))
        .child(svg(icon("terminal")).size(12)).child("Terminal"));
  }

  composer(term, status, m, t, cfg) {
    const l = term.labels ?? {};
    const facts = [l["claude.model"], l["claude.effort"], l["claude.context"] && `${Math.round(Number(l["claude.context"]))}% context`].filter(Boolean).join(" · ");
    const working = status === "working";
    const busy = working || status === "blocked";
    const text = this.input.value();
    const typed = text.trim().length > 0;
    const running = text.match(/^\/(\S+)\s/)?.[1];
    const hint = running && m?.commands?.find((c) => c.name === running);
    const list = this.commandsNow();
    const button = (id, tip, bg, color, glyph, on) => div().id(id).size(28).flex_none().flex().items_center().justify_center().rounded(9).bg(bg).tooltip(tip).cursor_pointer().on_click(on).child(glyph(color));
    const box = v_flex().id("composer").w_full().px(6).pt(6).pb(6).gap(4).on_click(() => this.input.focus()).rounded(16).border_1().border_color(t.input).bg(t.surface)
      .on_drop((e, cx) => { this.input.replace(e.paths.map((p) => (/\s/.test(p) ? `"${p}"` : p)).join(" ") + " "); this.input.focus(); cx.notify(); })
      .child(div().w_full().px(10).pt(6).child(Textarea.new(this.input).w_full().text_size(cfg.size).text_color(t.foreground)))
      .child(h_flex().w_full().pl(10).gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(m?.failed || m?.note ? t.blocked : t.dim).child(m?.failed ? `Not sent. ${m.failed}` : m?.note ? m.note : this.stopping ? "Stopping…" : Date.now() < this.once ? "Esc again to go back to an earlier message" : hint ? [hint.hint, hint.description.replace(/\s+/g, " ")].filter(Boolean).join(" · ") : facts))
        .when(busy, (el) => el.child(button("stop", "Stop (esc)", t.hover, t.foreground, (c) => div().size(9).rounded(2).bg(c), (_e, cx) => this.stop(cx))))
        .when(!busy || typed, (el) => el.child(button("send", working ? "Queue it (↵)" : "Send (↵)", typed ? t.accent : t.hover, typed ? t.accent_foreground : t.dim,
          (c) => div().text_size(15).font_semibold().text_color(c).child("↑"), (_e, cx) => this.send(cx)))));
    const over = { bottom: (this.boxed ?? 90) + 6, height: Math.max(80, Math.min(330, (this.height ?? 400) - (this.boxed ?? 90) - 70)) };
    return div().w_full().relative().when(Boolean(list || this.back), (el) => el.key_context("JjChatCommands"))
      .child(box.on_size_change((size) => { this.boxed = size.height / (settings().zoom || 1); this.wide = size.width / (settings().zoom || 1); }))
      .when(Boolean(this.back), (el) => el.child(backPanel(this.back, t, { ...over, scroll: this.backed, pick: (id, cx) => this.askBack(id, cx), choose: (o, cx) => this.restore(o, cx), leave: (cx) => this.leaveBack(cx) })))
      .when(Boolean(list) && !this.back, (el) => el.child(commandList(list.found, list.at, t, { ...over, scroll: this.listed, pick: (c, cx) => this.complete(c, cx) })));
  }

  render() {
    if (props()?.ruler) return div().id("chat-ruler").size_full().on_size_change((size) => { area.height = size.height; });
    if (!shared("chat.on")) return div();
    const now = look();
    const p = paneOf(now, props()?.pane);
    const term = p && this.terminal(now);
    const height = term && (this.height ?? heightOf(now, p));
    if (!height) return div();
    const t = theme();
    const cfg = chatSettings();
    const s = sessionIn(term);
    const status = this.status(term.address, now);
    const m = this.key ? this.of(this.key) : null;
    // A press here is the chat's, not the terminal's under it. Selecting text takes the keyboard too.
    const press = (_e, cx) => {
      this.pressed = Date.now();
      if (!p.focused) run("pane.focus", { pane: p.pane });
      cx.stop_propagation();
    };
    const body = v_flex().id("jj-chat").key_context("JjChat").absolute().bottom(0).left(0).w_full().h(height).overflow_hidden().bg(t.background)
      .rounded(Math.max(0, (frame().radius ?? 0) - 1)).border_1().border_color(p.focused ? t.accent : t.background)
      .on_mouse_down("left", press).on_mouse_down("right", press).on_mouse_down("middle", press)
      .on_scroll_wheel((_e, cx) => cx.stop_propagation())
      .on_mouse_down_out((e) => { if (e.bounds && e.position.x > e.bounds.x + e.bounds.width) this.pressed = Date.now(); })
      .on_action("jj_chat_send", (_e, cx) => this.send(cx))
      .on_action("jj_chat_newline", (_e, cx) => { this.input.replace("\n"); cx.notify(); })
      .on_action("jj_chat_prev", (_e, cx) => this.moveTo(-1, cx))
      .on_action("jj_chat_next", (_e, cx) => this.moveTo(1, cx))
      .on_action("jj_chat_complete", (_e, cx) => this.complete(null, cx))
      .on_action("jj_chat_stop", (_e, cx) => this.escape(cx));
    const root = (...children) => div().relative().size_full().child(body.children(children));

    const working = status === "working";
    const all = m ? blocksOf(m.items, cfg) : [];
    const blocks = m ? all.slice(-m.page) : [];
    const said = m?.live;
    const recent = said?.text ? m.items.slice(-12).some((it) => it.k === "text" && it.at >= said.from / 1000 - 2 && it.text.startsWith(said.text.trim().slice(0, 160))) : true;
    const live = said?.text && !recent && (working || status === "blocked") ? said.text : "";
    const report = term.report ?? {};
    const doing = working ? (said && !said.done && said.tool ? `Preparing ${said.tool}…` : live ? "" : report.msg || "Thinking…") : "";
    const earlier = m && (all.length > blocks.length || m.start > 0) && h_flex().w_full().justify_center()
      .child(div().id("earlier").px(10).py(4).rounded(7).text_size(12).text_color(t.dim).cursor_pointer().hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.earlier(m, cx)).child(m.loading ? "Loading…" : "Show earlier"));
    const rows = [
      ...(earlier ? [earlier] : []),
      ...blocks.map((b) => blockRow(this, b, m, t, cfg, working || status === "blocked")),
      ...(live ? [div().w_full().px(8).py(3).child(markdown("live", live, t, cfg))] : []),
      ...(m?.sent ?? []).map((x, i) => div().w_full().pt(10).pb(4).opacity(0.65).child(bubble(`sent-${i}`, x.text, t, cfg, x.error || (x.lost ? "Not in the conversation: see Claude's prompt in the terminal" : x.queued ? "Queued" : "Sending…")))),
      ...(doing ? [h_flex().w_full().h(28).px(8).gap(8).items_center().text_size(cfg.size - 1.5).text_color(t.dim)
        .child(svg(icon("spinner")).size(12).flex_none().text_color(t.working).spin(900)).child(div().flex_1().min_w(0).truncate().child(doing))] : []),
      div().h(1).w_full().flex_none(),
    ];
    if (m?.place && Date.now() < m.place.until) m.scroll.scroll_to_item((rows[0] === earlier ? 1 : 0) + Math.max(0, blocks.length - m.place.shown));
    else if (m?.stick) m.scroll.scroll_to_item(rows.length - 1);
    const column = (el) => h_flex().w_full().flex_none().justify_center().px(16).child(el.w_full().max_w(cfg.width));
    const empty = m && !m.items.length && !m.sent.length;
    return root(
      this.header(term, s, status, t),
      m && !empty
        ? v_flex().id(`list-${this.key}`).flex_1().min_h(0).w_full().py(14).gap(4).overflow_y_scrollbar().track_scroll(m.scroll).children(rows.map((r) => column(div().child(r))))
        : v_flex().flex_1().min_h(0).items_center().justify_center().gap(6).text_color(t.dim)
          .child(div().text_size(17).text_color(t.muted).child(m?.error || (m && !m.ready) ? "" : "What are we working on?"))
          .child(div().max_w_full().px(16).truncate().text_size(12.5).child(m?.error || (m && !m.ready ? "Reading the conversation…" : tilde(s?.cwd ?? "", machineOf(term.address))))),
      div().w_full().flex_none().pb(14).pt(4).child(column(v_flex().gap(8)
        .when(Boolean(this.card?.dialog) && status === "blocked", (el) => el.child(this.cardRow(this.card, m, t, cfg)))
        .child(this.composer(term, status, m, t, cfg)))),
    );
  }
}
