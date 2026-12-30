// The session's slash commands and skills, for the list Herdr's chat view (jj-chat) shows after a "/":
// ~/.cache/herdr-chat/<terminal>/commands.json, written when the list has changed.
import type { CommandDescribeResult, EngineInterface } from 'claude-code'

import { folder } from './chat'

// What $.command.list() leaves out: a command's hint, and whether the terminal's own list has it.
const described = new Map<string, CommandDescribeResult>()
let written = ''

export function describe(name: string, shown: CommandDescribeResult) {
  described.set(name, shown)
}

export async function listCommands($: EngineInterface) {
  const dir = await folder($)
  if (!dir) return
  const [cwd, list] = await Promise.all([$.session.cwd(), $.command.list()])
  const commands = list
    .filter(c => !described.get(c.name)?.isHidden && !c.name.startsWith('_'))
    .map(c => ({ name: c.name, description: c.description, source: c.source, plugin: c.plugin, hint: described.get(c.name)?.argumentHint }))
  const text = JSON.stringify({ cwd, commands })
  if (`${dir}\n${text}` === written) return
  await $.fs.write(`${dir}/commands.json`, text)
  written = `${dir}\n${text}`
}
