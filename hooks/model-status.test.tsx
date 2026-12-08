import { expect } from 'claude-code/testing'
import { test } from './testing'
import { agentTree, cacheText, hintTail, isRewarmDue, lifetimeOf, limitOutlook, meterCells, readableModel, resetLabel, tokenAmount, treeWindow } from './model-status'

const HINT = { plugin: 'better-claude-terminal', surface: 'terminal', component: 'PromptHint' } as const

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
  // Stands for the engine's hint line beneath the mod: records the tail it is handed.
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
  const ui = await $.ui.mount({ ...HINT, props: { isDraft: false, isWorking: false, hint: '? for shortcuts' } })
  expect(await ui.find({ type: 'Button', text: 'Opus 5.5' } as any)).toBeDefined()
  await ui.unmount()
  await $.command.run({ command: 'effort', args: 'xhigh' } as any)
  const again = await $.ui.mount({ ...HINT, props: { isDraft: false, isWorking: false, hint: '? for shortcuts' } })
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
  const ui = await $.ui.mount({ plugin: 'better-claude-terminal', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 5, bodyColumns: 100 } } as any)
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

const MODEL_ROW = { plugin: 'better-claude-terminal', surface: 'terminal', component: 'PromptHint', props: { isDraft: false, isWorking: false, hint: '? for shortcuts' } }

test('the bell turns the notifications of this session off and on and keeps the choice for new sessions', async ($, on) => {
  const stored = modelRowEngine(on, 'windows')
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

// Answers the usage the test sets, at time 0; texts() mounts the band above the composer and returns its Text elements.
function mockBand($: any, on: any) {
  const usage = { rateLimits: [] as object[], percent: 10 }
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: usage.rateLimits, context: { tokens: 1000, window: 1_000_000, percent: usage.percent } } }) as any)
  on('clock.now', () => ({ value: 0 }) as any)
  on('ui.render', () => ({ type: 'Text', props: {}, children: [''] }) as any)
  const texts = async (): Promise<any[]> => {
    const ui = await $.ui.mount({ plugin: 'better-claude-terminal', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 5, bodyColumns: 100 } } as any)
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
