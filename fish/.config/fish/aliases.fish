function git_current_branch
  set -l ref (git symbolic-ref --quiet HEAD 2>/dev/null)

  switch $status
    case 0
      string replace -r '^refs/heads/' '' -- $ref
    case 128
      return
    case '*'
      set ref (git rev-parse --short HEAD 2>/dev/null)
      or return
      echo $ref
  end
end

alias ls="eza"
alias la="eza -la"
alias ll="eza -l"
alias cat="bat"
alias vim="nvim"
alias cd="z"

abbr -a ng 'nvim -c "Neogit" -c "cnoreabbrev q qa"'
abbr -a g git
abbr -a gs git status
abbr -a gd git dft
abbr -a gdd git diff
abbr -a gds git dft --staged
abbr -a gdds git diff --staged
abbr -a gap git add -p
abbr -a gc --set-cursor 'git commit -m "%"'
abbr -a jl 'jj lb'
abbr -a jL 'jj log'
abbr -a jab 'jj abandon'
abbr -a jabs 'jj absorb'
abbr -a jfm 'jj git fetch && jj new \'trunk()\''
abbr -a jn 'jj new'
abbr -a jm 'jj new \'trunk()\''
abbr -a jf 'jj git fetch'
abbr -a jp 'jj git push'
abbr -a jpd 'jj git push --dry-run'
abbr -a jpt 'jj git push --tracked'
abbr -a jptd 'jj git push --tracked --dry-run'
abbr -a jba 'jj bookmark advance'
abbr -a jbc 'jj bookmark create -r @-'
abbr -a jbt 'jj bookmark track'
abbr -a jbl 'jj bookmark list'
abbr -a jc --set-cursor 'jj commit -i -m "%"'
abbr -a jci 'jj commit -i'
abbr -a jd 'jj diff'
abbr -a jdi 'jj diff --tool idea'
abbr -a jdm 'jj diff -f "trunk()"'
abbr -a jcm 'jj new "trunk()"'
abbr -a js 'jj status'
abbr -a pn 'pnpm'
abbr -a cc 'claude'
abbr -a cw 'claude --worktree'

abbr -a gpr 'cd (git root)'
abbr -a jpr 'cd (jj root)'
abbr -a gpo 'git push -u origin (git branch --show-current)'
abbr -a gch 'git checkout (git branch --sort=-committerdate -a | sed "s/remotes\/origin\///g" | uniq | fzf --no-sort)'
abbr -a k kubectl
abbr -a groh 'git reset origin/(git_current_branch) --hard'
abbr -a gp 'git push'
abbr -a gl 'git pull'
abbr -a gL 'git log'
abbr -a gco 'git checkout'
abbr -a gfwl 'git push --force-with-lease --force-if-includes'
abbr -a gcm 'git checkout master'
abbr -a kc 'kubie ctx'
abbr -a kn 'kubie ns'
abbr -a mill './mill'
abbr -a tfp 'terraform plan'
abbr -a tfa 'terraform apply'
