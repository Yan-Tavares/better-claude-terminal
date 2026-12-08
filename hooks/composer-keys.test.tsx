// Tests of composer-keys.tsx on a stand-in engine: the composer keys (Ctrl+A, Backspace or Delete, Ctrl+U),
// the hidden cut button in the footer, and the Alt+V toast for a picture on the clipboard.
import { expect } from 'claude-code/testing'
import { selectedSpan } from './composer-keys'
import { test } from './testing'

// Stands for the engine's answer on the given platform; the mod asks for the clipboard on Windows alone.
const onPlatform = (on: any, platform: string) => on('session.info', () => ({ value: { platform } }) as any)

// Stands for the engine beneath the mod: an edit that reaches it comes back with this mark.
const PASSED_ON = '!'
const COMPOSER = { origin: { kind: 'composer' }, inputText: '' } as const
const COPY_FAILED = { isCopied: false, reason: 'no-clipboard' } as const
const NOT_COPIED_TOAST = 'The message was not copied (no-clipboard).'
const CUT_TOAST = 'Message cut to the clipboard.'
const FOOTER = { plugin: 'better-claude-terminal', surface: 'terminal', component: 'SessionMode' } as const

const CTRL_A = { key: 'a', ctrl: true }
const CTRL_U = { key: 'u', ctrl: true }

// Answers the clipboard, the toasts and the engine's own edit, and records what the mod asked.
function listen(on: any, copyResult: object = { isCopied: true }) {
  const seen = { copies: [] as string[], surfaces: [] as unknown[], toasts: [] as string[] }
  on('ui.copy', (_: unknown, e: any) => {
    seen.copies.push(e.text)
    seen.surfaces.push(e.surface)
    return { value: copyResult }
  })
  on('ui.toast', (_: unknown, e: any) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })
  on('prompt.edit', (_: unknown, e: any) => ({ text: e.text + PASSED_ON, cursor: e.cursor }))
  return seen
}

// Answers the composer for the cut button and records what the button writes into it.
function holdComposer(on: any, text: string) {
  const filled: object[] = []
  on('prompt.read', () => ({ value: { text, cursor: text.length } }))
  on('prompt.fill', (_: unknown, e: any) => {
    filled.push({ text: e.text, mode: e.mode, ...(e.cursor !== undefined && { cursor: e.cursor }) })
    return { isFilled: true, text: e.text, cursor: 0 }
  })
  return filled
}

// The footer with no mode labels: the hidden cut button is all the mod adds.
async function mountEmptyFooter($: any) {
  return $.ui.mount({ ...FOOTER, props: { modes: [] } })
}

const edit = ($: any, text: string, key?: object, cursor = text.length): Promise<any> =>
  $.prompt.edit({ ...COMPOSER, text, cursor, start: cursor, end: cursor, ...(key && { key }) })

test('Ctrl+A highlights the whole message, keeps text and cursor and copies nothing', async ($, on) => {
  const seen = listen(on)
  const result = await edit($, 'hello world', CTRL_A, 3)
  expect(result).toEqual({
    text: 'hello world',
    cursor: 3,
    decorations: [{ start: 0, end: 11, color: 'inverseText', backgroundColor: 'suggestion' }],
  })
  expect(seen.copies).toEqual([])
  expect(seen.toasts).toEqual([])
})

test('Backspace or Delete as the next edit empties the highlighted message', async ($, on) => {
  listen(on)
  for (const key of ['backspace', 'delete']) {
    await edit($, 'hello', CTRL_A)
    expect(await edit($, 'hello', { key })).toEqual({ text: '', cursor: 0 })
  }
})

test('the highlight ends with the next edit, with a changed text, and for Ctrl or Meta keys', async ($, on) => {
  listen(on)
  const marked = (text: string) => text + PASSED_ON

  await edit($, 'hello', CTRL_A)
  await edit($, 'hello', { key: 'x' })
  expect((await edit($, 'hello', { key: 'backspace' })).text).toBe(marked('hello'))

  await edit($, 'hello', CTRL_A)
  expect((await edit($, 'hello world', { key: 'backspace' })).text).toBe(marked('hello world'))

  for (const modifier of [{ ctrl: true }, { meta: true }]) {
    await edit($, 'hello', CTRL_A)
    expect((await edit($, 'hello', { key: 'backspace', ...modifier })).text).toBe(marked('hello'))
  }

  expect((await edit($, 'hello', { key: 'delete' })).text).toBe(marked('hello'))
})

test('Ctrl+U copies the whole message, empties the composer and toasts', async ($, on) => {
  const seen = listen(on)
  expect(await edit($, 'bye', CTRL_U)).toEqual({ text: '', cursor: 0 })
  expect(seen.copies).toEqual(['bye'])
  expect(seen.toasts).toEqual([CUT_TOAST])
})

test('a failed copy on Ctrl+U keeps the text, toasts the reason and leaves nothing highlighted', async ($, on) => {
  const seen = listen(on, COPY_FAILED)
  expect(await edit($, 'hello', CTRL_U, 2)).toEqual({ text: 'hello', cursor: 2 })
  expect(seen.toasts).toEqual([NOT_COPIED_TOAST])
  expect((await edit($, 'hello', { key: 'backspace' })).text).toBe('hello' + PASSED_ON)
})

test('an empty composer and any other key pass on with no copy', async ($, on) => {
  const seen = listen(on)
  const passed: [string, object | undefined][] = [
    ['', CTRL_A],
    ['', CTRL_U],
    ['hello', { key: 'a' }],
    ['hello', { key: 'a', ctrl: true, shift: true }],
    ['hello', { key: 'a', ctrl: true, meta: true }],
    ['hello', { key: 'k', ctrl: true }],
    ['hello', undefined],
  ]
  for (const [text, key] of passed) {
    expect((await edit($, text, key)).text).toBe(text + PASSED_ON)
  }
  expect(seen.copies).toEqual([])
  expect(seen.toasts).toEqual([])
})

test('the footer keeps the engine labels and hides the cut button', async ($) => {
  const ui = await $.ui.mount({ ...FOOTER, props: { modes: ['focus'] } })
  const tree: any = await ui.drawn()
  expect(tree).toMatchObject({ type: 'Box', props: { flexDirection: 'column', alignItems: 'flex-end' } })
  expect(tree.children).toHaveLength(2)
  expect(tree.children[0]).toMatchObject({ type: 'engine' })
  expect(await ui.keepsBeneath()).toBe(true)
  expect(tree.children[1]).toMatchObject({ type: 'Box', props: { display: 'none' } })
  expect(tree.children[1].children[0]).toMatchObject({
    type: 'Button',
    props: { key: 'cut', label: 'Ctrl+X cut message', action: 'app:cycleDiffBase', plain: true, dimColor: true },
  })
  await ui.unmount()
})

test('the cut button copies the message, empties the composer and toasts', async ($, on) => {
  const seen = listen(on)
  const filled = holdComposer(on, 'hello')
  const ui = await mountEmptyFooter($)
  await ui.press({ key: 'cut' })
  expect(seen.copies).toEqual(['hello'])
  expect(seen.surfaces).toEqual(['terminal'])
  expect(filled).toEqual([{ text: '', mode: 'replace' }])
  expect(seen.toasts).toEqual([CUT_TOAST])
  await ui.unmount()
})

test('the cut button does nothing in an empty composer', async ($, on) => {
  const seen = listen(on)
  const filled = holdComposer(on, '')
  const ui = await mountEmptyFooter($)
  await ui.press({ key: 'cut' })
  expect(seen.copies).toEqual([])
  expect(filled).toEqual([])
  expect(seen.toasts).toEqual([])
  await ui.unmount()
})

test('the cut button keeps the text and toasts the reason when the copy fails', async ($, on) => {
  const seen = listen(on, COPY_FAILED)
  const filled = holdComposer(on, 'hello')
  const ui = await mountEmptyFooter($)
  await ui.press({ key: 'cut' })
  expect(filled).toEqual([])
  expect(seen.toasts).toEqual([NOT_COPIED_TOAST])
  await ui.unmount()
})

const CUT_SELECTION_TOAST = 'Selection cut to the clipboard.'

// Answers the mouse selection; set `selection.text` to change it, undefined for none.
function selects(on: any, text?: string) {
  const selection = { text }
  on('ui.selection', () => ({ value: selection.text === undefined ? undefined : { text: selection.text } }))
  return selection
}

test('selectedSpan finds a selected text that is in the message once', () => {
  expect(selectedSpan('alpha beta gamma', 'beta')).toEqual({ start: 6, end: 10 })
  expect(selectedSpan('beta x beta', 'beta')).toBe('repeated')
  expect(selectedSpan('aa x aa', 'aa')).toBe('repeated')
  expect(selectedSpan('see aa x aaa', 'aa')).toBe('repeated')
})

test('selectedSpan cuts a text that repeats where any cut of it leaves the same message', () => {
  // Part of a run of one letter.
  expect(selectedSpan('x aaaaaaaaaaaaaa y', 'aaaa')).toEqual({ start: 2, end: 6 })
  expect(selectedSpan('aaa', 'aa')).toEqual({ start: 0, end: 2 })
  // Part of a repeated pattern.
  expect(selectedSpan('abababc', 'abab')).toEqual({ start: 0, end: 4 })
  // Selected white space before the text of each copy.
  expect(selectedSpan('a  aaa', ' aa')).toEqual({ start: 1, end: 5 })
  expect(selectedSpan('alpha', 'beta')).toBeUndefined()
  expect(selectedSpan('alpha', '')).toBeUndefined()
  expect(selectedSpan('alpha', '   ')).toBeUndefined()
})

test('selectedSpan reads the rows as the composer draws them', () => {
  // The prompt mark before the first row.
  expect(selectedSpan('alpha beta', '❯ alpha')).toEqual({ start: 0, end: 5 })
  // Two spaces before each row under it; the line's own spaces stay.
  expect(selectedSpan('first line\n  second line', 'line\n    second')).toEqual({ start: 6, end: 19 })
  // A long line wrapped inside a word, and at a space.
  expect(selectedSpan('third xxxxx end', 'xxx\n  xx end')).toEqual({ start: 6, end: 15 })
  expect(selectedSpan('one two three', 'two\n  three')).toEqual({ start: 4, end: 13 })
  // Selected white space before the text is cut with it, and is no second copy.
  expect(selectedSpan('alpha beta', ' beta')).toEqual({ start: 5, end: 10 })
  // Signs that mean something in a pattern are plain text.
  expect(selectedSpan('cost (1+2)*3?', '(1+2)*3?')).toEqual({ start: 5, end: 13 })
})

test('a selected text that is in the message more than once is not cut, also on a second press', async ($, on) => {
  const seen = listen(on)
  selects(on, 'beta')
  const filled = holdComposer(on, 'beta and beta')
  const ui = await mountEmptyFooter($)
  await ui.press({ key: 'cut' })
  await ui.press({ key: 'cut' })
  expect(seen.copies).toEqual([])
  expect(filled).toEqual([])
  const repeated = 'Selected text occurs more than once. Select a longer part.'
  expect(seen.toasts).toEqual([repeated, repeated])
  await ui.unmount()
})

test('the cut button cuts only a new mouse selection in the message', async ($, on) => {
  const seen = listen(on)
  selects(on, 'beta ')
  const filled = holdComposer(on, 'alpha beta gamma')
  const ui = await mountEmptyFooter($)
  await ui.press({ key: 'cut' })
  expect(seen.copies).toEqual(['beta '])
  expect(filled).toEqual([{ text: 'alpha gamma', mode: 'replace', cursor: 6 }])
  expect(seen.toasts).toEqual([CUT_SELECTION_TOAST])
  await ui.unmount()
})

test('the cut button cuts the whole message when the selection is old, used, elsewhere or all of it', async ($, on) => {
  const seen = listen(on)
  const selection = selects(on, 'beta')
  const filled = holdComposer(on, 'alpha beta')
  const ui = await mountEmptyFooter($)
  const cutTwice = async () => {
    await ui.press({ key: 'cut' })
    await ui.press({ key: 'cut' })
  }

  // Selected before the last key: old.
  await edit($, 'alpha beta', { key: 'a' })
  await ui.press({ key: 'cut' })
  // Cut once: used, so the second press cuts the whole message.
  selection.text = 'alpha'
  await cutTwice()
  // In the transcript: not in the message.
  selection.text = 'from a reply'
  await ui.press({ key: 'cut' })
  // All of the message.
  selection.text = 'alpha beta'
  await ui.press({ key: 'cut' })

  expect(seen.copies).toEqual(['alpha beta', 'alpha', 'alpha beta', 'alpha beta', 'alpha beta'])
  expect(filled.map((f: any) => f.text)).toEqual(['', ' beta', '', '', ''])
  expect(seen.toasts).toEqual([CUT_TOAST, CUT_SELECTION_TOAST, CUT_TOAST, CUT_TOAST, CUT_TOAST])
  await ui.unmount()
})

test('a click in the composer, a move with no key, keeps the selection new', async ($, on) => {
  const seen = listen(on)
  selects(on, 'beta')
  const filled = holdComposer(on, 'alpha beta')
  const ui = await mountEmptyFooter($)
  await edit($, 'alpha beta', undefined, 3)
  await ui.press({ key: 'cut' })
  expect(seen.copies).toEqual(['beta'])
  expect(filled).toEqual([{ text: 'alpha ', mode: 'replace', cursor: 6 }])
  await ui.unmount()
})

test('a failed copy of the selection keeps the text and toasts the reason', async ($, on) => {
  const seen = listen(on, COPY_FAILED)
  selects(on, 'beta')
  const filled = holdComposer(on, 'alpha beta')
  const ui = await mountEmptyFooter($)
  await ui.press({ key: 'cut' })
  expect(filled).toEqual([])
  expect(seen.toasts).toEqual(['The selection was not copied (no-clipboard).'])
  await ui.unmount()
})

// Answers the PowerShell call that asks whether the clipboard holds a picture; the call
// answers `stdout`. Records each call's arguments and each toast.
function clipboardHolds(on: any, stdout: string) {
  const seen = { runs: [] as string[][], toasts: [] as string[] }
  on('process.run', (_: unknown, e: any) => {
    seen.runs.push(e.argv ?? [])
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.toast', (_: unknown, e: any) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })
  return seen
}

const PICTURE = 'PICTURE'
const NO_PICTURE = ''
const PICTURE_TOAST = 'Press Alt+V to paste the picture on the clipboard.'

// Stands for the engine beneath the mod: it applies the edit's splice, then adds the mark.
function engineSplices(on: any) {
  on('prompt.edit', (_: unknown, e: any) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end) + PASSED_ON, cursor: e.start + e.inputText.length }))
}

// An empty paste at the end of "see ": what the composer gets when the clipboard holds only a picture.
const pasteNothing = ($: any): Promise<any> => edit($, 'see ')

test('an empty paste with a picture on the clipboard toasts Alt+V and passes on unchanged', async ($, on) => {
  onPlatform(on, 'windows')
  engineSplices(on)
  const seen = clipboardHolds(on, PICTURE + '\r\n')
  expect((await pasteNothing($)).text).toBe('see ' + PASSED_ON)
  expect(seen.toasts).toEqual([PICTURE_TOAST])
  expect(seen.runs.length).toBe(1)
  expect(seen.runs[0]?.join(' ')).toContain('ContainsImage()')
})

test('an empty paste with no picture on the clipboard passes on with no toast', async ($, on) => {
  onPlatform(on, 'windows')
  engineSplices(on)
  const seen = clipboardHolds(on, NO_PICTURE)
  expect((await pasteNothing($)).text).toBe('see ' + PASSED_ON)
  expect(seen.toasts).toEqual([])
})

test('Ctrl+V as a key passes on to the paste of Claude Code, with no PowerShell', async ($, on) => {
  onPlatform(on, 'windows')
  engineSplices(on)
  const seen = clipboardHolds(on, PICTURE)
  const CTRL_V = { key: 'v', ctrl: true }
  expect((await edit($, 'see ', CTRL_V)).text).toBe('see ' + PASSED_ON)
  expect((await edit($, '', CTRL_V)).text).toBe(PASSED_ON)
  await edit($, 'old', CTRL_A)
  expect((await edit($, 'old', CTRL_V)).text).toBe('old' + PASSED_ON)
  expect(seen.runs.length).toBe(0)
  expect(seen.toasts).toEqual([])
})

test('off Windows the mod runs no PowerShell and shows no toast', async ($, on) => {
  onPlatform(on, 'linux')
  engineSplices(on)
  const seen = clipboardHolds(on, PICTURE)
  expect((await pasteNothing($)).text).toBe('see ' + PASSED_ON)
  expect(seen.runs.length).toBe(0)
  expect(seen.toasts).toEqual([])
})
