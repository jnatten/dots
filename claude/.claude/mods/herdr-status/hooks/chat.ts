// The reply being written, for Herdr's chat view (jj-chat in dots' herdr package): while it looks at
// this session, ~/.cache/herdr-chat/<terminal>/live.json has the text block Claude is on and the
// tool call it's preparing. The view asks by touching `want` there every few seconds (its chat.mjs);
// without a fresh one nothing is written. Not under ~/.cache/herdr-claude, which jj-limits watches.
import type { EngineInterface, HookStream, TurnStepChunk, TurnStepResult } from 'claude-code'

const FRESH = 15_000
const EVERY = 150

export async function folder($: EngineInterface) {
  const [home, cache, terminal] = await Promise.all([$.env.get('HOME'), $.env.get('XDG_CACHE_HOME'), $.env.get('HC_TERMINAL_ID')])
  return home && terminal ? `${cache || `${home}/.cache`}/herdr-chat/${terminal}` : undefined
}

async function wanted($: EngineInterface, dir: string) {
  try {
    return Date.now() - (await $.fs.stat(`${dir}/want`)).mtimeMs < FRESH
  } catch {
    return false
  }
}

// Passes a main conversation's response on as it streams, writing it down on the way.
export async function* relay($: EngineInterface, stream: HookStream<TurnStepChunk, TurnStepResult>) {
  const dir = await folder($).catch(() => undefined)
  if (!dir) return yield* stream

  const sid = await $.session.id()
  const from = Date.now()
  let text = ''
  let block = -1
  let tool = ''
  let want = false
  let asked = 0
  let wrote = 0
  let writing: Promise<unknown> | undefined

  const put = async (done: boolean) => {
    if (Date.now() - asked > 1000) {
      asked = Date.now()
      want = await wanted($, dir)
    }
    if (want) await $.fs.write(`${dir}/live.json`, JSON.stringify({ sid, from, text, tool, done }))
  }
  const soon = (now: boolean) => {
    if (writing || (!now && Date.now() - wrote < EVERY)) return
    wrote = Date.now()
    writing = put(false).catch(() => {}).finally(() => { writing = undefined })
  }

  try {
    for (;;) {
      const step = await stream.next()
      if (step.done) return step.value
      const chunk = step.value
      if (chunk.kind === 'text') {
        if (chunk.index !== block) text = ''
        block = chunk.index
        text += chunk.text
        tool = ''
        soon(false)
      } else if (chunk.kind === 'tool') {
        tool = chunk.name
        soon(true)
      }
      yield chunk
    }
  } finally {
    await writing
    await put(true).catch(() => {})
  }
}

// Going back to an earlier message leaves no trace in the transcript until the next one is sent, so
// back.json beside live.json says so: the last message kept. Before the first, that's null, and as the next
// one looks as if it went on from what was there, `cleared` keeps when that last was.
export async function wentBack($: EngineInterface) {
  const [dir, sid, kept] = await Promise.all([folder($), $.session.id(), $.session.messages({ last: 1 })])
  if (!dir || !Array.isArray(kept)) return
  const path = `${dir}/back.json`
  const was = JSON.parse(await $.fs.read(path).catch(() => '{}')) as { sid?: string; cleared?: number }
  const at = Date.now()
  const keep = kept[0]?.uuid ?? null
  await $.fs.write(path, JSON.stringify({ sid, at, keep, cleared: keep === null ? at : was.sid === sid ? was.cleared : undefined }))
}
