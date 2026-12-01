import { expect } from 'claude-code/testing'
import { test } from './testing'
import { answersOf, pillsOf } from './message-frame'

const SITE = { plugin: 'better-claude-terminal', surface: 'terminal' } as const
const typed = (kind: 'composer' | 'task-notification') => ({ text: 'hello', origin: { kind }, isExpanded: true })
const REPLY = { text: 'an answer', isFirstOfReply: true }
const CYAN = '#0891b2'

const toolCall = (tool: string, input: unknown = {}, output: unknown = {}, tool_use_id?: string) => ({ tool, input, isRunning: false, isErrored: false, isInterrupted: false, output, tool_use_id })
const mountGroup = ($: any, calls: unknown[], { isActive = false, isExpanded = false } = {}) =>
  $.ui.mount({ ...SITE, component: 'ToolGroup', props: { calls, isActive, isExpanded } } as any)
const mountRow = ($: any, tool_use_id: string, tool: string, input: unknown, more: object = {}) =>
  $.ui.mount({ ...SITE, component: 'ToolUse', props: { tool_use_id, tool, input, isRunning: false, isErrored: false, isInterrupted: false, ...more } } as any)
// How many Text elements hold exactly this text; a Text that wraps it (the tree's branch row) does not count.
const textCount = async (ui: any, text: string) => (await ui.findAll({ type: 'Text', text } as any)).filter((found: any) => found.text === text).length
// Lets events the mod only listens to pass through a test run.
const passThrough = (on: any, ...events: string[]) => events.forEach(event => on(event, () => ({ result: { success: true }, text: '' }) as any))
const endTurn = ($: any, agentId?: string) => $.turn.complete({ answer: '', durationMs: 0, isAborted: false, turnId: 't', reason: 'answer', agentId } as any)

// Answers the session's transcript: the lines /color wrote, then a /color run that reads them.
async function pickColor($: any, on: any, transcript: string) {
  on('session.info', () => ({ value: { transcriptPath: 'session.jsonl' } }))
  on('fs.exists', () => ({ value: true }))
  on('fs.stat', () => ({ value: { size: transcript.length } }))
  on('fs.read', () => ({ value: transcript }))
  on('command.run', () => ({ text: '' }))
  await $.command.run({ command: 'color', args: '' } as any)
}

test('a typed message is drawn by the mod inside a grey rounded frame', async $ => {
  const ui = await $.ui.mount({ ...SITE, component: 'UserMessage', props: typed('composer') })
  const frame: any = await ui.find({ type: 'Box' })
  expect(frame?.props.borderStyle).toBe('round')
  expect(frame?.props.borderColor).toBe('inactive')
  expect(frame?.props.marginY).toBe(1)
  expect(await ui.keepsBeneath()).toBe(false)
  await ui.unmount()
})

test('a notification keeps its normal row', async $ => {
  const ui = await $.ui.mount({ ...SITE, component: 'UserMessage', props: typed('task-notification') })
  expect(await ui.keepsBeneath()).toBe(true)
  await ui.unmount()
})

test('with no session colour a reply gets a grey bar', async $ => {
  const ui = await $.ui.mount({ ...SITE, component: 'AssistantMessage', props: REPLY })
  const bar: any = await ui.find({ type: 'Box' })
  expect(bar?.props.borderStyle).toBe('quote')
  expect(bar?.props.borderColor).toBe('inactive')
  expect(await ui.keepsBeneath()).toBe(false)
  await ui.unmount()
})

test('the last /color pick colours the frame and draws the reply bar', async ($, on) => {
  await pickColor($, on, [
    '{"type":"agent-color","agentColor":"red","sessionId":"s"}',
    '{"type":"user","message":"mentions \\"type\\":\\"agent-color\\""}',
    '{"type":"agent-color","agentColor":"cyan","sessionId":"s"}',
  ].join('\n'))
  const message = await $.ui.mount({ ...SITE, component: 'UserMessage', props: typed('composer') })
  expect(((await message.find({ type: 'Box' })) as any)?.props.borderColor).toBe(CYAN)
  const reply = await $.ui.mount({ ...SITE, component: 'AssistantMessage', props: REPLY })
  const bar: any = (await reply.findAll({ type: 'Box' })).find((box: any) => box.props.borderColor === CYAN)
  expect(bar?.props.borderStyle).toBe('quote')
  expect(((await reply.find({ type: 'Markdown' } as any)) as any)?.props.text).toBe('an answer')
})

test('a reset colour brings back the grey frame', async ($, on) => {
  await pickColor($, on, '{"type":"agent-color","agentColor":"cyan"}\n{"type":"agent-color","agentColor":"default"}')
  const message = await $.ui.mount({ ...SITE, component: 'UserMessage', props: typed('composer') })
  expect(((await message.find({ type: 'Box' })) as any)?.props.borderColor).toBe('inactive')
})

const ROUND = {
  questions: [
    { question: 'Which bar?', header: 'Reply bar' },
    { question: 'Which frames?', header: 'Frames' },
    { question: 'Skipped?', header: 'Skipped' },
  ],
  answers: { 'Which bar?': 'Thin', 'Which frames?': 'Round, Bold' },
}

test('the answered questions of a round are read with their answers', () => {
  expect(answersOf(ROUND)).toEqual([{ question: 'Which bar?', answer: 'Thin' }, { question: 'Which frames?', answer: 'Round, Bold' }])
  expect(answersOf({ ...ROUND, answers: {}, response: ' my own words ' })).toEqual([{ question: 'Your own words', answer: 'my own words' }])
})

test('the answers show under the line that counts the tool calls', async $ => {
  const calls = [toolCall('Grep'), toolCall('AskUserQuestion', {}, ROUND)]
  const ui = await mountGroup($, calls)
  expect(await ui.keepsBeneath()).toBe(true)
  expect(await ui.find({ type: 'Text', text: 'Which frames?' } as any)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '→ Round, Bold' } as any)).toBeDefined()
  await ui.unmount()
  const unfolded = await mountGroup($, calls, { isExpanded: true })
  expect(await unfolded.find({ type: 'Text', text: '→ Thin' } as any)).toBeUndefined()
})

test('an answered question round with its own row shows each question with its answer under it', async $ => {
  const ui = await mountRow($, 'q1', 'AskUserQuestion', {}, { output: ROUND })
  expect(await ui.keepsBeneath()).toBe(false)
  expect(await ui.drawn()).toMatchObject({ type: 'Box', props: { marginTop: 1 } })
  expect(await textCount(ui, 'Which frames?')).toBe(1)
  expect(await textCount(ui, '→ Round, Bold')).toBe(1)
  await ui.unmount()
})

test('the skills and agents of a group show as pills under its line', async $ => {
  expect(pillsOf([
    toolCall('Skill', { skill: 'example:sync' }), toolCall('Bash'), toolCall('Skill', { skill: 'example:sync' }),
    toolCall('Agent', { description: 'Survey the code', subagent_type: 'Explore' }), toolCall('Agent', { description: 'Review plan' }),
  ])).toEqual([
    { kind: 'skill', label: 'example:sync' },
    { kind: 'agent', label: 'Explore · Survey the code' },
    { kind: 'agent', label: 'Review plan' },
  ])
  const ui = await mountGroup($, [toolCall('Grep'), toolCall('Skill', { skill: 'example:test-live', args: 'x' })])
  expect(await ui.find({ type: 'Text', text: 'example:test-live' } as any)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Skills' } as any)).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Agents' } as any)).toBeUndefined()
  const boxes: any[] = await ui.findAll({ type: 'Box' } as any)
  expect(boxes.some(box => box.props.borderStyle === 'round' && box.props.borderColor === '#d97757')).toBe(true)
  await ui.unmount()
})

test('the agents of a group show under an Agents branch in blue', async $ => {
  const ui = await mountGroup($, [toolCall('Agent', { description: 'Survey the code', subagent_type: 'Explore' })])
  expect(await textCount(ui, 'Agents')).toBe(1)
  expect(await textCount(ui, 'Skills')).toBe(0)
  expect(await textCount(ui, 'Explore · Survey the code')).toBe(1)
  await ui.unmount()
})

test('a skill called from a running script shows on the live tool line at once', async ($, on) => {
  on('tool.call', () => ({ result: { success: true } }) as any)
  await $.tool.call({ tool: 'Skill', skill: 'example:sync' } as any)
  const live = await mountGroup($, [], { isActive: true })
  expect(await live.find({ type: 'Text', text: 'example:sync' } as any)).toBeDefined()
  await live.unmount()
  const done = await mountGroup($, [])
  expect(await done.find({ type: 'Text', text: 'example:sync' } as any)).toBeUndefined()
})

test('an agent the main conversation starts shows on the live line, one a subagent starts does not', async ($, on) => {
  passThrough(on, 'tool.call', 'turn.complete')
  await $.tool.call({ tool: 'Agent', description: 'Survey the code', subagent_type: 'Explore' } as any)
  await $.tool.call({ tool: 'Agent', description: 'Inner work', agentId: 'a1' } as any)
  const live = await mountGroup($, [], { isActive: true })
  expect(await textCount(live, 'Agents')).toBe(1)
  expect(await textCount(live, 'Explore · Survey the code')).toBe(1)
  expect(await textCount(live, 'Inner work')).toBe(0)
  const boxes: any[] = await live.findAll({ type: 'Box' } as any)
  expect(boxes.some(box => box.props.borderStyle === 'round' && box.props.borderColor === '#6a9bcc')).toBe(true)
  await live.unmount()
  await endTurn($)
})

test('a skill the engine expands for the model shows on the live line, once, with or without its plugin prefix', async ($, on) => {
  passThrough(on, 'skill.prompt', 'turn.complete')
  await $.skill.prompt({ skill: 'example:revise-code', text: 'x' } as any)
  const live = await mountGroup($, [], { isActive: true })
  expect(await textCount(live, 'example:revise-code')).toBe(1)
  await live.unmount()
  const held = await mountGroup($, [toolCall('Skill', { skill: 'revise-code' })], { isActive: true })
  expect(await textCount(held, 'revise-code')).toBe(1)
  expect(await textCount(held, 'example:revise-code')).toBe(0)
  await held.unmount()
  await endTurn($)
})

test('the end of the main turn clears the live line, the end of a subagent turn does not', async ($, on) => {
  passThrough(on, 'skill.prompt', 'turn.complete')
  await $.skill.prompt({ skill: 'example:sync-live', text: 'x' } as any)
  await endTurn($, 'a1')
  const kept = await mountGroup($, [], { isActive: true })
  expect(await textCount(kept, 'example:sync-live')).toBe(1)
  await kept.unmount()
  await endTurn($)
  const cleared = await mountGroup($, [], { isActive: true })
  expect(await textCount(cleared, 'example:sync-live')).toBe(0)
  await cleared.unmount()
})

test('an older line that shows a call for the first time takes its pill off the live line', async ($, on) => {
  passThrough(on, 'tool.call', 'skill.prompt', 'turn.complete')
  await endTurn($)
  await $.tool.call({ tool: 'Agent', description: 'Survey', tool_use_id: 'agent-1' } as any)
  await $.skill.prompt({ skill: 'example:sync', text: 'x' } as any)
  const older = await mountGroup($, [toolCall('Agent', { description: 'Survey' }, {}, 'agent-1'), toolCall('Skill', { skill: 'example:sync' }, {}, 'skill-1')])
  await older.unmount()
  const live = await mountGroup($, [], { isActive: true })
  expect(await textCount(live, 'Survey')).toBe(0)
  expect(await textCount(live, 'example:sync')).toBe(0)
  await live.unmount()
  await endTurn($)
})

test('a Skill call drawn as its own row shows its pill under the row, not on the live line', async ($, on) => {
  passThrough(on, 'skill.prompt', 'turn.complete')
  await endTurn($)
  await $.skill.prompt({ skill: 'example:execute-orchestrated-work', text: 'x' } as any)
  const row = await mountRow($, 'skill-3', 'Skill', { skill: 'example:execute-orchestrated-work' })
  expect(await textCount(row, 'example:execute-orchestrated-work')).toBe(1)
  expect(await row.keepsBeneath()).toBe(true)
  await row.unmount()
  const live = await mountGroup($, [], { isActive: true })
  expect(await textCount(live, 'example:execute-orchestrated-work')).toBe(0)
  await live.unmount()
  await endTurn($)
})

test('an Agent call drawn as its own row shows its pill in blue under the row, a Task call too', async $ => {
  for (const [id, tool] of [['agent-row-1', 'Agent'], ['agent-row-2', 'Task']] as const) {
    const row = await mountRow($, id, tool, { description: 'Survey the code', subagent_type: 'Explore' })
    expect(await row.keepsBeneath()).toBe(true)
    expect(await textCount(row, 'Agents')).toBe(1)
    expect(await textCount(row, 'Explore · Survey the code')).toBe(1)
    const boxes: any[] = await row.findAll({ type: 'Box' } as any)
    expect(boxes.some(box => box.props.borderStyle === 'round' && box.props.borderColor === '#6a9bcc')).toBe(true)
    await row.unmount()
  }
})

test('a row of another call, an unfolded row and a question round with no answers keep the normal row', async $ => {
  const rows = [
    await mountRow($, 'plain-1', 'Bash', { command: 'ls' }),
    await mountRow($, 'plain-2', 'Skill', { skill: 'example:unfolded' }, { isExpanded: true }),
    await mountRow($, 'plain-3', 'AskUserQuestion', {}, { isExpanded: true, output: ROUND }),
    await mountRow($, 'plain-4', 'AskUserQuestion', {}, { output: { questions: ROUND.questions, answers: {} } }),
  ]
  for (const row of rows) {
    expect(await row.keepsBeneath()).toBe(true)
    expect(await row.findAll({ type: 'Text' } as any)).toHaveLength(0)
    expect(await row.findAll({ type: 'Box' } as any)).toHaveLength(0)
    await row.unmount()
  }
})

test('a Skill call drawn as its own row stays off the live line once the engine expands the skill', async ($, on) => {
  passThrough(on, 'tool.call', 'skill.prompt', 'turn.complete')
  await endTurn($)
  await $.tool.call({ tool: 'Skill', skill: 'example:fix-tests', tool_use_id: 'skill-9' } as any)
  await (await mountRow($, 'skill-9', 'Skill', { skill: 'example:fix-tests' })).unmount()
  await $.skill.prompt({ skill: 'example:fix-tests', text: 'x' } as any)
  const live = await mountGroup($, [], { isActive: true })
  expect(await textCount(live, 'example:fix-tests')).toBe(0)
  await live.unmount()
  await endTurn($)
})

test('a call whose own row is drawn before the call starts stays off the live line', async ($, on) => {
  passThrough(on, 'tool.call', 'skill.prompt', 'turn.complete')
  await endTurn($)
  await (await mountRow($, 'skill-10', 'Skill', { skill: 'example:fix-tests' })).unmount()
  await $.tool.call({ tool: 'Skill', skill: 'example:fix-tests', tool_use_id: 'skill-10' } as any)
  await $.skill.prompt({ skill: 'example:fix-tests', text: 'x' } as any)
  const live = await mountGroup($, [], { isActive: true })
  expect(await textCount(live, 'example:fix-tests')).toBe(0)
  await live.unmount()
  await endTurn($)
})

test('the row that launches several agents at once takes their pills off the live line and adds none', async ($, on) => {
  passThrough(on, 'tool.call', 'turn.complete')
  await endTurn($)
  await $.tool.call({ tool: 'Agent', description: 'Check the callers', subagent_type: 'general-purpose', tool_use_id: 'agent-a' } as any)
  await $.tool.call({ tool: 'Agent', description: 'Review the runner', subagent_type: 'general-purpose', tool_use_id: 'agent-b' } as any)
  // Claude Code draws such a launch as one row of its own, whose call carries no input.
  const row = await mountRow($, 'agent-a', 'Agent', {})
  expect(await textCount(row, 'Agents')).toBe(0)
  expect(await row.keepsBeneath()).toBe(true)
  await row.unmount()
  const live = await mountGroup($, [], { isActive: true })
  expect(await textCount(live, 'Agents')).toBe(0)
  await live.unmount()
  await endTurn($)
})

test('an older line drawn again does not take a skill called a second time off the live line', async ($, on) => {
  passThrough(on, 'skill.prompt', 'turn.complete')
  await endTurn($)
  const calls = [toolCall('Skill', { skill: 'example:sync' }, {}, 'skill-2')]
  await (await mountGroup($, calls)).unmount()
  await $.skill.prompt({ skill: 'example:sync', text: 'x' } as any)
  await (await mountGroup($, calls)).unmount()
  const live = await mountGroup($, [], { isActive: true })
  expect(await textCount(live, 'example:sync')).toBe(1)
  await live.unmount()
  await endTurn($)
})
