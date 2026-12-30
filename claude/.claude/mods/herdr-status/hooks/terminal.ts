// The herdr-core terminal a session in the background is shown in. It has the HC_TERMINAL_ID of the one
// Claude's daemon was started from, whichever that is, so this puts the right one in its place, for this
// mod and for the hooks and commands the session runs; none while no terminal shows it. That's the
// terminal whose Claude moved it to the background (parkedJobId) or runs `claude attach` on it, which
// raises no event here. (jj-spaces' claude.js in dots' herdr package looks the other way.)
import type { EngineInterface } from 'claude-code'

const EVERY = 10_000
const FIND = `for p in $(grep -l "\\"parkedJobId\\": *\\"$1\\"" "$HOME"/.claude/sessions/*.json 2>/dev/null | sed 's#.*/##; s#[.]json$##') $(pgrep -f "claude.* attach $1"); do
  ps eww -o command= -p "$p" 2>/dev/null | tr ' ' '\\n' | sed -n 's/^HC_TERMINAL_ID=//p' | tail -n 1
done | tail -n 1`

async function inBackground($: EngineInterface) {
  return (await $.env.get('CLAUDE_CODE_SESSION_KIND')) === 'bg'
}

// Whether this session went on in the background, which reports for its terminal from then on; its own process
// stays there, and would say what it was.
export async function movedOn($: EngineInterface) {
  const { exitCode } = await $.process.run(['sh', '-c', 'grep -hF "\\"sessionId\\":\\"$1\\"" "$HOME"/.claude/sessions/*.json 2>/dev/null | grep -q "\\"parkedJobId\\": *\\""', 'sh', await $.session.id()])
  return exitCode === 0
}

// Whether it's another terminal than before.
export async function findTerminal($: EngineInterface) {
  if (!(await inBackground($))) return false
  const job = (await $.env.get('CLAUDE_JOB_DIR'))?.split('/').pop() ?? ''
  const was = await $.env.get('HC_TERMINAL_ID')
  const { stdout } = /^\w+$/.test(job) ? await $.process.run(['sh', '-c', FIND, 'sh', job]) : { stdout: '' }
  const now = stdout.trim() || undefined
  if (now === was) return false
  await $.env.set('HC_TERMINAL_ID', now)
  return true
}

export async function watchTerminal($: EngineInterface, moved: () => unknown) {
  if (!(await inBackground($))) return
  $.clock.every(EVERY, async () => {
    if (await findTerminal($)) await moved()
  })
}
