import { expect, mock, test } from 'claude-code/testing'
import { mergeKeys, missingKeys, removeKeys, switchedOffKeys } from './setup-keys'

type Block = { context: string; bindings: Record<string, string | null> }
const MOD: { bindings: Block[] } = { bindings: [{ context: 'Global', bindings: { 'ctrl+x': 'app:cycleDiffBase' } }, { context: 'Chat', bindings: { 'ctrl+x tab': null } }] }

const WITH_CTRL_V_OFF: { bindings: Block[] } = { bindings: [{ context: 'Global', bindings: { 'ctrl+x': 'app:cycleDiffBase' } }, { context: 'Chat', bindings: { 'ctrl+v': null, 'ctrl+x tab': null } }] }

test('the merge adds missing lines, keeps the person\'s own and names a replaced one', () => {
  const person: { $schema: string; bindings: Block[] } = { $schema: 's', bindings: [{ context: 'Chat', bindings: { 'ctrl+k': 'chat:killAgents', 'ctrl+x tab': 'chat:other' } }] }
  expect(missingKeys(person, MOD.bindings)).toEqual(['Global ctrl+x', 'Chat ctrl+x tab'])
  const { file, replaced } = mergeKeys(person, MOD.bindings)
  expect(replaced).toEqual(['Chat ctrl+x tab'])
  expect(file.bindings).toEqual([
    { context: 'Chat', bindings: { 'ctrl+k': 'chat:killAgents', 'ctrl+x tab': null } },
    { context: 'Global', bindings: { 'ctrl+x': 'app:cycleDiffBase' } },
  ])
  expect(missingKeys(file, MOD.bindings)).toEqual([])
  expect(missingKeys(undefined, MOD.bindings).length).toBe(2)
})

test('the merge takes out a line that switches Ctrl+V off and keeps a Ctrl+V the person bound', () => {
  expect(switchedOffKeys(WITH_CTRL_V_OFF)).toEqual(['Chat ctrl+v'])
  const merged = mergeKeys(WITH_CTRL_V_OFF, MOD.bindings).file
  expect(merged.bindings).toEqual(MOD.bindings)
  expect(switchedOffKeys(merged)).toEqual([])

  const own: { bindings: Block[] } = { bindings: [{ context: 'Chat', bindings: { 'ctrl+v': 'chat:imagePaste' } }] }
  expect(switchedOffKeys(own)).toEqual([])
  expect(mergeKeys(own, MOD.bindings).file.bindings?.[0]?.bindings).toEqual({ 'ctrl+v': 'chat:imagePaste', 'ctrl+x tab': null })
  expect(switchedOffKeys(undefined)).toEqual([])
})

test('the removal takes out only the lines that equal the mod\'s, and a merge then a removal gives the file back', () => {
  const person: { $schema: string; bindings: Block[] } = { $schema: 's', bindings: [{ context: 'Chat', bindings: { 'ctrl+k': 'chat:killAgents' } }] }
  const merged = mergeKeys(person, MOD.bindings).file
  const { file, removed } = removeKeys(merged, MOD.bindings)
  expect(removed).toEqual(['Chat ctrl+x tab', 'Global ctrl+x'])
  expect(file).toEqual(person)

  const own: { bindings: Block[] } = { bindings: [{ context: 'Chat', bindings: { 'ctrl+x tab': 'chat:other' } }, { context: 'Global', bindings: {} }] }
  expect(removeKeys(own, MOD.bindings)).toEqual({ file: own, removed: [] })
  expect(removeKeys(undefined, MOD.bindings).removed).toEqual([])
})

const SCHEMA = 'https://www.schemastore.org/claude-code-keybindings.json'
const HOME = 'C:/Users/me'
const PERSON_PATH = `${HOME}/.claude/keybindings.json`
const ENV = { USERPROFILE: HOME }

// The engine may answer a path with backslashes and a drive letter. Paths are compared as forward-slash tails.
const slashed = (path: string) => path.replaceAll('\\', '/')

const REFUSAL = 'a Claude Code settings file is not for plugins outside policy to write'

// Stands for the disk: the mod's keybindings.json and the person's file, when there is one. Returns
// every write. With `refuse`, a write to the person's file fails as an organization's policy makes it.
function disk(on: any, person?: string, personPath = PERSON_PATH, refuse = false) {
  const written: Record<string, string> = {}
  const isPerson = (path: string) => slashed(path).endsWith(personPath)
  on('fs.exists', (_: unknown, e: any) => ({ value: person !== undefined && isPerson(e.path) }))
  on('fs.read', (_: unknown, e: any) => ({ value: isPerson(e.path) ? person : JSON.stringify(MOD) }))
  on('fs.write', (_: unknown, e: any) => {
    if (refuse && isPerson(e.path)) return { deny: `${REFUSAL}; read settings with $.settings.read` }
    written[slashed(e.path)] = e.text
    return { value: undefined }
  })
  return written
}

const runSetup = ($: any): Promise<any> => $.command.run({ command: 'bct-setup-keys', args: '' })
const runRemove = ($: any): Promise<any> => $.command.run({ command: 'bct-remove-keys', args: '' })
const fileText = (file: object) => JSON.stringify(file, null, 2) + '\n'

test('/bct-setup-keys creates the file when the person has none', async ($, on) => {
  mock.env(on, ENV)
  const written = disk(on)
  expect((await runSetup($)).text).toBe(`Added 2 key settings to ${PERSON_PATH}. Restart Claude Code to use the keys.`)
  expect(written).toEqual({ [PERSON_PATH]: fileText({ $schema: SCHEMA, bindings: MOD.bindings }) })
})

test('/bct-setup-keys keeps the person\'s lines, saves the old file as .bak and names a replaced chord', async ($, on) => {
  mock.env(on, ENV)
  const person = fileText({ $schema: 's', bindings: [{ context: 'Chat', bindings: { 'ctrl+k': 'chat:killAgents', 'ctrl+x tab': 'chat:other' } }] })
  const written = disk(on, person)
  expect((await runSetup($)).text).toBe(
    `Added 2 key settings to ${PERSON_PATH}. The old file is saved next to it as keybindings.json.bak. ` +
      'These keys had another action and now serve the mod: Chat ctrl+x tab. Restart Claude Code to use the keys.',
  )
  expect(written).toEqual({
    [`${PERSON_PATH}.bak`]: person,
    [PERSON_PATH]: fileText({
      $schema: 's',
      bindings: [
        { context: 'Chat', bindings: { 'ctrl+k': 'chat:killAgents', 'ctrl+x tab': null } },
        { context: 'Global', bindings: { 'ctrl+x': 'app:cycleDiffBase' } },
      ],
    }),
  })
})

test('/bct-setup-keys turns Ctrl+V back on', async ($, on) => {
  mock.env(on, ENV)
  const person = fileText(WITH_CTRL_V_OFF)
  const written = disk(on, person)
  expect((await runSetup($)).text).toBe(
    `Turned these keys back on in ${PERSON_PATH}, as the mod relies on them: Chat ctrl+v. ` +
      'The old file is saved next to it as keybindings.json.bak. Restart Claude Code to use the keys.',
  )
  expect(written).toEqual({ [`${PERSON_PATH}.bak`]: person, [PERSON_PATH]: fileText(MOD) })
})

test('/bct-setup-keys writes nothing when the keys are already set', async ($, on) => {
  mock.env(on, ENV)
  const written = disk(on, fileText(MOD))
  expect((await runSetup($)).text).toBe('The keys are already set up.')
  expect(written).toEqual({})
})

test('/bct-setup-keys leaves a file that is not valid JSON alone', async ($, on) => {
  mock.env(on, ENV)
  const written = disk(on, '{ nope')
  expect((await runSetup($)).text).toBe(
    'Your keybindings.json is not valid JSON, so the mod did not change it. Fix the file, then run /bct-setup-keys again.',
  )
  expect(written).toEqual({})
})

test('/bct-setup-keys says so when no settings folder is known', async ($, on) => {
  mock.env(on, {})
  const written = disk(on)
  expect((await runSetup($)).text).toBe('The mod could not find your Claude Code settings folder.')
  expect(written).toEqual({})
})

const REFUSED = `The mod could not write ${PERSON_PATH} (${REFUSAL}). Change the file by hand, then restart Claude Code.`
const VALID_JSON = 'Keep the file valid JSON: a comma between two lines or two blocks, and none after the last one.'

test('/bct-setup-keys shows the lines to change by hand when the write is refused', async ($, on) => {
  mock.env(on, ENV)
  const written = disk(on, fileText({ bindings: [{ context: 'Chat', bindings: { 'ctrl+v': null, 'ctrl+x tab': 'chat:other' } }] }), PERSON_PATH, true)
  expect((await runSetup($)).text).toBe(
    [
      REFUSED,
      'Add this block to the "bindings" list:\n{\n  "context": "Global",\n  "bindings": {\n    "ctrl+x": "app:cycleDiffBase"\n  }\n}',
      'In the "Chat" block, add this line to "bindings":\n  "ctrl+x tab": null',
      'In the "Chat" block, remove this line from "bindings":\n  "ctrl+v": null',
      `${VALID_JSON} Where a line with the same key is there already, change that line.`,
    ].join('\n\n'),
  )
  expect(written[PERSON_PATH]).toBeUndefined()
})

test('/bct-setup-keys names the mod\'s file to copy when the person has none and the write is refused', async ($, on) => {
  mock.env(on, ENV)
  disk(on, undefined, PERSON_PATH, true)
  const [reason, step, ...rest] = (await runSetup($)).text.split('\n\n')
  expect(reason).toBe(REFUSED)
  expect(step).toMatch(new RegExp(`^Copy .+/keybindings\\.json to ${PERSON_PATH}\\.$`))
  expect(rest).toEqual([])
})

test('/bct-remove-keys shows the lines to remove by hand when the write is refused', async ($, on) => {
  mock.env(on, ENV)
  disk(on, fileText({ bindings: [...MOD.bindings, { context: 'Task', bindings: { 'ctrl+b': null } }] }), PERSON_PATH, true)
  expect((await runRemove($)).text).toBe(
    [
      REFUSED,
      'In the "Global" block, remove this line from "bindings":\n  "ctrl+x": "app:cycleDiffBase"',
      'In the "Chat" block, remove this line from "bindings":\n  "ctrl+x tab": null',
      VALID_JSON,
    ].join('\n\n'),
  )
})

test('/bct-remove-keys takes out the mod\'s lines, keeps the person\'s own and saves the old file as .bak', async ($, on) => {
  mock.env(on, ENV)
  const person = fileText({
    $schema: 's',
    bindings: [
      { context: 'Global', bindings: { 'ctrl+x': 'app:cycleDiffBase' } },
      { context: 'Chat', bindings: { 'ctrl+k': 'chat:killAgents', 'ctrl+x tab': 'chat:other' } },
    ],
  })
  const written = disk(on, person)
  expect((await runRemove($)).text).toBe(
    `Removed 1 key setting from ${PERSON_PATH}. The old file is saved next to it as keybindings.json.bak. Restart Claude Code to get its own Ctrl+X shortcuts back.`,
  )
  expect(written).toEqual({
    [`${PERSON_PATH}.bak`]: person,
    [PERSON_PATH]: fileText({ $schema: 's', bindings: [{ context: 'Chat', bindings: { 'ctrl+k': 'chat:killAgents', 'ctrl+x tab': 'chat:other' } }] }),
  })
})

const NOTHING_TO_REMOVE: [string, string | undefined, string][] = [
  ['there is no file', undefined, "Your keybindings.json holds none of the mod's key settings."],
  ['the file holds none of the lines', fileText({ bindings: [{ context: 'Chat', bindings: { 'ctrl+k': 'chat:killAgents' } }] }), "Your keybindings.json holds none of the mod's key settings."],
  ['the file is not valid JSON', '{ nope', 'Your keybindings.json is not valid JSON, so the mod did not change it. Fix the file, then run /bct-remove-keys again.'],
]
for (const [name, person, answer] of NOTHING_TO_REMOVE) {
  test(`/bct-remove-keys writes nothing when ${name}`, async ($, on) => {
    mock.env(on, ENV)
    const written = disk(on, person)
    expect((await runRemove($)).text).toBe(answer)
    expect(written).toEqual({})
  })
}

// Where the file lives, by what the environment holds.
const PLACES: [string, Record<string, string>, string][] = [
  ['CLAUDE_CONFIG_DIR holds the file itself', { CLAUDE_CONFIG_DIR: 'D:/cfg', USERPROFILE: HOME }, 'D:/cfg/keybindings.json'],
  ['USERPROFILE comes before HOME', { USERPROFILE: HOME, HOME: 'C:/other' }, PERSON_PATH],
  ['HOME is used when there is no USERPROFILE', { HOME: '/home/me' }, '/home/me/.claude/keybindings.json'],
]
for (const [name, env, path] of PLACES) {
  test(`/bct-setup-keys: ${name}`, async ($, on) => {
    mock.env(on, env)
    const written = disk(on, undefined, path)
    expect((await runSetup($)).text).toBe(`Added 2 key settings to ${path}. Restart Claude Code to use the keys.`)
    expect(Object.keys(written).map(file => file.endsWith(path))).toEqual([true])
  })
}

// A session start runs every part of the mod. The parts under no test get quiet answers.
async function startSession($: any, on: any) {
  const toasts: string[] = []
  const commands: string[] = []
  on('ui.toast', (_: unknown, e: any) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('command.register', (_: unknown, e: any) => {
    commands.push(e.name)
    return { value: undefined }
  })
  on('clock.every', () => ({ value: undefined }) as any)
  on('store.get', () => ({ value: undefined }) as any)
  on('agent.list', () => ({ value: [] }) as any)
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.info', () => ({ value: { transcriptPath: 'session.jsonl' } }))
  on('session.start', () => ({ cwd: '/' }) as any)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true, source: 'startup' })
  return { toasts, commands }
}

test('a session start registers the commands and shows no toast', async ($, on) => {
  mock.env(on, ENV)
  disk(on)
  const { toasts, commands } = await startSession($, on)
  expect(commands).toEqual(['bct-setup-keys', 'bct-remove-keys'])
  expect(toasts).toEqual([])
})
