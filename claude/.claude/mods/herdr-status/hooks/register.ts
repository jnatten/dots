// Hands Herdr what a status line would, without Claude Code drawing a status line row: the
// plan's rate limits as ~/.cache/herdr-claude/limits.json, and this session's model, effort,
// context use, id and folder as labels on its herdr-core terminal. It also keeps the session's
// title saying what the session is about (title.ts), until the person renames it themselves,
// and shows the model, context use, effort and folder among the footer's mode labels, beside the permission mode.
// A session in the background finds the terminal it's shown in first (terminal.ts).
// It also hands Herdr's chat view the reply being written and what going back to an earlier message
// took out (chat.ts), and the slash commands (commands.ts).
// Loaded in every session through CLAUDE_CODE_PLUGIN_DIRS in settings.json.
import type { EngineInterface, Register, SessionContextUsage, SessionRateLimit } from 'claude-code'

import { relay, wentBack } from './chat'
import { describe, listCommands } from './commands'
import { findTerminal, movedOn, watchTerminal } from './terminal'
import { renamed, retitle } from './title'

let interactive = false
let context: SessionContextUsage | undefined
let limits: SessionRateLimit[] = []
let effort = ''
let written = ''
let labelled = ''
let footer = ''

function named(model: string) {
  const m = model.match(/^claude-([a-z]+)-(\d+(?:-\d+)?)(?:-\d{8})?(?:\[.*\])?$/)
  if (!m?.[1] || !m[2]) return model
  return `${m[1].charAt(0).toUpperCase()}${m[1].slice(1)} ${m[2].replace('-', '.')}`
}

function folder(cwd: string, home: string | undefined) {
  return home && (cwd === home || cwd.startsWith(`${home}/`)) ? `~${cwd.slice(home.length)}` : cwd
}

// The effort saved as the model's default, until a request says what this session uses.
async function saved($: EngineInterface) {
  const [settings, model] = await Promise.all([$.settings.read(), $.session.model()])
  const s = settings as { effortLevel?: string; modelSettings?: Record<string, { effortLevel?: string }> }
  return s.modelSettings?.[model.replace(/\[.*\]$/, '')]?.effortLevel ?? s.effortLevel ?? ''
}

async function sync($: EngineInterface) {
  const [home, cache, terminal, model, session, cwd] = await Promise.all([
    $.env.get('HOME'),
    $.env.get('XDG_CACHE_HOME'),
    $.env.get('HC_TERMINAL_ID'),
    $.session.model(),
    $.session.id(),
    $.session.cwd(),
  ])

  const used = context?.percent === undefined ? '' : `ctx ${context.percent}%`
  const label = [named(model), used, effort, folder(cwd, home)].filter(Boolean).join(' · ')
  if (label !== footer) {
    footer = label
    $.ui.invalidate('ui.render')
  }

  if (limits.length > 0) {
    const text = JSON.stringify(
      Object.fromEntries(
        limits.map(l => [
          l.kind,
          { used_percentage: l.percentUsed, ...(l.resetsAt ? { resets_at: Math.round(Date.parse(l.resetsAt) / 1000) } : {}) },
        ]),
      ),
    )
    if (text !== written) {
      await $.fs.write(`${cache || `${home}/.cache`}/herdr-claude/limits.json`, text)
      written = text
    }
  }

  if (!terminal) return
  const labels = [
    `claude.context=${context?.percent ?? ''}`,
    `claude.context_size=${context?.window ?? ''}`,
    `claude.session=${session}`,
    `claude.model=${named(model)}`,
    `claude.effort=${effort}`,
    `claude.cwd=${cwd}`,
  ]
  const text = [terminal, ...labels].join('\n')
  if (text === labelled || (await movedOn($))) return
  const { exitCode } = await $.process.run([`${home}/.local/bin/hc`, 'label', terminal, ...labels])
  if (exitCode === 0) labelled = text
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await findTerminal($).catch(() => {})
    const started = await next(e)
    interactive = e.isInteractive
    if (interactive) {
      const usage = await $.session.usage()
      context = usage.context
      limits = usage.rateLimits
      effort = await saved($)
      await sync($)
      // MCP servers' prompts and claude.ai's skills come a little later.
      for (const ms of [0, 5000, 20_000]) $.clock.after(ms, () => listCommands($))
      await watchTerminal($, async () => {
        await sync($)
        await listCommands($)
      })
    }
    return started
  })

  on('prompt.submit', async ($, e, next) => {
    if (interactive) await findTerminal($).catch(() => {})
    return next(e)
  })

  on('command.describe', async ($, e, next) => {
    const shown = await next(e)
    describe(e.command, shown)
    return shown
  })

  on('session.measure', async ($, e, next) => {
    if (interactive) {
      context = e.context
      limits = e.rateLimits
      await sync($)
    }
    return next(e)
  })

  // /effort with a typed level shows at once. Its slider and /model's picker answer before a pick
  // is made, and a session-only pick is in no setting: those show with the next request (turn.step).
  on('command.run', async ($, e, next) => {
    const ran = await next(e)
    if (!interactive) return ran
    if (e.command === 'rename') {
      if (e.origin.kind === 'plugin' && e.origin.name === $.plugin.name) return { ...ran, text: undefined }
      await renamed($)
    }
    const level = e.command === 'effort' ? e.args.trim().toLowerCase() : ''
    if (['low', 'medium', 'high', 'xhigh', 'max', 'auto'].includes(level)) {
      effort = level === 'auto' ? '' : level
      await sync($)
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('session.load', async ($, e, next) => {
    const was = await $.session.id()
    const loaded = await next(e)
    if (interactive && e.messages && e.id === was && 'id' in loaded && loaded.id === was) await wentBack($).catch(() => {})
    return loaded
  }).catch(($, e, next) => next(e))

  on('classic.CwdChanged', async ($, e, next) => {
    const changed = await next(e)
    if (interactive) await sync($)
    return changed
  })

  on('ui.render', { component: 'SessionMode' }, ($, e, next) =>
    interactive && footer ? next({ ...e, props: { ...e.props, modes: [...e.props.modes, footer] } }) : next(e),
  )

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (interactive && e.agentId === undefined && e.reason === 'answer') $.clock.after(0, () => retitle($))
    if (interactive && e.agentId === undefined) $.clock.after(0, () => listCommands($))
    return done
  })

  on('turn.step', async function* ($, e, next) {
    const level = e.effort === undefined ? '' : String(e.effort)
    if (interactive && e.agentId === undefined && level !== effort) {
      effort = level
      $.clock.after(0, () => sync($))
    }
    if (interactive && e.agentId === undefined) return yield* relay($, next(e))
    return yield* next(e)
  })
}
