// Tests of register.tsx: the parts work as one plugin.
import { expect } from 'claude-code/testing'
import { test } from './testing'

const SITE = { plugin: 'better-claude-terminal', surface: 'terminal' } as const
const HINT_PROPS = { isDraft: false, isWorking: false, hint: '? for shortcuts' }

// Stands for the engine beneath the mod: draws one row and records which component asked.
function engineRows(on: any) {
  const drawn: string[] = []
  on('ui.render', (_: unknown, e: any) => {
    drawn.push(e.component)
    return { type: 'Text', props: {}, children: ['row'] } as any
  })
  on('agent.list', () => ({ value: [] }) as any)
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  return drawn
}

test('a session start reads the model and starts the cache countdown', async ($, on) => {
  engineRows(on)
  const timers: number[] = []
  on('clock.every', (_: unknown, e: any) => {
    timers.push(e.ms)
    return { value: { cancel() {} } } as any
  })
  on('session.info', () => ({ value: { transcriptPath: 'session.jsonl' } }))
  on('fs.exists', () => ({ value: false }))
  on('session.start', () => ({ cwd: '/' }) as any)
  await ($ as any).session.start({ cwd: '/', surface: 'terminal', isInteractive: true, source: 'startup' })
  expect(timers.length).toBe(1)
  const hint = await $.ui.mount({ ...SITE, component: 'PromptHint', props: HINT_PROPS } as any)
  expect(await hint.find({ type: 'Button', text: 'Opus 5.5' } as any)).toBeDefined()
  await hint.unmount()
})

test('an /effort change redraws the model row in place, and not the messages', async ($, on) => {
  const drawn = engineRows(on)
  on('clock.every', () => ({ value: undefined }) as any)
  on('command.run', () => ({ text: '' }))
  await $.command.run({ command: 'model', args: '' } as any)
  const hint = await $.ui.mount({ ...SITE, component: 'PromptHint', props: HINT_PROPS } as any)
  const message = await $.ui.mount({ ...SITE, component: 'UserMessage', props: { text: 'done', origin: { kind: 'task-notification' }, isExpanded: false } } as any)
  const messageDraws = drawn.filter(component => component === 'UserMessage').length
  expect(messageDraws).toBe(1)
  await $.command.run({ command: 'effort', args: 'xhigh' } as any)
  expect(await hint.find({ type: 'Button', text: 'Opus 5.5 · xhigh' } as any)).toBeDefined()
  expect(drawn.filter(component => component === 'UserMessage').length).toBe(messageDraws)
  await hint.unmount()
  await message.unmount()
})

// A transcript with one main request now, then the given rows.
function transcriptOf(...rows: object[]) {
  const request = { type: 'assistant', timestamp: new Date().toISOString(), message: { role: 'assistant', usage: { cache_creation: { ephemeral_1h_input_tokens: 10 } } } }
  return [request, ...rows].map(row => JSON.stringify(row)).join('\n')
}

// Returns a function that adds a row to the transcript.
function engineWithTranscript(on: any, transcript: string) {
  let text = transcript
  engineRows(on)
  on('clock.every', () => ({ value: undefined }) as any)
  on('command.register', () => ({ value: undefined }) as any)
  on('session.info', () => ({ value: { transcriptPath: 'session.jsonl' } }))
  on('fs.exists', () => ({ value: true }))
  on('fs.stat', () => ({ value: { size: text.length } }))
  on('fs.read', () => ({ value: text }))
  on('clock.sleep', () => ({ value: undefined }) as any)
  on('session.start', () => ({ cwd: '/' }) as any)
  on('command.run', () => ({ text: '' }))
  return (row: object) => { text = `${text}\n${JSON.stringify(row)}` }
}

const COMPACTION = { type: 'system', subtype: 'compact_boundary', isSidechain: false }
const START = { cwd: '/', surface: 'terminal', isInteractive: true, source: 'startup' }
const cacheShown = async (hint: any) => (await hint.findAll({ type: 'Text' } as any)).map((found: any) => found.text).find((text: string) => /left$|^COLD$/.test(text ?? ''))

test('a compaction after the last request in the transcript reads as cold', async ($, on) => {
  engineWithTranscript(on, transcriptOf(COMPACTION))
  await ($ as any).session.start(START)
  const hint = await $.ui.mount({ ...SITE, component: 'PromptHint', props: HINT_PROPS } as any)
  expect(await cacheShown(hint)).toBe('COLD')
  await hint.unmount()
})

test('/compact makes the cache cold', async ($, on) => {
  const addRow = engineWithTranscript(on, transcriptOf())
  await ($ as any).session.start(START)
  const hint = await $.ui.mount({ ...SITE, component: 'PromptHint', props: HINT_PROPS } as any)
  expect(await cacheShown(hint)).toBe('59m left')
  addRow(COMPACTION)
  await $.command.run({ command: 'compact', args: '' } as any)
  expect(await cacheShown(hint)).toBe('COLD')
  await hint.unmount()
})

test('in a session of the VS Code extension the mod draws nothing of its own', { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode' }, async ($, on) => {
  engineRows(on)
  const timers: number[] = []
  on('clock.every', (_: unknown, e: any) => (timers.push(e.ms), { value: undefined }) as any)
  on('session.start', () => ({ cwd: '/' }) as any)
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [{ kind: 'five_hour', percentUsed: 21, resetsAt: new Date(Date.now() + 3_600_000).toISOString() }], context: { tokens: 1000, window: 1_000_000, percent: 1 } } }) as any)
  await ($ as any).session.start(START)
  expect(timers).toEqual([])
  const band = await $.ui.mount({ plugin: 'better-claude-terminal', surface: 'vscode', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 5, bodyColumns: 100 } } as any)
  expect(await band.find({ type: 'Text', text: '5H' } as any)).toBeUndefined()
  expect(await band.find({ type: 'Text', text: 'row' } as any)).toBeDefined()
  await band.unmount()
  const message = await $.ui.mount({ plugin: 'better-claude-terminal', surface: 'vscode', component: 'UserMessage', props: { text: 'Hi', origin: { kind: 'composer' }, isExpanded: false } } as any)
  expect((await message.findAll({ type: 'Box' } as any)).some((box: any) => box.props.borderStyle)).toBe(false)
  await message.unmount()
})
