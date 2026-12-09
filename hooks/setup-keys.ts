import type { EngineInterface, On, Register } from 'claude-code'
import { isCliSession } from './cli-only'
import { failureText } from './report-failure'

// The commands /bct-setup-keys and /bct-remove-keys. A mod cannot change the person's
// ~/.claude/keybindings.json by itself, so these commands merge the mod's own keybindings.json
// into it and take it out again. Both save the old file as keybindings.json.bak.

const SETUP_COMMAND = 'bct-setup-keys'
const REMOVE_COMMAND = 'bct-remove-keys'

const KEYBINDINGS_SCHEMA = 'https://www.schemastore.org/claude-code-keybindings.json'

type Block = { context: string; bindings: Record<string, string | null> }
type KeyFile = { bindings?: Block[]; [field: string]: unknown }
type Key = { context: string; chord: string }

// Keys that must keep Claude Code's own action. A `null` line switches a key off. With Ctrl+V
// off, nothing pastes in a terminal that passes Ctrl+V on as a key, such as the VS Code terminal.
const KEPT_ON: Key[] = [{ context: 'Chat', chord: 'ctrl+v' }]

// How a key is named in the answers, as "Chat ctrl+x tab".
const keyName = (context: string, chord: string) => `${context} ${chord}`

function ownBindings(personFile: KeyFile | undefined, context: string): Record<string, string | null> {
  return personFile?.bindings?.find(block => block.context === context)?.bindings ?? {}
}

// The needed lines the person's file lacks or binds to another action.
export function missingKeys(personFile: KeyFile | undefined, required: Block[]): string[] {
  return required.flatMap(({ context, bindings }) => {
    const own = ownBindings(personFile, context)
    return Object.entries(bindings).filter(([chord, action]) => own[chord] !== action).map(([chord]) => keyName(context, chord))
  })
}

// The kept keys that the person's file switches off.
export function switchedOffKeys(personFile: KeyFile | undefined): string[] {
  return KEPT_ON.filter(({ context, chord }) => ownBindings(personFile, context)[chord] === null).map(({ context, chord }) => keyName(context, chord))
}

function findOrAddBlock(blocks: Block[], context: string): Block {
  let block = blocks.find(own => own.context === context)
  if (!block) {
    block = { context, bindings: {} }
    blocks.push(block)
  }
  return block
}

// Sets the needed lines in `blocks`. Returns the chords that the person had bound to another action.
function addRequiredLines(blocks: Block[], required: Block[]): string[] {
  const replaced: string[] = []
  for (const { context, bindings } of required) {
    const block = findOrAddBlock(blocks, context)
    for (const [chord, action] of Object.entries(bindings)) {
      if (chord in block.bindings && block.bindings[chord] !== action) replaced.push(keyName(context, chord))
      block.bindings[chord] = action
    }
  }
  return replaced
}

function dropSwitchedOffLines(blocks: Block[]) {
  for (const { context, chord } of KEPT_ON) {
    const block = blocks.find(own => own.context === context)
    if (block?.bindings[chord] === null) delete block.bindings[chord]
  }
}

// The person's file with the needed lines added and the lines that switch a kept key off taken
// out. A chord the person bound to another action is set to the mod's, and named in `replaced`.
export function mergeKeys(personFile: KeyFile | undefined, required: Block[]): { file: KeyFile; replaced: string[] } {
  const file: KeyFile = personFile ?? { $schema: KEYBINDINGS_SCHEMA }
  const blocks = (file.bindings ?? []).map(block => ({ ...block, bindings: { ...block.bindings } }))
  const replaced = addRequiredLines(blocks, required)
  dropSwitchedOffLines(blocks)
  return { file: { ...file, bindings: blocks }, replaced }
}

// The person's file without the lines that equal the mod's. A chord the person bound to another
// action stays. A context that this leaves with no lines goes.
export function removeKeys(personFile: KeyFile | undefined, required: Block[]): { file: KeyFile; removed: string[] } {
  const removed: string[] = []
  const blocks = (personFile?.bindings ?? []).flatMap(block => {
    const own = { ...block.bindings }
    const modLines = required.find(modBlock => modBlock.context === block.context)?.bindings ?? {}
    for (const [chord, action] of Object.entries(modLines)) {
      if (own[chord] !== action) continue
      delete own[chord]
      removed.push(keyName(block.context, chord))
    }
    const emptied = Object.keys(own).length === 0 && Object.keys(block.bindings).length > 0
    return emptied ? [] : [{ ...block, bindings: own }]
  })
  return { file: { ...personFile, bindings: blocks }, removed }
}

// CLAUDE_CONFIG_DIR is the settings folder itself. The home folder holds it as .claude.
async function keyFilePath($: EngineInterface): Promise<string | undefined> {
  const claudeConfigDir = await $.env.get('CLAUDE_CONFIG_DIR')
  const configDir = claudeConfigDir ?? (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  if (!configDir) return undefined
  return claudeConfigDir ? `${configDir}/keybindings.json` : `${configDir}/.claude/keybindings.json`
}

type KeyState = { path: string; personFile?: KeyFile; required: Block[]; missing: string[]; switchedOff: string[] }

// Throws when the person's file is not valid JSON.
async function readKeyState($: EngineInterface): Promise<KeyState | undefined> {
  const path = await keyFilePath($)
  if (!path) return undefined
  const modFile = JSON.parse(await $.fs.read(`${$.plugin.root}/keybindings.json`)) as KeyFile
  const required = modFile.bindings ?? []
  const personFile = (await $.fs.exists(path)) ? (JSON.parse(await $.fs.read(path)) as KeyFile) : undefined
  return { path, personFile, required, missing: missingKeys(personFile, required), switchedOff: switchedOffKeys(personFile) }
}

// The key state, or the answer for the person when the files cannot be read.
async function keyStateFor($: EngineInterface, command: string): Promise<KeyState | string> {
  try {
    return (await readKeyState($)) ?? 'The mod could not find your Claude Code settings folder.'
  } catch {
    return `Your keybindings.json is not valid JSON, so the mod did not change it. Fix the file, then run /${command} again.`
  }
}

// Saves the person's old file as keybindings.json.bak, when there is one. Then writes the new file.
async function writeKeyFile($: EngineInterface, state: KeyState, file: KeyFile) {
  if (state.personFile) await $.fs.write(`${state.path}.bak`, await $.fs.read(state.path))
  await $.fs.write(state.path, JSON.stringify(file, null, 2) + '\n')
}

const keySettings = (count: number) => `${count} key setting${count === 1 ? '' : 's'}`

async function setUpKeys($: EngineInterface): Promise<string> {
  const state = await keyStateFor($, SETUP_COMMAND)
  if (typeof state === 'string') return state
  if (state.missing.length === 0 && state.switchedOff.length === 0) return 'The keys are already set up.'
  const { file, replaced } = mergeKeys(state.personFile, state.required)
  await writeKeyFile($, state, file)
  const lines: string[] = []
  if (state.missing.length > 0) lines.push(`Added ${keySettings(state.missing.length)} to ${state.path}.`)
  if (state.switchedOff.length > 0) lines.push(`Turned these keys back on in ${state.path}, as the mod relies on them: ${state.switchedOff.join(', ')}.`)
  if (state.personFile) lines.push('The old file is saved next to it as keybindings.json.bak.')
  if (replaced.length > 0) lines.push(`These keys had another action and now serve the mod: ${replaced.join(', ')}.`)
  lines.push('Restart Claude Code to use the keys.')
  return lines.join(' ')
}

async function removeModKeys($: EngineInterface): Promise<string> {
  const state = await keyStateFor($, REMOVE_COMMAND)
  if (typeof state === 'string') return state
  const { file, removed } = removeKeys(state.personFile, state.required)
  if (removed.length === 0) return "Your keybindings.json holds none of the mod's key settings."
  await writeKeyFile($, state, file)
  return (
    `Removed ${keySettings(removed.length)} from ${state.path}. The old file is saved next to it as keybindings.json.bak. ` +
    'Restart Claude Code to get its own Ctrl+X shortcuts back.'
  )
}

export async function startSetupKeys($: EngineInterface) {
  await $.command.register({ name: SETUP_COMMAND, description: "Turn on Ctrl+X of better-claude-terminal; switches off Claude Code's own Ctrl+X shortcuts" })
  await $.command.register({ name: REMOVE_COMMAND, description: "Turn off Ctrl+X of better-claude-terminal; gives Claude Code its own Ctrl+X shortcuts back" })
}

async function runKeyCommand($: EngineInterface, command: string): Promise<string> {
  return command === REMOVE_COMMAND ? removeModKeys($) : setUpKeys($)
}

// Outside the claude command the hook passes the event on, so the engine answers.
function onKeyCommand(on: On, command: string) {
  on('command.run', { command }, async ($, e, next) => ((await isCliSession($)) ? { text: await runKeyCommand($, command) } : next(e))).catch(
    ($, e, next) => ({ text: `/${command} failed (${failureText(next.error)}). Your keybindings.json may be unchanged.` }),
  )
}

export const register: Register = on => {
  onKeyCommand(on, SETUP_COMMAND)
  onKeyCommand(on, REMOVE_COMMAND)
}
