import { expect } from 'claude-code/testing'
import { test } from './testing'
import { fullInput, resultText } from './compact-results'

const SITE = { plugin: 'better-claude-terminal', surface: 'terminal' } as const
const FULLSCREEN = { columns: 120, rows: 40, isFullscreen: true }
const BASH = { stdout: 'one\ntwo\nthree\n', stderr: '', interrupted: false }
const mountResult = ($: any, props: Record<string, unknown>, isFullscreen = true) =>
  $.ui.mount({ ...SITE, component: 'ToolResult', viewport: { ...FULLSCREEN, isFullscreen }, props: { tool_use_id: 't1', tool: 'Bash', output: BASH, isErrored: false, ...props } } as any)

test('a result reads as text from a string, a shell result or MCP text blocks', () => {
  expect(resultText(BASH)).toBe('one\ntwo\nthree')
  expect(resultText({ stdout: '\x1b[31mred\x1b[0m', stderr: 'warn' })).toBe('red\nwarn')
  expect(resultText({ content: [{ type: 'text', text: 'a' }, { type: 'image' }] })).toBe('a')
  expect(resultText({ structuredPatch: [] })).toBeUndefined()
})

test('a result shows one line a click opens to the full text and closes again', async $ => {
  const ui = await mountResult($, {})
  expect(await ui.find({ type: 'Button', text: '⎿  ▸ 3 lines' } as any)).toBeDefined()
  expect(await ui.keepsBeneath()).toBe(false)
  await ui.press({ key: 'result-t1' })
  const open = await mountResult($, {})
  expect(await open.find({ type: 'Text', text: 'one\ntwo\nthree' } as any)).toBeDefined()
  await open.press({ key: 'result-t1' })
  const closed = await mountResult($, {})
  expect(await closed.find({ type: 'Button', text: '⎿  ▸ 3 lines' } as any)).toBeDefined()
})

test('an open result shows the full command above its output, also when the output is empty', async $ => {
  expect(fullInput({ code: 'await x' })).toEqual({ label: 'Code', text: 'await x' })
  expect(fullInput({ file_path: 'a.ts' })).toBeUndefined()
  const command = 'git grep -n -E "(other|download|steps)" -- apps'
  await $.ui.mount({ ...SITE, component: 'ToolUse', props: { tool_use_id: 't2', tool: 'Bash', input: { command }, isRunning: false, isErrored: false, isInterrupted: false } } as any)
  const empty = { tool_use_id: 't2', output: { stdout: '', stderr: '' } }
  const ui = await mountResult($, empty)
  expect(await ui.find({ type: 'Button', text: '⎿  ▸ no output' } as any)).toBeDefined()
  await ui.press({ key: 'result-t2' })
  const open = await mountResult($, empty)
  expect(await open.find({ type: 'Text', text: command } as any)).toBeDefined()
})

test('the line names the size of the result, and an open result reads "hide"', async $ => {
  const one = await mountResult($, { tool_use_id: 't3', output: 'single' })
  expect(await one.find({ type: 'Button', text: /^⎿  ▸ 1 line$/ } as any)).toBeDefined()
  const unread = await mountResult($, { tool_use_id: 't4', output: { structuredPatch: [] } })
  expect(await unread.find({ type: 'Button', text: /^⎿  ▸ show result$/ } as any)).toBeDefined()
  await one.press({ key: 'result-t3' })
  const open = await mountResult($, { tool_use_id: 't3', output: 'single' })
  expect(await open.find({ type: 'Button', text: /^⎿  ▾ hide$/ } as any)).toBeDefined()
})

test('an error, ctrl+o, the normal view and an empty result keep the normal result', async $ => {
  for (const ui of [
    await mountResult($, { isErrored: true }),
    await mountResult($, { isExpanded: true }),
    await mountResult($, {}, false),
    await mountResult($, { output: { stdout: '', stderr: '' } }),
  ]) expect(await ui.keepsBeneath()).toBe(true)
})
