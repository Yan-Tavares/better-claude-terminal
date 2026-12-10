// Tests of model-status.tsx: the model row, the agent tree, the cache time and the limits band.
import { expect, mock } from 'claude-code/testing'
import { test } from './testing'
import { agentTree, cacheText, hintTail, isRewarmDue, lifetimeOf, limitOutlook, meterCells, readableModel, resetLabel, tokenAmount, treeWindow } from './model-status'

const MODEL_ROW = { plugin: 'better-claude-terminal', surface: 'terminal', component: 'PromptHint', props: { isDraft: false, isWorking: false, hint: '? for shortcuts' } }
const BAND = { plugin: 'better-claude-terminal', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 5, bodyColumns: 100 } }

test('model ids read as their names', () => {
  expect(readableModel('claude-opus-5-5')).toBe('Opus 5.5')
  expect(readableModel('claude-sonnet-5-5[1m]')).toBe('Sonnet 5.5')
  expect(readableModel('some-other-model')).toBe('some-other-model')
})

test('the tail shows the model and the effort that are known', () => {
  expect(hintTail('Opus 5.5', 'high')).toBe('Opus 5.5 · high')
  expect(hintTail('Opus 5.5')).toBe('Opus 5.5')
  expect(hintTail(undefined, 'max')).toBe('max')
})

test('a row under the hint line shows the model and effort, with working agents as a tree under it', async ($, on) => {
  // Stands for the engine's hint line beneath the mod.
  on('ui.render', () => ({ type: 'Text', props: {}, children: ['? for shortcuts'] }) as any)
  on('clock.every', () => ({ value: undefined }) as any)
  const views: object[] = []
  on('ui.view', (_: unknown, e: any) => {
    views.push({ ...e })
    return { value: {} }
  })
  on('agent.list', () => ({ value: [{ id: 'a', description: 'Survey', model: 'claude-haiku-5-5', status: 'running' }] }) as any)
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('command.run', () => ({ text: '' }))
  await $.command.run({ command: 'model', args: '' } as any)
  const ui = await $.ui.mount(MODEL_ROW as any)
  expect(await ui.find({ type: 'Button', text: 'Opus 5.5' } as any)).toBeDefined()
  await ui.unmount()
  await $.command.run({ command: 'effort', args: 'xhigh' } as any)
  const again = await $.ui.mount(MODEL_ROW as any)
  expect(await again.find({ type: 'Button', text: 'Opus 5.5 · xhigh' } as any)).toBeDefined()
  expect(await again.find({ type: 'Text', text: '? for shortcuts' } as any)).toBeDefined()
  await again.press({ key: 'agent-a' })
  expect(views).toEqual([{ agentId: 'a' }])
  await again.unmount()
})

test("Claude Code's own agent rows are hidden", async ($, on) => {
  const hidden: boolean[] = []
  on('ui.render', (_: unknown, e: any) => {
    hidden.push(e.props.isHidden)
    return { type: 'Text', props: {}, children: ['row'] } as any
  })
  const agent = {
    id: 'a1', description: 'Survey the code', type: 'Explore', status: 'running', kind: 'local_agent',
    taskStatus: 'running', label: 'Reading files', startTime: 0, cwd: '/', tokenCount: 0, tokenSamples: [],
    hasRow: true, rowIds: ['a1'], isHidden: false,
  }
  const ui = await $.ui.mount({ plugin: 'better-claude-terminal', surface: 'terminal', component: 'AgentRow', props: agent } as any)
  expect(hidden.at(-1)).toBe(true)
  await ui.unmount()
})

test('working agents show as a tree under the session, one line each, nested ones indented', () => {
  const lines = agentTree({ branch: '', text: 'This session', details: 'Opus 5.5 · high' }, [
    { id: 'a', description: 'Demo row', model: 'claude-haiku-5-5', status: 'running', tokenCount: 39012 },
    { id: 'b', parentId: 'a', description: 'Nested row', model: 'claude-haiku-5-5', effort: 'low', status: 'running' },
    { id: 'c', description: 'Survey', model: 'claude-sonnet-5-5', effort: 'high', status: 'waiting', tokenCount: 850 },
    { id: 'd', description: 'Old task', status: 'completed' },
  ])
  expect(lines.map(line => `${line.branch}${line.text} · ${line.details}`)).toEqual([
    'This session · Opus 5.5 · high',
    '├─ Demo row · Haiku 5.5 · 39.0k tokens',
    '│  └─ Nested row · Haiku 5.5 · low',
    '└─ Survey · Sonnet 5.5 · high · waiting · 850 tokens',
  ])
  expect(agentTree({ branch: '', text: 'root', details: '' }, [{ id: 'd', description: 'Old', status: 'completed' }])).toEqual([])
})

test('the cache reads the minutes left, then COLD', () => {
  const at = 1_000_000
  expect(cacheText(at + 6 * 60_000, at, lifetimeOf({ ephemeral_1h_input_tokens: 10 }))).toBe('54m left')
  expect(cacheText(at + 30_000, at, lifetimeOf({ ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 0 }))).toBe('4m left')
  expect(cacheText(at + 4 * 60_000 + 30_000, at, 5 * 60_000)).toBe('<1m left')
  expect(cacheText(at + 61 * 60_000, at, 60 * 60_000)).toBe('COLD')
  expect(cacheText(at)).toBeUndefined()
})

test('auto-rewarm pings 5 minutes before a 1-hour cache goes cold, 1 minute before a 5-minute one, never once cold', () => {
  const at = 1_000_000
  const HOUR = 60 * 60_000
  expect(isRewarmDue(at + 54 * 60_000, at, HOUR)).toBe(false)
  expect(isRewarmDue(at + 55 * 60_000, at, HOUR)).toBe(true)
  expect(isRewarmDue(at + 60 * 60_000, at, HOUR)).toBe(false)
  expect(isRewarmDue(at + 3 * 60_000, at, 5 * 60_000)).toBe(false)
  expect(isRewarmDue(at + 4 * 60_000, at, 5 * 60_000)).toBe(true)
  expect(isRewarmDue(at + 5 * 60_000, at, 5 * 60_000)).toBe(false)
  expect(isRewarmDue(at, undefined, HOUR)).toBe(false)
})

test('the context meter fills with the part used', () => {
  expect(meterCells(25)).toEqual({ filled: '██', before: '░'.repeat(6), marker: '', after: '' })
  expect(meterCells(25, 60)).toEqual({ filled: '██', before: '░░', marker: '█', after: '░░░' })
  expect(meterCells(25, 140)).toEqual({ filled: '██', before: '░░░░░', marker: '█', after: '' })
  expect(meterCells(19, 20)).toEqual({ filled: '█', before: '', marker: '█', after: '░'.repeat(6) })
  expect(tokenAmount(128_400)).toBe('128k')
  expect(tokenAmount(1_000_000)).toBe('1M')
})

test('the row above the composer shows the context meter', async ($, on) => {
  const resetsAt = new Date(2 * 3_600_000).toISOString()
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [{ kind: 'five_hour', percentUsed: 21, resetsAt }], context: { tokens: 128_000, window: 1_000_000, percent: 13 } } }) as any)
  on('clock.now', () => ({ value: 0 }) as any)
  on('ui.render', () => ({ type: 'Text', props: {}, children: [''] }) as any)
  const ui = await $.ui.mount(BAND as any)
  expect(await ui.find({ type: 'Text', text: ' 13%' } as any)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '5H' } as any)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: ' ' + resetLabel(resetsAt, 0) } as any)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: ' 21%' } as any)).toBeDefined()
  const boxes: any[] = await ui.findAll({ type: 'Box' })
  expect(boxes.map(box => box.props.justifyContent)).toContain('space-between')
  await ui.unmount()
})

// Stands for the engine around the model row on the given platform: the model, the agents, a
// context reading, and a store that keeps the bell's last choice.
function modelRowEngine(on: any, platform: string, agents: object[] = []) {
  const stored: Record<string, unknown> = {}
  on('store.get', (_: unknown, e: any) => ({ value: stored[e.key] }) as any)
  on('store.set', (_: unknown, e: any) => ((stored[e.key] = e.value), { value: undefined }) as any)
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [], context: { tokens: 1000, window: 1_000_000, percent: 1 } } }) as any)
  on('session.info', () => ({ value: { platform } }) as any)
  on('clock.now', () => ({ value: 0 }) as any)
  on('ui.render', () => ({ type: 'Text', props: {}, children: [''] }) as any)
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('command.run', () => ({ text: '' }))
  on('agent.list', () => ({ value: agents }) as any)
  return stored
}

test('the bell turns the notifications of this session off and on and keeps the choice for new sessions', async ($, on) => {
  const stored = modelRowEngine(on, 'windows')
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: 'C:/data', CLAUDE_PID: '42' } }) as any)
  on('fs.write', () => ({ value: undefined }) as any)
  on('fs.remove', () => ({ value: undefined }) as any)
  await $.command.run({ command: 'model', args: '' } as any)
  const ui = await $.ui.mount(MODEL_ROW as any)
  expect(await ui.find({ type: 'Button', text: '🕭 ON' } as any)).toBeDefined()
  await ui.press({ key: 'bell' })
  expect(stored.notificationsOn).toBe(false)
  expect(await ui.find({ type: 'Button', text: '🕭 OFF' } as any)).toBeDefined()
  await ui.press({ key: 'bell' })
  expect(stored.notificationsOn).toBe(true)
  await ui.unmount()
})

test('a tree of up to 10 lines shows whole; a longer one shows 9 lines at a time, kept inside the tree', () => {
  expect(treeWindow(10, 0)).toEqual({ start: 0, end: 10, above: 0, below: 0 })
  expect(treeWindow(10, 5)).toEqual({ start: 0, end: 10, above: 0, below: 0 })
  expect(treeWindow(20, 0)).toEqual({ start: 0, end: 9, above: 0, below: 11 })
  expect(treeWindow(20, 9)).toEqual({ start: 9, end: 18, above: 9, below: 2 })
  expect(treeWindow(20, 18)).toEqual({ start: 11, end: 20, above: 11, below: 0 })
  expect(treeWindow(20, -9)).toEqual({ start: 0, end: 9, above: 0, below: 11 })
})

test('the page buttons under a long tree move its window and say what is hidden', async ($, on) => {
  const agents = Array.from({ length: 20 }, (_, i) => ({ id: `a${i}`, description: `Agent ${i}`, status: 'running' }))
  modelRowEngine(on, 'macos', agents)
  on('clock.every', () => ({ value: undefined }) as any)
  await $.command.run({ command: 'model', args: '' } as any)
  const ui = await $.ui.mount(MODEL_ROW as any)
  const shows = async (text: string) => (await ui.find({ type: 'Button', text } as any)) !== undefined
  expect([await shows('Agent 0'), await shows('Agent 8'), await shows('Agent 9')]).toEqual([true, true, false])
  expect([await shows('▼ 11 more'), await shows('▲ 0 more')]).toEqual([true, false])
  await ui.press({ key: 'tree-down' })
  expect([await shows('Agent 8'), await shows('Agent 9'), await shows('Agent 17'), await shows('Agent 18')]).toEqual([false, true, true, false])
  expect([await shows('▲ 9 more'), await shows('▼ 2 more')]).toEqual([true, true])
  await ui.press({ key: 'tree-down' })
  expect([await shows('Agent 11'), await shows('Agent 19'), await shows('▲ 11 more')]).toEqual([true, true, true])
  expect(await ui.find({ key: 'tree-down' } as any)).toBeUndefined()
  await ui.press({ key: 'tree-up' })
  expect(await shows('Agent 2')).toBe(true)
  // As agents finish, the window stays inside the tree, and a short tree shows whole.
  agents.splice(5)
  await $.command.run({ command: 'model', args: '' } as any)
  const short = await $.ui.mount(MODEL_ROW as any)
  expect(await short.find({ type: 'Button', text: 'Agent 0' } as any)).toBeDefined()
  expect(await short.find({ key: 'tree-up' } as any)).toBeUndefined()
  expect(await short.find({ key: 'tree-down' } as any)).toBeUndefined()
  await short.unmount()
  await ui.unmount()
})

test('off Windows the model row has no bell', async ($, on) => {
  modelRowEngine(on, 'macos')
  await $.command.run({ command: 'model', args: '' } as any)
  const ui = await $.ui.mount(MODEL_ROW as any)
  expect(await ui.find({ type: 'Button', text: 'Opus 5.5' } as any)).toBeDefined()
  expect(await ui.find({ type: 'Button', text: '🕭 ON' } as any)).toBeUndefined()
  await ui.unmount()
})

test('a limit reads the weekday and time it resets', () => {
  const at = Date.parse('2026-11-21T20:20:00')
  expect(resetLabel(new Date(at).toISOString(), at - 3_600_000)).toBe('SA 20:20')
  expect(resetLabel(undefined, 0)).toBe('')
  expect(resetLabel(new Date(at).toISOString(), at)).toBe('')
})

test('the outlook line says whether the limits last until they reset', () => {
  const now = Date.parse('2026-11-20T12:00:00Z')
  const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString()
  expect(limitOutlook([{ kind: 'seven_day', percentUsed: 20, resetsAt: at(5 * 24) }], now)?.tone).toBe('ok')
  expect(limitOutlook([{ kind: 'five_hour', percentUsed: 80, resetsAt: at(4) }], now)?.text).toMatch(/^At this pace 5H runs out at \d{2}:\d{2}, resets at \d{2}:\d{2}\.$/)
  expect(limitOutlook([{ kind: 'seven_day', percentUsed: 60, resetsAt: at(5 * 24) }, { kind: 'five_hour', percentUsed: 80, resetsAt: at(4) }], now)?.text)
    .toMatch(/^At this pace 5H runs out at \d{2}:\d{2} \(resets at \d{2}:\d{2}\) and W on \w+day \d{2}:\d{2} \(resets on \w+day \d{2}:\d{2}\)\.$/)
  expect(limitOutlook([{ kind: 'seven_day', percentUsed: 20, resetsAt: at(5 * 24) }, { kind: 'five_hour', percentUsed: 10, resetsAt: at(4) }], now)?.text).toBe('On track with 5H and W limits.')
  expect(limitOutlook([{ kind: 'seven_day', percentUsed: 20, resetsAt: at(5 * 24) }], now)?.text).toBe('On track with the W limit.')
  expect(limitOutlook([{ kind: 'five_hour', percentUsed: 100, resetsAt: at(1) }], now)?.tone).toBe('out')
  expect(limitOutlook([], now)).toBeUndefined()
})

test('an agent whose parent is not shown hangs under the root', () => {
  const lines = agentTree({ branch: '', text: 'root', details: '' }, [{ id: 'x', parentId: 'gone', description: 'Orphan', status: 'running' }])
  expect(lines.map(line => line.branch + line.text)).toEqual(['root', '└─ Orphan'])
})

const GREEN = '#4ade80'
const AMBER = '#fbbf24'
const RED = '#f87171'
const GREY = '#8b90a0'

// Answers the usage the test sets, at time 0. texts() mounts the band above the composer and returns its Text elements.
function mockBand($: any, on: any) {
  const usage = { rateLimits: [] as object[], percent: 10 }
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: usage.rateLimits, context: { tokens: 1000, window: 1_000_000, percent: usage.percent } } }) as any)
  on('clock.now', () => ({ value: 0 }) as any)
  on('ui.render', () => ({ type: 'Text', props: {}, children: [''] }) as any)
  const texts = async (): Promise<any[]> => {
    const ui = await $.ui.mount(BAND as any)
    const found = (await ui.findAll({ type: 'Text' } as any)) as any[]
    await ui.unmount()
    return found
  }
  return { usage, texts }
}

const limit = (kind: string, percentUsed: number, hoursToReset: number) => ({ kind, percentUsed, resetsAt: new Date(hoursToReset * 3_600_000).toISOString() })
const colorsOf = (texts: any[], text: string) => texts.filter(found => found.text === text).map(found => found.props.color)

test('the context meter turns amber from 60% and red from 80%', async ($, on) => {
  const { usage, texts } = mockBand($, on)
  for (const [percent, color] of [[59, GREEN], [60, AMBER], [79, AMBER], [80, RED]] as const) {
    usage.percent = percent
    expect(colorsOf(await texts(), ' ' + percent + '%')).toEqual([color])
  }
})

test('a limit meter turns amber from 75% and red from 90%', async ($, on) => {
  const { usage, texts } = mockBand($, on)
  for (const [percent, color] of [[74, GREEN], [75, AMBER], [89, AMBER], [90, RED]] as const) {
    usage.rateLimits = [limit('five_hour', percent, 2)]
    expect(colorsOf(await texts(), ' ' + percent + '%')).toEqual([color])
  }
})

test('the forecast marker is grey, amber past the limit and red far past it', async ($, on) => {
  const { usage, texts } = mockBand($, on)
  usage.rateLimits = [limit('five_hour', 80, 2), limit('seven_day', 10, 100)]
  // The cells one block wide, in order: the 5H marker, the W filled cell, the W marker, the Context filled cell.
  expect(colorsOf(await texts(), '█')).toEqual([AMBER, GREEN, GREY, GREEN])
  usage.rateLimits = [limit('five_hour', 90, 2)]
  expect(colorsOf(await texts(), '█')).toEqual([RED, GREEN])
})

test('the outlook line is red when a limit is reached, amber when it runs out, green when on track', async ($, on) => {
  const { usage, texts } = mockBand($, on)
  const outlookColor = async () => (await texts()).find(found => /^(Limit reached|At this pace|On track)/.test(found.text ?? ''))?.props.color
  usage.rateLimits = [limit('five_hour', 100, 2)]
  expect(await outlookColor()).toBe(RED)
  usage.rateLimits = [limit('five_hour', 80, 2)]
  expect(await outlookColor()).toBe(AMBER)
  usage.rateLimits = [limit('seven_day', 10, 100)]
  expect(await outlookColor()).toBe(GREEN)
})

test('a part that fails shows one toast, and the command it hooks still answers', async ($, on) => {
  const toasts: string[] = []
  on('ui.toast', (_: unknown, e: any) => (toasts.push(e.text), { value: undefined }) as any)
  // Nothing answers session.model, so reading the model fails.
  on('command.run', () => ({ text: 'Set model to Opus' }))
  expect((await $.command.run({ command: 'model', args: '' } as any)).text).toBe('Set model to Opus')
  await $.command.run({ command: 'model', args: '' } as any)
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toMatch(/^better-claude-terminal: the model row failed \(.+\)\. Claude Code went on without it\.$/)
})

// --- The cache time, read from the transcript and shown beside the Auto-rewarm switch ---

const START = { cwd: '/', surface: 'terminal', isInteractive: true, source: 'startup' }
const REWARM_PROMPT = 'Cache keep-alive from better-claude-terminal. Reply with only: ok'
const HOUR_CACHE = { ephemeral_1h_input_tokens: 10 }
const COMPACTION = { type: 'system', subtype: 'compact_boundary', isSidechain: false }

// A transcript: one JSON row per line, oldest first.
const jsonl = (...rows: object[]) => rows.map(row => JSON.stringify(row)).join('\n')

// A request of the main conversation that began `minutes` ago and wrote the given cache lifetime.
const request = (minutes: number, cacheCreation?: object, extra: object = {}) => ({
  type: 'assistant',
  timestamp: new Date(Date.now() - minutes * 60_000).toISOString(),
  message: { role: 'assistant', usage: cacheCreation ? { cache_creation: cacheCreation } : {} },
  ...extra,
})

// Stands for the engine around a session start whose transcript holds `transcript`. The clock
// starts now and moves only when the test moves it. Returns the clock, the reads of the file and
// a function that adds rows to the transcript.
function sessionWithTranscript(on: any, transcript: string, size?: number) {
  const clock = mock.clock(on, { now: Date.now() })
  const reads: any[] = []
  let text = transcript
  mock.store(on)
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.info', () => ({ value: { transcriptPath: 'session.jsonl', platform: 'macos' } }))
  on('fs.exists', () => ({ value: true }))
  on('fs.stat', () => ({ value: { size: size ?? text.length } }))
  on('fs.read', (_: unknown, e: any) => (reads.push({ offset: e.offset, length: e.length }), { value: text }) as any)
  on('agent.list', () => ({ value: [] }) as any)
  on('ui.render', () => ({ type: 'Text', props: {}, children: [''] }) as any)
  on('command.register', () => ({ value: undefined }) as any)
  on('session.start', () => ({ cwd: '/' }) as any)
  on('command.run', () => ({ text: '' }))
  const addRows = (...rows: object[]) => { text = `${text}\n${jsonl(...rows)}` }
  return { clock, reads, addRows }
}

const cacheShown = async (ui: any) =>
  (await ui.findAll({ type: 'Text' } as any)).map((found: any) => found.text).find((text: string) => /left$|^COLD$/.test(text ?? ''))

test('the cache time counts from the newest main request, with the lifetime of the newest request that names one', async ($, on) => {
  sessionWithTranscript(on, jsonl(
    COMPACTION,
    request(10.5, HOUR_CACHE),
    request(2.5),
    request(0.5, { ephemeral_5m_input_tokens: 10 }, { isSidechain: true }),
  ) + '\n{"role":"assistant","usage": broken')
  await $.session.start(START as any)
  const ui = await $.ui.mount(MODEL_ROW as any)
  expect(await cacheShown(ui)).toBe('57m left')
  await ui.unmount()
})

test('a request that wrote no cache reads as a cache of 5 minutes, and a compaction before it does not make it cold', async ($, on) => {
  sessionWithTranscript(on, jsonl(COMPACTION, request(1.5)))
  await $.session.start(START as any)
  const ui = await $.ui.mount(MODEL_ROW as any)
  expect(await cacheShown(ui)).toBe('3m left')
  await ui.unmount()
})

test('only the last 2 MiB of a long transcript is read', async ($, on) => {
  const size = 5 * 1024 * 1024
  const { reads } = sessionWithTranscript(on, jsonl(request(1.5, HOUR_CACHE)), size)
  await $.session.start(START as any)
  const tail = 2 * 1024 * 1024
  expect(reads.some(read => read.offset === size - tail && read.length === tail)).toBe(true)
})

test('the row shows the cache time in green, COLD in amber, and an Auto-rewarm switch that turns once, on, off', async ($, on) => {
  const { addRows, clock } = sessionWithTranscript(on, jsonl(request(5.5, HOUR_CACHE)))
  await $.session.start(START as any)
  const ui = await $.ui.mount(MODEL_ROW as any)
  const colorOf = async (text: string) => ((await ui.find({ type: 'Text', text } as any)) as any)?.props.color
  expect(await ui.find({ type: 'Text', text: ' · Cache ' } as any)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: ' · ' } as any)).toBeDefined()
  expect(await colorOf('54m left')).toBe(GREEN)
  const switchLabel = async (label: string) => ((await ui.find({ type: 'Button', text: label } as any)) as any)?.props.dimColor
  expect(await switchLabel('Auto-rewarm OFF')).toBe(true)
  for (const label of ['Auto-rewarm ONCE', 'Auto-rewarm ON', 'Auto-rewarm OFF']) {
    await ui.press({ key: 'rewarm' })
    expect(await switchLabel(label)).toBe(label === 'Auto-rewarm OFF')
  }
  await $.command.run({ command: 'compact', args: '' } as any)
  expect(await colorOf('54m left')).toBe(GREEN)
  addRows(COMPACTION)
  await clock.advance(1000)
  expect(await colorOf('COLD')).toBe(AMBER)
  await ui.unmount()
})

test('a /compact that writes no compaction to the transcript leaves the cache time', async ($, on) => {
  const { clock } = sessionWithTranscript(on, jsonl(request(5.5, HOUR_CACHE)))
  await $.session.start(START as any)
  const ui = await $.ui.mount(MODEL_ROW as any)
  await $.command.run({ command: 'compact', args: '' } as any)
  await clock.advance(10_000)
  expect(await cacheShown(ui)).toBe('54m left')
  await ui.unmount()
})

test('the row has no cache time and no Auto-rewarm switch before a request is known', async ($, on) => {
  sessionWithTranscript(on, jsonl(request(1, HOUR_CACHE, { isSidechain: true })))
  await $.session.start(START as any)
  const ui = await $.ui.mount(MODEL_ROW as any)
  expect(await cacheShown(ui)).toBeUndefined()
  expect(await ui.find({ key: 'rewarm' } as any)).toBeUndefined()
  expect(await ui.find({ type: 'Button', text: 'Opus 5.5' } as any)).toBeDefined()
  await ui.unmount()
})

// A session start whose transcript holds the given rows, with the pings the mod sends recorded.
async function rewarmSession($: any, on: any, transcript: string) {
  const submitted: string[] = []
  on('prompt.submit', (_: unknown, e: any) => (submitted.push(e.text), { text: e.text }) as any)
  const { clock } = sessionWithTranscript(on, transcript)
  await $.session.start(START as any)
  return { submitted, clock, ui: await $.ui.mount(MODEL_ROW as any) }
}

// Turns Auto-rewarm on, runs the cache timer once and returns the pings sent and the cache time shown.
async function pingsWithRewarmOn($: any, on: any, transcript: string) {
  const { submitted, clock, ui } = await rewarmSession($, on, transcript)
  await ui.press({ key: 'rewarm' })
  await ui.press({ key: 'rewarm' })
  await clock.advance(30_000)
  const cache = await cacheShown(ui)
  await ui.unmount()
  return { submitted, cache }
}

test('Auto-rewarm once pings when the cache is due, turns itself off, and pings a request only once', async ($, on) => {
  const { submitted, clock, ui } = await rewarmSession($, on, jsonl(request(56, HOUR_CACHE)))
  await clock.advance(30_000)
  expect(submitted).toEqual([])
  await ui.press({ key: 'rewarm' })
  await clock.advance(30_000)
  expect(submitted).toEqual([REWARM_PROMPT])
  expect(await ui.find({ type: 'Button', text: 'Auto-rewarm OFF' } as any)).toBeDefined()
  await ui.press({ key: 'rewarm' })
  await ui.press({ key: 'rewarm' })
  await clock.advance(30_000)
  expect(submitted.length).toBe(1)
  await ui.unmount()
})

test('Auto-rewarm sends no ping while the cache is not yet due', async ($, on) => {
  const { submitted, cache } = await pingsWithRewarmOn($, on, jsonl(request(50.5, HOUR_CACHE)))
  expect(cache).toBe('9m left')
  expect(submitted).toEqual([])
})

test('Auto-rewarm sends no ping to a cache that is cold', async ($, on) => {
  const { submitted, cache } = await pingsWithRewarmOn($, on, jsonl(request(70, HOUR_CACHE)))
  expect(cache).toBe('COLD')
  expect(submitted).toEqual([])
})

test('each agent line draws its branch, its name and its details', async ($, on) => {
  const agents = [
    { id: 'a', description: 'Survey', model: 'claude-haiku-5-5', status: 'running', tokenCount: 850 },
    { id: 'b', parentId: 'a', description: 'Nested', model: 'claude-haiku-5-5', effort: 'low', status: 'waiting' },
  ]
  modelRowEngine(on, 'macos', agents)
  on('clock.every', () => ({ value: undefined }) as any)
  await $.command.run({ command: 'model', args: '' } as any)
  const ui = await $.ui.mount(MODEL_ROW as any)
  const textsOf = async () => ((await ui.findAll({ type: 'Text' } as any)) as any[]).map(found => found.text)
  const texts = await textsOf()
  for (const shown of ['└─ ', '   └─ ', ' · Haiku 5.5 · 850 tokens', ' · Haiku 5.5 · low · waiting', ' ']) expect(texts).toContain(shown)
  expect(await ui.find({ type: 'Button', text: 'Nested' } as any)).toBeDefined()
  await ui.unmount()
})
