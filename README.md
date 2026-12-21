# Dots

Dotfiles yay

## Usage

Use `stow` to install the dotfiles.
Usually one would stand on the root of the git-repository and install the package you want:

Example to install neovim

```bash
$ stow neovim --target ~
```

## Dependencies

### zsh

The .zshrc config is using [oh-my-zsh](https://github.com/ohmyzsh/ohmyzsh/)

### herdots

Herdr's agents in the macOS menu bar: a count per status, most urgent first
(a red pill for the ones that need you, then done, working, and a grey ring for
idle), in the colours of Herdr's jj theme. It follows `hc events`, so it sees
every machine herdr-core is connected to, and needs herdr-core's `hc` in
`~/.local/bin`, where Herdr puts it. Everything goes grey while herdr-core is
out of reach.

The menu lists the agents by machine and space, each with how long it has been
that way, its context, and what it last said; sub-agents sit under the agent
that started them. Click one (or press 1–9) to show it in Herdr, ⌥-click to peek
at it. An agent that comes to need you or finishes, while Herdr is not in front,
also raises a toast in the top right for five seconds; clicking it goes to that
agent. It is drawn by the app rather than posted to Notification Center, so it
needs no authorisation and leaves no history behind.

On a new machine:

```bash
stow herdots --target ~
cd ~/.config/herdots && make load
```

`make load` bootstraps the LaunchAgent, which starts it now and at every login.
No build step: `herdots.app` is committed, because launchd must not wait on a
compiler at login. Nothing in the plist names a user, so the same one works on
every machine: launchd expands neither `~` nor `$HOME`, so it launches the app
through `/bin/sh`, which does.

The one thing to know if it does not come up: the committed binary is arm64, so
run `make` on anything else, which needs the Xcode command line tools.

After changing the Swift, `make reload` rebuilds and restarts the agent.
`make unload` stops it, and it logs to `~/Library/Logs/herdots.log`.
`HERDOTS_DEBUG=1` logs each event it applies, and on every redraw where in the
menu bar macOS actually put the item, which is what to reach for when it is
running but nowhere to be seen.

### tmux

Utilizes [tpm](https://github.com/tmux-plugins/tpm)
Other dependencies: [tmux-url-select](https://github.com/dequis/tmux-url-select)

```bash
git clone https://github.com/tmux-plugins/tpm ~/.tmux/plugins/tpm
curl https://raw.githubusercontent.com/dequis/tmux-url-select/master/tmux-url-select.pl > ~/.bin/tmux-url-select && chmod +x ~/.bin/tmux-url-select
```
