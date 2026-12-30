// The chat view: the Claude session in the shown tab as a conversation, in place of its terminal
// (the layout's main-stack), with an input that types into that terminal. Claude runs there as
// always; this draws its transcript (chat.mjs, by session.js) and, while it writes, the reply so far
// (live.json, from the herdr-status Claude Code mod's chat.ts). jj-tabs/chat.js switches between the
// two and says whose session it is, shared("chat.terminal"). A permission request shows as a card
// with the terminal dialog's own options (ask.js); other questions bring up the terminal.
// How it looks is shared("jj-chat") (settings.js), from the sliders dialog's Chat tab.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, Textarea, TextareaState } from "gpui-base";
import { agents, focused, hc, home, layout, nextCommand, panes, readTextFile, run, setShared, shared, terminals, theme, watchFolder, window } from "herdr";
import { askedCall, dialogIn, inTerminal, sameDialog } from "./ask.js";
import { blockRow, blocksOf, bubble, callDetail, markdown } from "./rows.js";
import { hcAs, localOf, machineOf, readChat, sessionIn, tilde } from "./session.js";
import { chatSettings } from "./settings.js";

const icon = (name) => `mods/workspace-chrome/${name}.svg`;
const PAGE = 80; // blocks drawn, and as many more for each "Show earlier"
const WAIT = 20000;
// Commands that open a screen of their own in the terminal: it's brought up for them.
const SCREENS = new Set("add-dir agents config context doctor export help hooks ide login mcp memory model output-style permissions plugin privacy-settings resume rewind sandbox settings skills stats status statusline tasks terminal-setup theme tui usage vim".split(" "));

// What's known of each session, kept past a reload of the layout: { path, start, offset, items,
// tools, results, live, sent, page, more, error, scroll, draft }.
const memory = {};

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

const isUp = () => {
  const stack = find(layout(), "main-stack");
  return !stack || stack.active === "chat";
};

let bound = false;

export default class Chat extends View {
  init(_props, cx) {
    this.key = null;
    this.up = false;
    this.folds = {};
    this.card = null;
    this.input = TextareaState.new({ placeholder: "Message Claude", rows: 1 });
    this.input.set_auto_grow(1, 12);
    this.input.on("change", (_e, cx) => {
      if (this.key) this.of(this.key).failed = "";
      cx.notify();
    });
    this.input.on("focus", () => { this.typing = true; });
    this.input.on("blur", () => { this.typing = false; });
    this.input.on("submit", (e, cx) => { if (!e?.shift) this.send(cx); });
    if (!bound) {
      // The input's own bindings are deeper than this view's, so these name it.
      for (const context of ["JjChat", "JjChat > Input"]) {
        try {
          cx.bind_keys([
            { keystroke: "enter", action: "jj_chat_send", context },
            { keystroke: "shift-enter", action: "jj_chat_newline", context },
            { keystroke: "escape", action: "jj_chat_stop", context },
          ]);
          bound = true;
        } catch {}
      }
    }
    cx.timer.every(60, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") this.input.focus();
        if (command === "stop") this.stop(cx);
        cx.notify();
      }
    });
  }

  terminal() {
    const address = shared("chat.terminal");
    return terminals().find((t) => t.address === address && t.state === "live") ?? null;
  }

  status(address) {
    return agents().find((a) => a.address === address)?.status ?? null;
  }

  // Follows what's shown: another session, the chat coming up or going away, a permission request.
  tick(cx) {
    const t = this.terminal();
    const sid = t && sessionIn(t)?.sid;
    const key = sid ? `${machineOf(t.address) ?? ""}/${sid}` : null;
    const up = isUp() && window()?.visible !== false;
    const shown = isUp();
    if (key !== this.key) {
      if (this.key && memory[this.key]) memory[this.key].draft = this.input.value();
      this.key = key;
      this.card = null;
      if (key) this.input.set_value(this.of(key).draft);
      this.focusNext = shown;
      cx.notify();
    }
    if (shown !== this.shown) {
      this.shown = shown;
      if (shown) this.focusNext = true;
      else if (this.typing) {
        const pane = focused()?.pane;
        if (pane) run("pane.focus", { pane });
        else this.input.blur();
      }
    }
    if (this.focusNext && shown) {
      this.focusNext = false;
      this.input.focus();
    }
    this.up = up;
    if (up && key && this.following !== key) this.follow(key, t.address, sid, cx);
    if (up && key) {
      this.lookAtDialog(t, cx);
      this.keepPlace(this.of(key), cx);
    }
  }

  of(key) {
    return (memory[key] ??= { path: null, start: 0, offset: null, items: [], tools: [], results: {}, ids: new Set(), live: null, sent: [], page: PAGE, error: "", scroll: ScrollHandle.new(), stick: true, y: 0, place: null, draft: "" });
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
      if (it.k === "prompt") m.sent = m.sent.filter((s) => s.text.trim() !== it.text.trim() || it.at * 1000 < s.at - 5000);
    }
    m.items = front ? [...fresh, ...m.items] : [...m.items, ...fresh];
    if (data.path) m.path = data.path;
    if (data.start != null && (front || m.offset === null || data.again)) m.start = data.start;
    if (!front) m.offset = data.path ? data.offset : null;
    return data.items.length > 0;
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
    const on = machineOf(address);
    const terminal = localOf(address);
    const live = () => this.key === key && this.up;
    cx.spawn(async (cx) => {
      let seen = null;
      let busyAt = 0;
      try {
        while (live()) {
          const t = terminals().find((x) => x.address === address);
          const status = this.status(address);
          const now = `${status} ${t?.turn}`;
          if (status === "working" || status === "blocked" || m.sent.some((s) => !s.error)) busyAt = Date.now();
          const busy = Date.now() - busyAt < 4000;
          if (m.offset !== null && !busy && now === seen) {
            await cx.sleep(250);
            continue;
          }
          seen = now;
          try {
            const ask = { sid, path: m.path, terminal };
            if (m.offset !== null) Object.assign(ask, { from: m.offset }, busy && { wait: status === "working" ? WAIT : 2000, ...(on && { live: m.live?.stamp ?? 0 }) });
            else if (busy) ask.wait = 1000;
            const first = m.offset === null;
            const data = await readChat(ask, on);
            const more = this.take(m, data);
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
    const mine = (this.reader = {});
    cx.spawn(async (cx) => {
      while (this.reader === mine && this.key === key && this.up) {
        try {
          const watch = (this.watch = watchFolder(dir));
          const text = await readTextFile(`${dir}/live.json`);
          if (text && text !== m.liveText) {
            m.liveText = text;
            const said = JSON.parse(text);
            m.live = said.sid === sid ? said : null;
            cx.notify();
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
        this.take(m, await readChat({ sid, path: m.path, before: m.start }, machineOf(t.address)), true);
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
    return this.folds[id] ?? byDefault;
  }

  toggle(id, open) {
    this.folds[id] = !open;
  }

  send(cx) {
    const t = this.terminal();
    const text = this.input.value().replace(/\s+$/, "");
    if (!t || !this.key || !text.trim()) return;
    const m = this.of(this.key);
    // What's typed now would answer the request.
    if (this.status(t.address) === "blocked") {
      m.failed = "Answer Claude's request first.";
      return cx.notify();
    }
    const command = text.trim().match(/^\/([\w:-]+)$/)?.[1];
    const entry = { text, at: Date.now(), queued: this.status(t.address) === "working", command: text.trim().startsWith("/") };
    m.sent.push(entry);
    this.input.set_value("");
    m.draft = "";
    m.stick = true;
    cx.notify();
    if (command && SCREENS.has(command)) setShared("chat.hold", { address: t.address, turn: t.turn });
    cx.spawn(async (cx) => {
      let error;
      try {
        error = await hcAs(["send", t.address, "--", text]);
      } catch (e) {
        error = String(e?.message ?? e);
      }
      if (error) {
        entry.error = error;
        if (this.of(this.key) === m && !this.input.value()) {
          this.input.set_value(text);
          m.sent = m.sent.filter((s) => s !== entry);
          m.failed = error;
        }
      } else {
        m.failed = "";
        // A command may leave no prompt in the transcript, so its bubble goes by itself.
        if (entry.command) {
          await cx.sleep(4000);
          m.sent = m.sent.filter((s) => s !== entry);
        }
      }
      cx.notify();
    });
  }

  stop(cx) {
    const t = this.terminal();
    if (!t || this.status(t.address) !== "working" || this.stopping) return;
    this.stopping = true;
    cx.notify();
    cx.spawn(async (cx) => {
      await hcAs(["interrupt", t.address]).catch(() => "");
      this.stopping = false;
      cx.notify();
    });
  }

  // A permission request: its dialog, read off the terminal's screen once it's there. What can't be
  // read as one brings up the terminal.
  lookAtDialog(t, cx) {
    const report = t.report ?? {};
    const asks = this.status(t.address) === "blocked";
    if (!asks) {
      if (this.card) {
        this.card = null;
        cx.notify();
      }
      return;
    }
    if (inTerminal(report.msg)) return this.toTerminal(t);
    if (this.looking || (this.card?.msg === report.msg && this.card.dialog)) return;
    this.looking = true;
    const tries = this.card?.msg === report.msg ? this.card.tries + 1 : 1;
    cx.spawn(async (cx) => {
      const r = await hc(["read", t.address]).catch(() => null);
      const dialog = r?.code === 0 ? dialogIn(r.stdout) : null;
      this.looking = false;
      if (this.status(t.address) !== "blocked") return;
      this.card = { address: t.address, msg: report.msg, dialog, tries };
      if (!dialog && tries >= 8) this.toTerminal(t);
      cx.notify();
    });
  }

  toTerminal(t) {
    if (shared("chat.hold")?.address !== t.address) setShared("chat.hold", { address: t.address, asked: true });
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
    return h_flex().h(40).flex_none().px(16).gap(9).items_center().border_b_1().border_color(t.border)
      .child(status === "working" ? svg(icon("spinner")).size(12).flex_none().text_color(t.working).spin(900) : div().size(8).flex_none().rounded(4).bg(color))
      .child(div().max_w(460).truncate().text_size(13).font_medium().text_color(t.foreground).child(term.title || "Claude"))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child([machineOf(term.address), tilde(s?.cwd ?? "", machineOf(term.address))].filter(Boolean).join(" · ")))
      .child(h_flex().id("to-terminal").flex_none().h(24).px(8).gap(6).items_center().rounded(6).text_size(12).text_color(t.dim).cursor_pointer()
        .hover((st) => st.bg(t.hover).text_color(t.foreground)).tooltip("Show the terminal (⌘I)")
        .on_click(() => run("jj-tabs.chat"))
        .child(svg(icon("terminal")).size(12)).child("Terminal"));
  }

  composer(term, status, m, t, cfg) {
    const l = term.labels ?? {};
    const facts = [l["claude.model"], l["claude.effort"], l["claude.context"] && `${Math.round(Number(l["claude.context"]))}% context`].filter(Boolean).join(" · ");
    const working = status === "working";
    const typed = this.input.value().trim().length > 0;
    const button = (id, tip, bg, color, glyph, on) => div().id(id).size(28).flex_none().flex().items_center().justify_center().rounded(9).bg(bg).tooltip(tip).cursor_pointer().on_click(on).child(glyph(color));
    return v_flex().id("composer").w_full().px(6).pt(6).pb(6).gap(4).on_click(() => this.input.focus()).rounded(16).border_1().border_color(t.input).bg(t.surface)
      .on_drop((e, cx) => { this.input.replace(e.paths.map((p) => (/\s/.test(p) ? `"${p}"` : p)).join(" ") + " "); this.input.focus(); cx.notify(); })
      .child(div().w_full().px(10).pt(6).child(Textarea.new(this.input).w_full().text_size(cfg.size).text_color(t.foreground)))
      .child(h_flex().w_full().pl(10).gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(m?.failed ? t.blocked : t.dim).child(m?.failed ? `Not sent. ${m.failed}` : facts))
        .when(working, (el) => el.child(button("stop", "Stop (esc)", t.hover, t.foreground, (c) => div().size(9).rounded(2).bg(c), (_e, cx) => this.stop(cx))))
        .when(!working || typed, (el) => el.child(button("send", working ? "Queue it (↵)" : "Send (↵)", typed ? t.accent : t.hover, typed ? t.accent_foreground : t.dim,
          (c) => div().text_size(15).font_semibold().text_color(c).child("↑"), (_e, cx) => this.send(cx)))));
  }

  render() {
    const t = theme();
    const cfg = chatSettings();
    const term = this.terminal();
    const s = term && sessionIn(term);
    const status = term && this.status(term.address);
    const m = this.key ? this.of(this.key) : null;
    // Framed as the panes it stands in for.
    const pane = find(layout(), "main")?.content?.pane;
    const root = v_flex().id("jj-chat").key_context("JjChat").size_full().min_h(0).overflow_hidden().bg(t.background)
      .rounded(pane?.radius ?? 0).border_1().border_color(t.border)
      .on_action("jj_chat_send", (_e, cx) => this.send(cx))
      .on_action("jj_chat_newline", (_e, cx) => { this.input.replace("\n"); cx.notify(); })
      .on_action("jj_chat_stop", (_e, cx) => this.stop(cx));
    if (!term) return root.child(div().flex_1()).child(div().w_full().text_center().text_color(t.dim).child("No Claude session here.")).child(div().flex_1());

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
      ...(m?.sent ?? []).map((x, i) => div().w_full().pt(10).pb(4).opacity(0.65).child(bubble(`sent-${i}`, x.text, t, cfg, x.error || (x.queued ? "Queued" : "Sending…")))),
      ...(doing ? [h_flex().w_full().h(28).px(8).gap(8).items_center().text_size(cfg.size - 1.5).text_color(t.dim)
        .child(svg(icon("spinner")).size(12).flex_none().text_color(t.working).spin(900)).child(div().flex_1().min_w(0).truncate().child(doing))] : []),
      div().h(1).w_full().flex_none(),
    ];
    if (m?.place && Date.now() < m.place.until) m.scroll.scroll_to_item((rows[0] === earlier ? 1 : 0) + Math.max(0, blocks.length - m.place.shown));
    else if (m?.stick) m.scroll.scroll_to_item(rows.length - 1);
    const column = (el) => h_flex().w_full().flex_none().justify_center().px(16).child(el.w_full().max_w(cfg.width));
    const empty = m && !m.items.length && !m.sent.length;
    return root
      .child(this.header(term, s, status, t))
      .child(m && !empty
        ? v_flex().id(`list-${this.key}`).flex_1().min_h(0).w_full().py(14).gap(4).overflow_y_scrollbar().track_scroll(m.scroll).children(rows.map((r) => column(div().child(r))))
        : v_flex().flex_1().min_h(0).items_center().justify_center().gap(6).text_color(t.dim)
          .child(div().text_size(17).text_color(t.muted).child(m?.error || (m && !m.ready) ? "" : "What are we working on?"))
          .child(div().text_size(12.5).child(m?.error || (m && !m.ready ? "Reading the conversation…" : tilde(s?.cwd ?? "", machineOf(term.address))))))
      .child(div().w_full().flex_none().pb(14).pt(4).child(column(v_flex().gap(8)
        .when(Boolean(this.card?.dialog) && status === "blocked", (el) => el.child(this.cardRow(this.card, m, t, cfg)))
        .child(this.composer(term, status, m, t, cfg)))));
  }
}
