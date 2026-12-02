// jj workspace dialog: { space, action: "new" | "remove" } or { folder, machine } for a repo
// without a space; optional { name, tab, argv }. A folder in a git repo without jj goes to the
// worktree dialog instead. With no action, or "open", the workspace picker (picker.js).
// { action: "remove", closed: true } is jj-spaces' question when a workspace's last pane closed.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, spaces, panes, exec, home } from "herdr";
import { HOOK, askRemove, closeIn, openIn, place, repoOf, slug, spaceOf, tilde, workspaces } from "./repo.js";
import { pickInit, pickRender } from "./picker.js";

export default class JjWorkspace extends View {
  init(_props, cx) {
    this.picking = !props()?.action || props().action === "open";
    if (this.picking) return pickInit(this, cx);
    this.on = this.space()?.machine;
    this.userHome = this.on ? null : home();
    this.text = props()?.name ?? "";
    this.input = InputState.new({ value: this.text, placeholder: "workspace name" });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); this.error = ""; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.go(cx));
    this.inputFocused = true;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.handle = cx.focus_handle();
    this.handle.focus(); // the root is mounted from the first frame: keep the keyboard here while loading
    if (props()?.action !== "remove") this.input.focus();
    this.busy = false;
    this.error = "";
    this.repo = undefined; // undefined: looking, null: not in jj
    cx.spawn(async (cx) => {
      try {
        if (this.on) {
          let result;
          try { result = await exec("sh", ["-c", 'printf %s "$HOME"'], { on: this.on }); } catch {}
          if (!result || result.code !== 0 || !result.stdout.trim()) result = await exec("powershell.exe", ["-NoProfile", "-Command", "[Console]::Write($HOME)"], { on: this.on });
          if (result.code !== 0 || !result.stdout.trim()) throw new Error("Could not find the remote home folder.");
          this.userHome = result.stdout.trim().replace(/\\/g, "/");
        }
        this.folder = props()?.folder || place(this.space()) || this.userHome;
        // The repo is set last: Enter does nothing until it is known.
        const repo = await repoOf(this.folder, this.on);
        if (!repo && (await exec("git", ["rev-parse", "--show-toplevel"], { cwd: this.folder, on: this.on })).code === 0) return this.toWorktree();
        this.repo = repo;
        cx.notify();
        // The list (and with it the filter input) only mounts once loading is
        // done, so the keyboard must move there now — a focus call made while
        // loading lands on nothing and the dialog stays keyboard-dead.
        this.handle.focus();
        if (props().action !== "remove") cx.timer.after(100, () => this.input.focus());
        if (props().name) await this.work(cx);
      } catch (error) { this.repo = null; this.error = String(error); cx.notify(); }
    });
  }

  space() {
    const p = props() ?? {};
    return spaces().find((s) => s.id === p.space) ?? (p.folder ? { folder: p.folder, machine: p.machine ?? null, name: "" } : undefined);
  }

  close() {
    closeOverlay(props().overlay);
  }

  toWorktree() {
    const { overlay: _, ...rest } = props();
    this.close();
    openOverlay({ mod: "worktree", kind: "dialog", width: 460, height: 280, props: rest });
  }

  go(cx) {
    if (this.busy || !this.repo) return;
    cx.spawn(async (cx) => this.work(cx));
  }

  async work(cx) {
    if (this.busy || !this.repo) return;
    this.busy = true;
    this.error = "";
    cx.notify();
    try { this.error = props().action === "remove" ? await this.remove() : await this.create(); }
    catch (error) { this.error = String(error); }
    this.busy = false;
    if (!this.error) this.close();
    cx.notify();
  }

  async create() {
    const name = slug(this.text.trim());
    if (!name) return "Type a workspace name.";
    const all = (await workspaces(this.repo, this.on)).filter((w) => w.path);
    const existing = all.find((w) => w.name === name);
    if (existing) {
      this.show(existing, all);
      return "";
    }
    const input = JSON.stringify({ hook_event_name: "WorktreeCreate", cwd: this.repo.top, name });
    const r = await exec("sh", ["-c", 'printf %s "$1" | "$2"', "sh", input, HOOK(this.userHome)], { cwd: this.repo.top, on: this.on, timeout: 600_000 });
    const path = (r.stdout ?? "").trim().split("\n").pop();
    if (r.code !== 0 || !path) return (r.stderr || r.stdout || "").trim().split("\n").pop() || "The WorktreeCreate hook failed.";
    const p = props();
    // Leave spaces unnamed so they follow the workspace folder and nest under the repo.
    run("space.new", { folder: path, machine: this.on ?? "", tab: p.tab, argv: p.argv });
    return "";
  }

  show(c, all) {
    const s = spaceOf(c.path, all, this.on, spaces(), panes());
    if (s) run("space.select", { id: s.id });
    else run("space.new", { folder: c.path, machine: this.on ?? "" });
  }

  // In the background (jj-spaces' sidebar runs `jj ws-rm`), after closing what's open in it.
  async remove() {
    const all = await workspaces(this.repo, this.on);
    const current = all.find((w) => w.current);
    if (!current) return "Couldn't find this workspace in jj workspace list.";
    askRemove([{ on: this.on ?? null, main: this.repo.main, root: current.path, name: current.name }]);
    closeIn(openIn(current.path, all.filter((w) => w.path), this.on, spaces(), panes()), spaces(), panes());
    return "";
  }

  key(e, cx) {
    if (e.key === "escape") return this.close();
    if (e.key === "enter" && props()?.action === "remove") return this.go(cx);
  }

  render(cx) {
    if (this.picking) return pickRender(this, cx);
    const t = theme();
    const remove = props()?.action === "remove";
    const closed = remove && props()?.closed;
    const s = this.space();
    const r = this.repo;
    const title = remove ? `${closed ? "Delete" : "Remove"} jj workspace ${s?.name || (r?.top.split("/").pop() ?? "")}?` : `New jj workspace${r ? ` of ${r.name}` : ""}`;
    const detail =
      r === undefined
        ? "…"
        : r === null
          ? `${this.folder ? tilde(this.folder, this.userHome) : "This folder"} is not in a jj repository.`
          : remove
            ? !r.linked
              ? "This is the repository's main workspace, which jj can't remove."
              : `${closed ? "Its last pane closed. " : ""}${s?.id ? "Closes the space and deletes" : "Deletes"} ${tilde(r.top, this.userHome)} in the background. Its working copy is snapshotted first, so its changes stay in jj log.`
            : `A new space on a workspace in ${tilde(r.main, this.userHome)}/.claude/worktrees/, made by Claude Code's WorktreeCreate hook like \`claude --worktree\`. A name already in use opens that workspace.`;
    const blocked = !r || (remove && !r.linked);
    return v_flex()
      .id("workspace")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .p(16)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .child(div().font_semibold().text_color(t.foreground).child(title))
      .child(div().text_color(t.muted).child(detail))
      .when(!remove && !blocked, (el) =>
        el.child(
          Input.new(this.input)
            .h(32)
            .px(10)
            .items_center()
            .rounded(6)
            .border(1)
            .border_color(this.inputFocused ? t.accent : t.input)
            .bg(t.background)
            .text_color(t.foreground),
        ),
      )
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .child(div().flex_1())
      .child(
        h_flex()
          .justify_end()
          .text_size(11)
          .text_color(t.dim)
          .gap(6)
          .when(this.busy, (el) => el.child(div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)))
          .child(this.busy ? "working…" : blocked ? "esc close" : closed ? "↵ delete · esc keep" : remove ? "↵ remove · esc cancel" : "↵ create · esc cancel"),
      );
  }
}
