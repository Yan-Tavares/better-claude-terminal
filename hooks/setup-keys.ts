import type { EngineInterface, Register } from 'claude-code'
import { isCliSession } from './cli-only'
import { failureText } from './report-failure'

// The key setup part of better-claude-terminal. Ctrl+X needs lines in the person's
// ~/.claude/keybindings.json, which a mod cannot change by itself. /bct-setup-keys adds the
// lines of the mod's own keybindings.json to that file and keeps the person's other lines. It
// also turns back on a key the mod relies on when the file switches it off (KEPT_ON), and
// saves the old file as keybindings.json.bak. Each session start shows a short reminder while
// a line is missing or such a key is off. Claude Code reads the file only when it starts.

const SETUP_COMMAND = 'bct-setup-keys'

const KEYBINDINGS_SCHEMA = 'https://www.schemastore.org/claude-code-keybindings.json'

type Block = { context: string; bindings: Record<string, string | null> }
type KeyFile = { bindings?: Block[]; [field: string]: unknown }

// Keys that must keep Claude Code's own action. A `null` line switches a key off. With Ctrl+V
// off, nothing pastes in a terminal that passes Ctrl+V on as a key, such as the VS Code
// terminal, and the mod's picture paste starts from that paste.
type Key = { context: string; chord: string }
export const KEPT_ON: Key[] = [{ context: 'Chat', chord: 'ctrl+v' }]

// The person's lines in one context.
function ownBindings(personFile: KeyFile | undefined, context: string): Record<string, string | null> {
  return personFile?.bindings?.find(block => block.context === context)?.bindings ?? {}
}

// The needed lines the person's file lacks or binds to another action, as "Chat ctrl+x tab".
export function missingKeys(personFile: KeyFile | undefined, required: Block[]): string[] {
  return required.flatMap(({ context, bindings }) => {
    const own = ownBindings(personFile, context)
    return Object.entries(bindings).filter(([chord, action]) => own[chord] !== action).map(([chord]) => `${context} ${chord}`)
  })
}

// The kept keys the person's file switches off, as "Chat ctrl+v".
export function switchedOffKeys(personFile: KeyFile | undefined, keptOn: Key[] = KEPT_ON): string[] {
  return keptOn.filter(({ context, chord }) => ownBindings(personFile, context)[chord] === null).map(({ context, chord }) => `${context} ${chord}`)
}

// The person's file with the needed lines added and the lines that switch a kept key off taken
// out. A chord the person bound to another action is set to the mod's, and named in `replaced`.
export function mergeKeys(personFile: KeyFile | undefined, required: Block[], keptOn: Key[] = KEPT_ON): { file: KeyFile; replaced: string[] } {
  const file: KeyFile = personFile ?? { $schema: KEYBINDINGS_SCHEMA }
  const blocks = (file.bindings ?? []).map(block => ({ ...block, bindings: { ...block.bindings } }))
  const replaced: string[] = []
  for (const { context, bindings } of required) {
    let block = blocks.find(own => own.context === context)
    if (!block) {
      block = { context, bindings: {} }
      blocks.push(block)
    }
    for (const [chord, action] of Object.entries(bindings)) {
      if (chord in block.bindings && block.bindings[chord] !== action) replaced.push(`${context} ${chord}`)
      block.bindings[chord] = action
    }
  }
  for (const { context, chord } of keptOn) {
    const block = blocks.find(own => own.context === context)
    if (block?.bindings[chord] === null) delete block.bindings[chord]
  }
  return { file: { ...file, bindings: blocks }, replaced }
}

// CLAUDE_CONFIG_DIR is the settings folder itself; the home folder holds it as .claude.
async function keyFilePath($: EngineInterface): Promise<string | undefined> {
  const claudeConfigDir = await $.env.get('CLAUDE_CONFIG_DIR')
  const configDir = claudeConfigDir ?? (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  if (!configDir) return undefined
  return claudeConfigDir ? `${configDir}/keybindings.json` : `${configDir}/.claude/keybindings.json`
}

type KeyState = { path: string; personFile?: KeyFile; required: Block[]; missing: string[]; switchedOff: string[] }

// Reads both files. Throws when the person's file is not valid JSON.
async function readKeyState($: EngineInterface): Promise<KeyState | undefined> {
  const path = await keyFilePath($)
  if (!path) return undefined
  const modFile = JSON.parse(await $.fs.read(`${$.plugin.root}/keybindings.json`)) as KeyFile
  const required = modFile.bindings ?? []
  const personFile = (await $.fs.exists(path)) ? (JSON.parse(await $.fs.read(path)) as KeyFile) : undefined
  return { path, personFile, required, missing: missingKeys(personFile, required), switchedOff: switchedOffKeys(personFile) }
}

async function setUpKeys($: EngineInterface): Promise<string> {
  let state: KeyState | undefined
  try {
    state = await readKeyState($)
  } catch {
    return `Your keybindings.json is not valid JSON, so the mod did not change it. Fix the file, then run /${SETUP_COMMAND} again.`
  }
  if (!state) return 'The mod could not find your Claude Code settings folder.'
  if (state.missing.length === 0 && state.switchedOff.length === 0) return 'The keys are already set up.'
  const { file, replaced } = mergeKeys(state.personFile, state.required)
  if (state.personFile) await $.fs.write(`${state.path}.bak`, await $.fs.read(state.path))
  await $.fs.write(state.path, JSON.stringify(file, null, 2) + '\n')
  const lines: string[] = []
  if (state.missing.length > 0) lines.push(`Added ${state.missing.length} key settings to ${state.path}.`)
  if (state.switchedOff.length > 0) lines.push(`Turned these keys back on in ${state.path}, as the mod relies on them: ${state.switchedOff.join(', ')}.`)
  if (state.personFile) lines.push('The old file is saved next to it as keybindings.json.bak.')
  if (replaced.length > 0) lines.push(`These keys had another action and now serve the mod: ${replaced.join(', ')}.`)
  lines.push('Restart Claude Code to use the keys.')
  return lines.join(' ')
}

// Called at each session start by register.tsx.
export async function startSetupKeys($: EngineInterface) {
  await $.command.register({ name: SETUP_COMMAND, description: 'Set up the Ctrl+X key settings of better-claude-terminal' })
  const state = await readKeyState($).catch(() => undefined)
  if (state && (state.missing.length > 0 || state.switchedOff.length > 0)) $.ui.toast(`better-claude-terminal: run /${SETUP_COMMAND}, then restart Claude Code, to set up its keys.`)
}

export const register: Register = on => {
  on('command.run', { command: SETUP_COMMAND }, async ($, e, next) => ((await isCliSession($)) ? { text: await setUpKeys($) } : next(e))).catch(
    ($, e, next) => ({ text: `/${SETUP_COMMAND} failed (${failureText(next.error)}). Your keybindings.json may be unchanged.` }),
  )
}
