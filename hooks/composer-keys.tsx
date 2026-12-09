import type { ClientKeyEvent, EngineInterface, On, PromptBox, PromptEditInput, PromptEditResult, Register, UiCopyArgs } from 'claude-code'
import { isCliSession } from './cli-only'
import { reportFailure } from './report-failure'
import { isWindows } from './windows'

// Windows-style keys for the composer of Claude Code's terminal, which has no selection of its own:
// Ctrl+A, Backspace or Delete after it, Ctrl+U, Ctrl+X, and an Alt+V toast for a picture paste.

// The composer never passes Ctrl+X to a mod. /bct-setup-keys binds Ctrl+X in keybindings.json to
// this engine action, and the hidden cut button takes the key of the action. Only the diff panel
// handles the action too, so there Ctrl+X cycles the diff base instead of cutting.
const CUT_ACTION = 'app:cycleDiffBase'

const CUT_TOAST = 'Message cut to the clipboard.'
const CUT_SELECTION_TOAST = 'Selection cut to the clipboard.'
const REPEATED_SELECTION_TOAST = 'Selected text occurs more than once. Select a longer part.'
const PICTURE_TOAST = 'Press Alt+V to paste the picture on the clipboard.'

const POWERSHELL_TIMEOUT_MS = 10_000

async function copyOrToast($: EngineInterface, args: UiCopyArgs, what = 'message'): Promise<boolean> {
  const copied = await $.ui.copy(args)
  if (!copied.isCopied) $.ui.toast(`The ${what} was not copied (${copied.reason}).`)
  return copied.isCopied
}

// Undefined with no selection, and outside the fullscreen view.
async function mouseSelection($: EngineInterface): Promise<string | undefined> {
  const selection = await $.ui.selection().catch(() => undefined)
  return selection?.text || undefined
}

// The engine keeps answering the last mouse selection after a key takes its highlight down.
// So the selection seen at the last edit or at the last cut is old, and Ctrl+X does not cut it.
let oldSelection: string | undefined

// A selection in the composer holds its rows as drawn: the prompt mark before the first row,
// two spaces before each row under it, and a long line broken where it wraps. So the selected
// rows match the draft with any white space where one row ends and the next begins.
const PROMPT_MARK = /^❯ ?/
const ROW_INDENT = '  '
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function leadingBlanks(text: string): string {
  return text.match(/^[ \t]*/)![0]
}

function selectionPattern(selected: string): RegExp {
  const [firstRow = '', ...otherRows] = selected.replace(/\r\n/g, '\n').split('\n')
  const first = firstRow.replace(PROMPT_MARK, '')
  const lead = leadingBlanks(first)
  const parts = [first.slice(lead.length), ...otherRows.map(row => (row.startsWith(ROW_INDENT) ? row.slice(ROW_INDENT.length) : row))]
  // Selected white space before the text is white space in the draft, or the indent of a row.
  return new RegExp((lead ? '(?:[ \\t]+|(?<=^|\\n))' : '') + parts.map(escapeRegExp).join('\\s*'), 'g')
}

type Span = { start: number; end: number }

// Whether cutting either span leaves the same message, as two copies in a run of one letter do.
// `b` starts after `a`.
function cutsAlike(draft: string, a: Span, b: Span): boolean {
  if (a.end - a.start === b.end - b.start) return draft.slice(a.start, b.start) === draft.slice(a.end, b.end)
  return draft.slice(0, a.start) + draft.slice(a.end) === draft.slice(0, b.start) + draft.slice(b.end)
}

// The span of the draft that the selected text covers. The engine gives the text and not where it
// lies. So a text that is in the draft more than once answers 'repeated', unless a cut of any
// copy leaves the same message. A text that is not in the draft (a selection in the transcript)
// answers undefined.
export function selectedSpan(draft: string, selected: string): Span | 'repeated' | undefined {
  if (selected.trim() === '') return undefined
  const pattern = selectionPattern(selected)
  let first: Span | undefined
  let previous: Span | undefined
  for (let found = pattern.exec(draft); found && found[0] !== ''; found = pattern.exec(draft)) {
    const span = { start: found.index, end: found.index + found[0].length }
    if (previous && !cutsAlike(draft, previous, span)) return 'repeated'
    first ??= span
    previous = span
    // The next copy can overlap this one, but starts past the white space before its text.
    pattern.lastIndex = found.index + leadingBlanks(found[0]).length + 1
  }
  return first
}

async function cutFromComposer($: EngineInterface, box: PromptBox, surface: UiCopyArgs['surface']) {
  const selected = await mouseSelection($)
  const span = selected !== undefined && selected !== oldSelection ? selectedSpan(box.text, selected) : undefined
  if (span === 'repeated') {
    $.ui.toast(REPEATED_SELECTION_TOAST)
    return
  }
  oldSelection = selected
  if (span && span.end - span.start < box.text.length) {
    if (!(await copyOrToast($, { text: box.text.slice(span.start, span.end), surface }, 'selection'))) return
    await $.prompt.fill({ text: box.text.slice(0, span.start) + box.text.slice(span.end), mode: 'replace', cursor: span.start })
    $.ui.toast(CUT_SELECTION_TOAST)
    return
  }
  if (!(await copyOrToast($, { text: box.text, surface }))) return
  await $.prompt.fill({ text: '', mode: 'replace' })
  $.ui.toast(CUT_TOAST)
}

// The cut button is hidden: it draws nothing and takes no room, but it stays mounted, so Ctrl+X
// still presses it. The footer is drawn as before (next(e)).
function registerCutButton(on: On) {
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const { Box, Button } = $.ui.resolve(e)
    return (
      <Box flexDirection="column" alignItems="flex-end">
        {await next(e)}
        <Box display="none">
          <Button
            key="cut"
            label="Ctrl+X cut message"
            plain
            dimColor
            action={CUT_ACTION}
            onPress={async press => {
              const box = await $.prompt.read()
              if (box.text !== '') await cutFromComposer($, box, press.surface)
            }}
          />
        </Box>
      </Box>
    )
  }).catch(($, e, next) => reportFailure($, e, next, 'the Ctrl+X cut button'))
}

// The PowerShell script writes PICTURE_MARK when the clipboard holds a picture, and nothing when
// it does not.
const PICTURE_MARK = 'PICTURE'
const ASK_CLIPBOARD_PICTURE = [
  'Add-Type -AssemblyName System.Windows.Forms',
  `if ([System.Windows.Forms.Clipboard]::ContainsImage()) { [Console]::Out.Write('${PICTURE_MARK}') }`,
].join('\n')

// False when the clipboard holds no picture, when this is not Windows, or when PowerShell fails.
async function clipboardHoldsPicture($: EngineInterface): Promise<boolean> {
  try {
    if (!(await isWindows($))) return false
    const { stdout } = await $.process.run(['powershell', '-NoProfile', '-STA', '-Command', ASK_CLIPBOARD_PICTURE], { timeoutMs: POWERSHELL_TIMEOUT_MS })
    return stdout.trim() === PICTURE_MARK
  } catch {
    return false
  }
}

function highlightMessage(e: PromptEditInput): PromptEditResult {
  return {
    text: e.text,
    cursor: e.cursor,
    decorations: [{ start: 0, end: e.text.length, color: 'inverseText', backgroundColor: 'suggestion' }],
  }
}

async function cutMessage($: EngineInterface, e: PromptEditInput): Promise<PromptEditResult> {
  if (!(await copyOrToast($, { text: e.text }))) return { text: e.text, cursor: e.cursor }
  $.ui.toast(CUT_TOAST)
  return { text: '', cursor: 0 }
}

// The message that Ctrl+A highlighted. Any edit of the composer ends the highlight.
let highlighted: string | null = null

// An edit with no key, no text and no replaced span: a click that moves the cursor, or an empty paste.
function isBareEdit(e: PromptEditInput): boolean {
  return !e.key && e.inputText === '' && e.start === e.end
}

// Backspace or Delete, with no Ctrl or Meta.
function isPlainDelete(key: ClientKeyEvent): boolean {
  return (key.key === 'backspace' || key.key === 'delete') && !key.ctrl && !key.meta
}

function isCtrlOnly(key: ClientKeyEvent): boolean {
  return key.ctrl === true && !key.meta && !key.shift
}

// The edit that a Windows-style key makes; undefined for any other key, so the edit passes on.
async function composerKeyEdit($: EngineInterface, e: PromptEditInput, key: ClientKeyEvent, wasHighlighted: boolean): Promise<PromptEditResult | undefined> {
  if (wasHighlighted && isPlainDelete(key)) return { text: '', cursor: 0 }
  if (!isCtrlOnly(key)) return undefined
  // In an empty composer Ctrl+A and Ctrl+U pass on, so Claude Code's own use of them still works.
  if (e.text === '') return undefined
  const letter = key.key.toLowerCase()
  if (letter === 'a') {
    highlighted = e.text
    return highlightMessage(e)
  }
  if (letter === 'u') return cutMessage($, e)
  return undefined
}

async function handleEdit($: EngineInterface, e: PromptEditInput, next: (e: PromptEditInput) => Promise<PromptEditResult>): Promise<PromptEditResult> {
  if (!(await isCliSession($))) return next(e)
  // Any edit but a click or an empty paste makes the mouse selection old.
  if (!isBareEdit(e)) {
    oldSelection = await mouseSelection($)
  } else if (await clipboardHoldsPicture($)) {
    // A terminal that pastes on Ctrl+V itself pastes nothing when the clipboard holds only a
    // picture: the composer sees an empty paste. A mod cannot attach a picture, so the toast
    // points to Alt+V, which Claude Code reads as a key and answers with its own picture paste.
    $.ui.toast(PICTURE_TOAST)
  }

  const wasHighlighted = highlighted === e.text
  highlighted = null
  const { key } = e
  if (!key) return next(e)
  return (await composerKeyEdit($, e, key, wasHighlighted)) ?? next(e)
}

export const register: Register = on => {
  registerCutButton(on)
  on('prompt.edit', handleEdit).catch(($, e, next) => reportFailure($, e, next, 'the composer keys'))
}
