# Herdr config

Before changing anything here, read the Herdr app's manual and API types in its
home folder, `~/.config/herdr-app`:

- `~/.config/herdr-app/AGENTS.md`: how layouts, keys, settings and mods work, and
  the `herdr-app` / `hc` commands. Herdr rewrites it on every start, so read it
  there rather than from memory.
- `~/.config/herdr-app/herdr.d.ts` and `gpui-kit.d.ts`: the mod API, which is the
  truth where the manual and code disagree.

## Where the files live

`~/.config/herdr-app` is Herdr's own folder. Only the files in the dots package
`~/dev/dots/herdr/.config/herdr-app` are this setup's: the `jj` layout, `keys.json`,
`settings.json`, `jj-settings.json` (the spacing dialog's hints and links, which
`jj-limits` keeps in sync with `shared()`), this file, the `jj` theme (`themes/jj.json`) and the `mods/jj-*` mods. They're linked into Herdr's folder with
`stow herdr --target ~` from `~/dev/dots`, so edit them in dots and run stow after
adding a file. Everything else in `~/.config/herdr-app` is Herdr's: clone shipped
mods and layouts (`mod.clone`, `layout.clone`) rather than editing them.

More windows onto the same spaces (cmd-shift-n) are more Herdr apps, each with a home
of its own: `new-window.sh` makes `~/.config/herdr-app-2`, `-3`, … with this setup's
files linked from `~/.config/herdr-app`, and opens it. `jj-state.json` there is this
Mac's state the windows share (space colors, folded folders), not in dots.
`HERDR_APP_HOME=~/.config/herdr-app-2 herdr-app status` (or `do`, `ls`, `shot`) asks
that window.

opt+h/j/k/l (`jj-tabs.go-*`) cross between those windows: where `pane.go` finds no pane
further that way, `window-go.sh` (in the main home) asks macOS for the on-screen Herdr
window on that side, brings it to the front through System Events (macOS asks Herdr for
that once) and walks its focus to the pane nearest the edge it came in by.

Links belong to agents. Those added by hand in the link dialog (ctrl-a g for the focused agent, else
one of the shown space's) and a space's Waiting mark (ctrl-a h) aren't in any file: they live in the
`jj-links` herdr-core document on the machine each agent and space is on (`mods/jj-spaces/docs.js`),
so every screen sees the same ones. An agent also has its space's branch's PR and the PRs its Claude
session opened. Its badges are on its own row; a space's row has them only while its agents are
folded away, or its branch's PR when it has no agent. What was once linked to a space goes to its agents.

An agent's entry says which Claude session its links are for (`session`, `pid`), and `jj-tasks` keeps
them by session (`hand`, `hidden`), so a session resumed anywhere on its machine gets them back
(`bindAgent`): a /clear keeps the agent's links, another Claude in the same terminal starts without.
A session from before `hand` was kept gets every link it had. Which session a terminal runs is
`shared("claude.sessions")` (`mods/jj-spaces/claude.js`), read from Claude's `~/.claude/sessions` and
matched by the process's `HC_TERMINAL_ID`: read it with `sessionIn` (a copy is in jj-sessions'
`sessions.js`), not from the `claude.session` label, which only a Claude with the herdr-status mod sets.
One in the background is started with the `HC_TERMINAL_ID` of whichever terminal its daemon came from: that mod
(`terminal.ts`) puts the one showing it there instead, none when none does, for its labels, hooks and commands.
A session moved to the background (← in Claude) goes on as another one with a transcript of its own, which has
the conversation since its last compaction: there the entry's `sid` is that one and `was` the one before, found
through the job the terminal's Claude names (`parkedJobId`) or `claude attach` does. The `pid` stays the terminal's
own, so its links go along. Another background session opened from Claude's list isn't told apart.

Which Claude sessions had which links outlives their terminals: the spaces sidebar keeps
every link a running session has had in the `jj-tasks` herdr-core document on the machine
it runs on, by session id, and shares all machines' as `shared("tasks.sessions")`. The
tasks list (ctrl-a T, `mods/jj-sessions/tasks.js`) shows them by task, and resumes a
session where it ran or (⌘↵) copies it from another machine and resumes it here
(`mods/jj-sessions/sessions.js`).

The session search (cmd-k, ctrl-a w, `mods/jj-sessions/main.js`) also finds a session by its
branches, PRs and issues. `scan.mjs` reads each transcript once in full and then only what was
added (cached in `~/.cache/herdr-jj-sessions.json` on each machine): branches from the jj bookmarks
Claude pushed or set (`gitBranch` is `HEAD` in a jj repo), PRs, issues and Trello cards from the
links in your prompts, Claude's replies and its tool calls (not tool output). The session's links in
`shared("tasks.sessions")` count too, with their titles from `shared("github")`. A running session with
a latest update (its terminal's `report.msg`, the sidebar's second line) shows it under its title,
and it's searched too. Beside its status it says how long since that status changed, as the sidebar
does (`shared("agents.changed")`, which jj-agents stamps). Every result says where it is, then a monitor or server icon in its folder's
color (`folderTint`): its space's folder (`shared("spaces.folder")`), else for an ended session or a PR
the folder whose paths hold its folder or its repo's checkout. ⌃space previews the
selected session: `peek.js`, a jj-sessions dialog `{ peek, query, parent }` over the search, fed by
`peek.mjs` run on the machine the session ran on, opening on the message the search found.
Every preview of a conversation is laid out as the chat view, yours in a bubble on the right and the others'
on the left (`bubbles.js`, copied to jj-spaces): this one, the search's pane, the exposé's agents, and the
comments and reviews of a PR, issue or card (`mine` in `preview-data.js`: GitHub says it, Trello by your id).

It also finds a session by what was said in it: `search.mjs` keeps a SQLite FTS5 index (Node's
`node:sqlite`, 22.13 or newer) of each machine's transcripts in `~/.cache/herdr-jj-sessions.db`, a row
per message: its title, the opening (first prompt and first reply), your prompts, Claude's replies, its
tool calls and their output (the last two capped at 4 KB), ranked in that order. Opening the search
runs `search.mjs index` on every machine (only what was written since; the first build takes ~10 s,
"indexing…" in History meanwhile), and a query that has stayed the same for a tick is asked of every
machine (`search.mjs query`, each word a prefix, a hit a message with every word). A session's best
message shows under its title with its words marked (`quote`), and the session ranks below the title
and fields' matches by that message's kind, then its bm25. The overlay has no frame of Herdr's
(`mod.json`'s `frame: "none"`, as wide as the widest card): it draws its own card, 640 px, or 1180 with
the preview pane (⌃O) beside the list, headed by what the session is linked to (`linksFor`): the selected session's found message between the prompt that
led to it and Claude's reply after it (`search.mjs context`), or with nothing found its opening and
latest prompt and reply. ⌃G puts every result in one list ranked against each other (`flat`): by the
same match score, plus its kind's `WEIGHT` (an agent's 0.5, so it wins a match as good as another
kind's but not a better one: a space's whole name beats an agent's title starting with it), ties by
bm25 and then the groups' order; a Waiting space listed only for its sessions drops out. Whether the
pane starts open and the results in groups are `jj-sessions`' `preview` and `results` in
`jj-settings.json` (the spacing dialog's Sidebar tab, "Session search"). So the list doesn't jump
about while it loads, the search opens with what the last opening had (`memory` in main.js: the
running sessions, each machine's history and gone folders, the pane's contexts) and replaces each as
its fresh answer comes. A running agent the last opening didn't know comes from its terminal's
`claude.session` and `claude.cwd` labels (jj-limits', this Mac's only), else holds its place with its
pane's folder until `live()` knows its session (`known()`).

The board (ctrl-a t, `mods/jj-spaces/board.js`, a jj-spaces overlay) shows every open PR in
its repos and those involving you, their open issues, and a tab per Trello board, each item
with how many PRs, issues and cards it's linked to, its live agents' mark and, by a clock, how many ended sessions had it. Its repos are those the sidebar
finds in its folders (`shared("board.repos")`) and those added in the spacing dialog's Board
tab; the Trello boards there come from `shared("trello.boards")`, which the sidebar lists once
Trello is connected. What's picked is `jj-board` in `jj-settings.json`. ↵ on an item opens the
tasks list for that item alone (`{ tasks: true, url, parent, start }`), whose pick closes the
board too. It also starts a new session in the item's repo, where `shared("board.places")` (the
sidebar's) has it checked out: in the checkout or a new worktree (the WorktreeCreate hook's, then
`claude --worktree`), on a PR's branch. The sidebar links the new session to the item once it
runs (`shared("board.link.ask")`).

Space on the board (ctrl-space in the tasks list) previews the selected PR, issue or card:
`mods/jj-spaces/preview.js`, a jj-spaces overlay `{ preview: url, item? }` fed by
`preview-data.js` (one GraphQL query, or Trello's card API). Its images are downloaded with
curl (a mod's fetch has no bytes) into `jj-cache/preview` in Herdr's home, GitHub's through the
signed URLs in `bodyHTML`, Trello's with its key and token. `image()` keeps its height when it's made
narrower, so `sips` says how big each one is and preview.js fits it to its bubble.

The exposé (cmd-e, `jj-spaces.expose`, or the grid button beside the sidebar's filter; again closes it,
`shared("expose.open")`) lays every space the sidebar lists out as a card; cmd-shift-e
(`jj-spaces.expose-folder`, or shift-click) only those in the shown space's folder (or Waiting, or Other),
and either key over an open one of the other scope switches it in place (`shared("expose.scope")`). What's
open is `expose.open` only while that overlay is in expose.js' `live` set (`exposeOpen`): the value alone can
outlive its overlay, since `shared` is kept on disk and a closing copy's timers run on for a moment: `mods/jj-spaces/expose.js`, a
jj-spaces overlay `{ expose: true }` drawing its own card (`frame: "none"`). The spaces and their order are
the sidebar's (`shared("spaces.listed")`, which follows the machine filter and has folded folders' and
Waiting's spaces too, with `spaces.folder`, `space-folders` and `spaces.waiting`), each card edged in its
folder's color and naming it. As Mission Control does with windows, every card is drawn at one scale, the
biggest at which they all fit on the screen together (`layoutOf`, from 1.2 down to 0.55, below which they
scroll), packed into columns, each card into the shortest (`pack`). Herdr can't scale an element, so every
size on a card is multiplied by that scale, and each card measures its own height (`memory.heights`, at
scale 1) for the next layout. On it each agent (`treeContext()`) leads with its title, then its update, your
last prompt and Claude's latest reply: `latest.mjs`, run on each machine when the exposé opens and every
15 s for agents working or whose state changed, by its session (`sessionIn`) or its foreground
pid (`hc get`, then `~/.claude/sessions/<pid>.json`). It copies `prompt()` and `SKIP` from jj-sessions'
`peek.mjs`, as does jj-chat's `chat.mjs`: change all. Then each of the space's links as the sidebar shows them
(`shared("github").shown.links`, published for it): its row and status (a tracked PR's from `prs.info`),
then what the Quick Look fetches of it (facts, labels, the description's start, its first image). The
Quick Look and the exposé share what was fetched (`previewOf`/`loadPreview` in `preview-data.js`), kept for
2 minutes in the exposé. hjkl moves between cards as they lie (up and down a column, left and right to the nearest), ↵ shows the space, 1–9 focus its agents, space opens
the Quick Look of its first link; a click on a card, agent or link goes there or opens it.

Figma links are links too (`figmaUrl` and `figmaIn` in `mods/jj-spaces/github.js`): those in a PR's or
issue's description, comments and reviews (`writing`), in a Trello card's description, comments or
attachments (`figmaOf` in trello.js), and those linked by hand. Figma isn't asked: a link shows its
file's name from the URL, its frame (node-id) in the tooltip. A click opens it in Figma's app through
its `figma://` scheme (the app turns `figma://<path>` back into figma.com's), else in the browser;
jj-agents and jj-sessions' tasks list keep a copy of that `openUrl`.

The keybind list (prefix+? and cmd-/, `mods/jj-help`, a clone of Herdr's `help`) says what
each binding in `keys.json` does from its `DESCRIBE` table: when adding or changing a key, give
it a line there too (one it doesn't know falls back to Herdr's words for the command).

The command palette (cmd-p, `mods/jj-palette`) lists this setup's features by name, searchable, each
with the key `keys.json` binds to its action: `entries()` in its main.js, a row per feature with
its action in keys.json form (so the key shown is found in `keys()`) or an `open` for a dialog that
needs props, and a `when` that hides it when there's nothing for it to act on (no focused pane or
agent). Empty, it lists the last picks (its `localStorage`), then every group. When adding a feature
or a key, give it a row there as well as in jj-help's `DESCRIBE`. Its "Sliders: …" rows open the
spacing dialog on a tab (`props.tab`). cmd-shift-p is still Herdr's own palette of app commands.

The spacing dialog's Sidebar tab can put the agents under their spaces (`jj-spaces`' Agents
pref "tree", `mods/jj-spaces/agent-tree.js`): the spaces sidebar draws them, hides the agents
list's block (`layout.hide`, back on the narrow rail) and sets the agent order. Both draw an agent
with `mods/jj-agents/parts.js`; `mods/jj-spaces/agent-parts.js` is a copy, since Herdr won't load
a module from outside a mod's folder, symlinked or not: change `parts.js`, then copy it over.
ctrl-a d is `jj-spaces.describe` so it works with the agents block hidden. In the tree a space, a
tab header and an agent with sub-agents fold (`mods/jj-spaces/fold.js`, `shared("tree.folded")` in
this Mac's `jj-state.json`): hovered, the row shows an arrow in place (a space's instead of its
monitor icon, the others' instead of their elbow's tick), and folded it says how many rows it hides
("+3"). A folded space's or tab's agents keep their place in the agent order. ctrl-a z folds every
space, tab and agent; ctrl-a Z unfolds everything, folders too. A folder's header (and Other's) has
its icon at the left, the arrow in its place while hovered, atop a line that runs down through its
spaces' icons (`blip`), not indenting them, and on past what's under each (`more` in `spaceRows`).

ctrl-a r opens jj-sessions' review dialog (`mods/jj-sessions/review.js`): paste a PR URL or name a
PR (#123), branch or revision, and Claude starts in a new worktree and space on it, with
`/jj-review` first, so the skill's trunk()..@ and checks are that code, and the session named
"Review: <PR title> #<n>" (`claude --name`, as /rename names it). The space shows at once:
its terminal fetches, makes the worktree and moves it there before it becomes Claude (sessions.js'
`startNew` and its `BOOT` script, with `branch`, `pull` for a fork's PR, or `text` to look for). A GitHub URL goes to that repo's
checkout (`shared("board.places")`), the rest to the shown space's repo.

cmd-j (ctrl-a j, and the menus' "Open jj workspace") is the jj workspace picker
(`mods/jj-workspace/picker.js`, the jj-workspace mod with no action or `open`): every workspace of
the sidebar folders' repos on the shown space's machine, and of the focused terminal's repo first
when no folder holds it, each repo under its folder's name and color. A row says what's open in it
(the terminal panes whose folder is in it and in no deeper workspace, `openIn` in `repo.js`): a bot
in the most urgent agent's color and a terminal glyph, with counts. Beside the list is the selected
workspace's `jj lb` (`jj -R <root> lb --ignore-working-copy --color=always`, plain `jj log` where the
alias isn't defined), its ANSI colors drawn as runs by `ansi.js`. ↵ goes to its pane (focused, else
in a shown tab, else the most urgent agent) or makes a new space there; ⌘↵ a tab, ⇧↵ a pane. ⌃X
deletes the selected workspace after a confirm in the footer (closing what's open in it), ⌃⇧X every
one shown with nothing open. Deleting is the spaces sidebar's (`mods/jj-spaces/workspaces.js`): the
picker and the remove dialog ask through `shared("workspaces.rm.ask")` (`askRemove` in `repo.js`)
and the sidebar runs `jj ws-rm` one at a time per repo, with `shared("workspaces.removing")` saying
which rows are "deleting" and `shared("workspaces.removed")` telling the picker to list again; a
failure is a toast. The sidebar also asks whether to delete a workspace when the last pane in it
closes in the window you're in (its terminal ended, not parked or moved): the remove dialog with
`{ closed: true }`.

ctrl-a m (or an agent's menu) moves a Claude session to another machine: jj-sessions' move
dialog (`mods/jj-sessions/move.js`) maps its folder there through the sidebar folders' paths
(`mapPath` in `sessions.js`), copies its transcript, subagents', rewind checkpoints and todos
through `hc exec -i`, closes it here (not mid-turn) and resumes it there. Code isn't moved. The
spaces sidebar moves its jj-tasks entry and gives the new terminal the old one's hand links and
description (`shared("sessions.move.ask")`). The tasks list's ⌘↵ (bring) is the same move to here.

The chat view (cmd-i, ctrl-a i, `jj-tabs.chat`) shows every pane with Claude as a conversation instead of
its terminal, so chats and terminals sit beside each other in a tab: `mods/jj-chat`, a copy per pane, drawn
over the pane's terminal. Claude still runs in that terminal; the chat draws its transcript and types into it.
The switch is `shared("chat.on")`, for the whole window (`mods/jj-tabs/chat.js`, as a command reaches every
copy of jj-chat). A pane's terminal comes up anyway for a question or a plan, and while `shared("chat.hold")`
has its address: its chat's Terminal button (until cmd-i), a slash command's screen (until it closes), or a
request the chat couldn't read.

- **Place** (`place.js`): the chat is the panes' `header` in the layout, with no height, at the bottom, from
  where it draws up over the terminal; the pane's frame cuts it off. (At the top the terminal would be drawn
  over it, and Herdr has one header per pane, so there's no chat with the sliders' pane title bars.) Its height
  is worked out from the tab area's, which the layout's `chat-ruler` measures (jj-chat with no width, beside
  the panes in `main-row`), and the splits in Herdr's `herdr-app` core document.
- **Keyboard** (`keepKeyboard`): Herdr gives it to the pane's terminal, also when a dialog closes, so the chat
  takes it from there while it covers the terminal: not while `herdr-app status` lists an open overlay, nor
  after a click in the side panel or on the conversation's text.
- **Reading:** `chat.mjs` runs on the session's machine and reads the transcript from its end back to a few
  prompts, then only what's added (`from`); while Claude works one call at a time waits there for more
  (`wait`), so nothing polls. A session just moved to the background has no transcript until something is said in
  it: until then it reads the one before (`was`). It keeps a copy of `prompt()`, `SKIP` and `what()` from jj-sessions' `peek.mjs`.
  Claude Code wraps pasted text in `<pasted_content>` tags, and `hc send` pastes: every script here that reads
  prompts takes them off (`unpaste`).
- **The reply being written** comes from the herdr-status Claude Code mod (`chat.ts` in
  `claude/.claude/mods/herdr-status`): `~/.cache/herdr-chat/<terminal>/live.json`, written only while the
  waiting `chat.mjs` keeps `want` beside it fresh. Not in `~/.cache/herdr-claude`, which jj-limits redraws on.
  A Claude without that mod shows its replies a message at a time.
- **Permission requests:** Claude Code keeps them from mods a person installs, so the card shows the
  terminal's own dialog, read off its screen (`ask.js`, `hc read`), and a click presses the option's number
  there after checking that the dialog is still the same.
- **Sending** is `hc send` without `HC_TERMINAL_ID` (`hcAs`): with it `hc` marks the message as one from that agent.
  A message has a bubble of its own until the transcript has it (`sent.js`), which Claude may have changed: spaces
  aren't compared, one that comes in settles those sent before it, and a prompt that's none of them the oldest.
  One Claude has been idle without for 15 s says so.
- **Stopping** (esc, the stop button) is `rewind.js`' `stop`: with vim keys the first esc only leaves INSERT, which
  `hc interrupt` takes for a stop. Stopped before it said anything, Claude puts the message back in its prompt, and
  the chat moves it to its own input.
- **Going back to an earlier message** (esc esc, /rewind, the button beside a message) is Claude's own /rewind, as
  only that restores the code too: `goback.js` draws the messages and Claude's options, `rewind.js` finds the
  message in the list on the terminal's screen and presses the option. When it can't, the terminal comes up with the
  list. One with images stays in Claude's prompt, as only that has them. `hc send` can wait 5 s after
  typing /rewind, so nothing waits for it.
- **What was gone back from** stays in the transcript: the next message just goes on from an older record, which is
  how `chat.mjs` leaves it out (`living`). Until there is one, `back.json` beside `live.json` says it, from the
  herdr-status mod (`wentBack`, also for a /rewind in the terminal), or from `chat.mjs` for a Claude without it.
- **Slash commands** (`commands.js`): a "/" lists the session's commands and skills, from the herdr-status mod
  (`commands.ts`, `commands.json` beside `live.json`; for a Claude without it, another one's list on that
  machine). What one prints is in the transcript, colors and all: `ansi.js`, a copy of jj-workspace's. One that
  opens a screen (/skills, /model) takes Claude's prompt box off the terminal's screen, which is how the chat
  knows to bring the terminal up (`showScreen`) and, once the box is back, to return (`endHold`): no list of them.
- **Images** (`images.js`), those you pasted and those Claude looked at, are in the transcript: `chat.mjs` writes
  each to a file named by its content, in `jj-cache/chat` in Herdr's home (`image()` draws nothing from outside
  it), or on another machine in `~/.cache/herdr-chat/images`, fetched from there. What's drawn is a copy at most 640 px
  (`small/`, by `sips`) until a click enlarges it. Those not read for a week are removed.
- **Settings** are the spacing dialog's Chat tab (`mods/jj-spacing/chat-tab.js`), `jj-chat` in
  `jj-settings.json`: what's open from the start, whether Claude's images show under a folded line, the column's
  width, the text size.

An agent's own description and whether it shows (its Description dialog, ctrl-a d) are
the `jj.description` and `jj.description.mode` labels on its herdr-core terminal, so every
screen sees them and they end with the terminal. The defaults are in `jj-settings.json`.

Space folders live in the `jj-folders` herdr-core document on every machine
(`mods/jj-spaces/folders.js`): each folder's name, color and order on all of them
(newest wins), and on each machine its own paths for a folder and the spaces there
dragged into one. The spaces sidebar is the only writer; the menu and the folder dialog
ask it through `shared("space-folders.ask")`. Folded folders are this Mac's
(`jj-state.json`). A folder's color tints its spaces' monitor/server icons and, in the tree, their
agents', terminals' and tab headers' lines (softened) and machine icons (`tint` through `spaceRows`;
`treeLines` and `machineIcon` take it in `jj-agents/parts.js`, copied to `agent-parts.js`). cmd-o
(`mods/jj-open`) lists the folders first, in their colors (`shared("space-folders")`), each once: on
this computer when it's there, ⌥↵ opening it on the other machine; ⌘↵ and ⇧↵ take its path on the
shown space's machine. The filter button beside the sidebar's + (jj-menu's filter tab) hides a
machine's spaces (never the shown one) and shows the folders without spaces, hidden by default but
shown to a dragged space (`spaces.hidden-machines`, `spaces.show-empty`, in jj-state.json).

A terminal glyph on a space row, the rail and a tab (jj-tabs, from `shared("commands.tabs")`)
says a command runs there (inside a cyan ring spinning like the agents', after 2 s) or finished
while its pane wasn't focused in this window (on a tile: green, red on a non-zero exit, blue when
the code is unknown), until it is
(`mods/jj-spaces/commands.js`). A command is a program in front of a shell (`panes()`' `program`)
that isn't an agent and isn't skipped: the spacing dialog's Commands tab
(`mods/jj-spacing/commands-tab.js`, `jj-commands` in `jj-settings.json`) skips editors, pagers,
TUIs and ssh by default. An entry added there with a space or `*` is a command line rather than a
program (`jj log`, `jj log*` for it with any arguments), matched against fish's title while it runs,
which has the line's first 20 characters (`lineSkipped` in commands.js). Each window tracks on its own in memory; the one that focuses it sets
`jj.seen=<ms>` on the terminal so the others let go. The exit code and command line come from
fish (`fish/.config/fish/config.fish`, commands over 2 s) as `jj.exit=<code>:<epoch s>` and
`jj.cmd`; without them the command is what the terminal's title said while it ran. The session
search (cmd-k) lists the running ones after Working (`shared("commands.running")`) and the unseen
finished ones after Done (`shared("commands.done")`), and ↵ focuses the pane. The Sidebar tab's Terminals option (`jj-spaces`' `terminals`: off, commands,
all) lists a space's terminals under it after its agents, drawn like the tree's agent rows
(`terminalRows` in commands.js): what runs or ran, how long ago and its mark, or the folder of
one at its prompt. Its Tabs option (`tabs`: off, several, always) puts a space's agents and
terminals under a header per tab (`spaceRows` in agent-tree.js), when they're in more than one
or always; a click on a header shows that tab. Its Names option (`names`: herdr, auto) calls
the spaces and tabs nobody named after their worktree or branch and their panes' programs
("Claude Code | fish"), display-only: `mods/jj-spaces/names.js` works them out and shares them as
`shared("names")` for the tab bar, agents list, pickers and session search. Its Space cards option
(`card`) puts each space and what's under it on a card of its own, edged in its folder's color (all of
it for the shown space), in place of the folder's line. Its Compact option (`compact`) draws a space's
only row under it (one agent without sub-agents, or one terminal) on the space's own line, in place of
its name and branch (`inlineRow` in agent-tree.js; the name is in the machine icon's tooltip), on a card
or not. The agents' Icon option has a third value, Indented (`jj-agents`' `icon: "indent"`): no icon, but in
the tree the elbow of a row straight under its space reaches on a level further (`treeReach` in
`jj-agents/parts.js`), so it sits in from the spaces' names as far as one under a tab's header, and an agent with sub-agents drops a line from it to theirs; the agents' own list draws it
as Hidden.

Tracked PRs (`mods/jj-spaces/tracked.js`) are the PRs something holds on purpose: an agent's
hand link (the link dialog, `herdr-link.mjs`, a session the board or the review dialog
started, a move), a PR Claude recorded in its transcript, or `t` on the board; a branch's PR alone
doesn't count until ^L (or its pin) in the link dialog links it by hand. They live in the `jj-prs` herdr-core document on every machine,
`{ prs: { url: { on, at, by? } } }`, the newest `at` winning. Untracking (the sidebar row's ×, `t`
again) keeps who held it then in `by`, so only a new holder tracks it again; a day after it's merged
or closed (`closed`, GitHub's `closedAt`, in `shared("github").items`) it untracks itself, or an hour or at once
(the Sidebar tab's Merged or closed, `jj-spaces`' `closed`: day, hour, now). The spaces
sidebar is the only writer and shares those shown as `shared("prs.tracked")`; the board asks through
`shared("prs.track.ask")`. Each open one's row says whose move it is ("Your review" when GitHub's
`review-requested:@me` has it, "Changes requested", "Checks failed", "Approved", "Waiting for
review"), its checks and its comments, blue with how many are new: those by others since the
notification's `last_read_at` (`fetchUnread`), while it's unread. The sidebar asks GitHub for that
(`detailsDue`) for a new PR or new news at once, and every two minutes while the window is in front,
and shares it as `shared("prs.info")`. The board's PR rows are drawn the same way (`pr-status.js`):
tracked ones from `prs.info`, the rest from what `fetchPrs` asks for (with the comments' times only
for those with unread news). In a list at least 1100 px wide each takes one line, its status in a
column of its own. The board opens without Herdr's frame (`frame: "none"`) and draws its own card,
at most 1600 px wide, so a fullscreen window doesn't stretch it.
They're pinned under the spaces list (folded in `prs.open`, this Mac's
`jj-state.json`), first on the board's PR tab as "Tracked" (`fetchPrs` asks for the ones outside its
repos too), and a section in the session search after Waiting (⌃↵ there opens one on GitHub). A click on one, ↵ on the board or in
the search opens the tasks list for it, which lists what it's connected to: the spaces whose links
have it (`shared("github").shown.spaces`), the live agents (Claude's and others') and the ended
sessions, then new ones to start, and last a row that opens the PR on GitHub (a card in Trello).

The look: the `jj` theme (`themes/jj.json`, picked for dark mode in `settings.json` and by the theme
picker on the jj layout, `layouts/.state`) keeps graphite's terminal colors and gives the panels a
deeper popover, softer borders and a periwinkle accent. The menus share `mods/jj-spaces/ui.js`: a
search bar over a hairline (`searchBar`), small section heads, rows lit with a faint accent (`lit`,
`rowFrame`) and a footer of keycaps (`footer`, `keys`, which turns "↵ open · ^D ^U half page" into
keycaps and words). jj-sessions, jj-open, jj-menu, jj-spacing, jj-palette, jj-help and jj-workspace keep a copy:
change jj-spaces' and copy it over, as with `agent-parts.js`.

## Working on mods

- **Check:** `herdr-app check ~/.config/herdr-app/mods/<mod>` after every change.
  It only renders a mod's default state, so check other modes with a scratch copy.
- **Errors and focus:** `herdr-app status`.
- **Screenshot:** `herdr-app shot <file>.png`.
- **Reloading:** Herdr doesn't always notice edits made through a symlink.
  - After editing a mod or `keys.json` in dots, run `touch -h` on its link in
    `~/.config/herdr-app` to reload it.
  - Change the layout by editing `layouts/jj.json` in dots: Herdr picks the edit up. Resizes,
    hidden blocks and a stack's tab are clicks Herdr keeps in `layouts/.state/` (not in dots),
    so the file only changes when something means to change it. `layout.set` drops every click,
    and a tree read from `layout()` has them in it, so the spacing dialog edits the file too.
- **Tab, shift-tab and Escape:** the app takes them before a mod's `on_key_down` (Tab moves
  the keyboard to the next tab stop, which can be an input behind a dialog; Escape closes the
  top dialog). A mod that uses them binds its own with `cx.bind_keys` in a `key_context` of its
  own and handles them with `on_action`, as the board does.
- **Generated files:** Herdr adds `gpui-kit.d.ts` and `jsconfig.json` to mod folders.
  They're gitignored.
