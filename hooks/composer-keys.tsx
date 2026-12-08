import type { EngineInterface, On, PromptBox, PromptEditInput, PromptEditResult, Register, UiCopyArgs } from 'claude-code'
import { isCliSession } from './cli-only'
import { reportFailure } from './report-failure'
import { isWindows } from './windows'

// The composer keys part of better-claude-terminal: Windows-style keys for Claude Code's
// terminal composer, which has no selection of its own.
// Ctrl+A selects the whole message: it highlights it until the next key, and copies nothing.
// Backspace or Delete right after Ctrl+A deletes the highlighted message.
// Ctrl+U cuts the whole message: copies it, then empties the composer.
// A paste that arrives empty while the clipboard holds a picture shows a toast that points to
// Alt+V, Claude Code's own picture paste (Windows only). Ctrl+V itself stays with Claude Code.
// Ctrl+X cuts through a hidden button in the composer's footer: the part of the message selected
// with the mouse (fullscreen view), or else the whole message. The composer never passes Ctrl+X
// to a mod, so /bct-setup-keys links Ctrl+X in keybindings.json to the engine action CUT_ACTION,
// and the button takes that action's key (see README.md).
// In an empty composer Ctrl+A and Ctrl+U pass on, so Claude Code's own use of them still works.

// An engine action with no handler while the composer has the keys; only the diff panel
// handles it, so Ctrl+X cycles the diff base there instead of cutting.
const CUT_ACTION = 'app:cycleDiffBase'

const CUT_TOAST = 'Message cut to the clipboard.'

const CUT_SELECTION_TOAST = 'Selection cut to the clipboard.'

const REPEATED_SELECTION_TOAST = 'Selected text occurs more than once. Select a longer part.'

const PICTURE_TOAST = 'Press Alt+V to paste the picture on the clipboard.'

const POWERSHELL_TIMEOUT_MS = 10_000

// Copies to the clipboard. When the copy fails, toasts the reason and answers false.
async function copyOrToast($: EngineInterface, args: UiCopyArgs, what = 'message'): Promise<boolean> {
  const copied = await $.ui.copy(args)
  if (!copied.isCopied) $.ui.toast(`The ${what} was not copied (${copied.reason}).`)
  return copied.isCopied
}

// The text the person last selected with the mouse, as the engine answers it; undefined with
// none, and outside the fullscreen view.
async function mouseSelection($: EngineInterface): Promise<string | undefined> {
  const selection = await $.ui.selection().catch(() => undefined)
  return selection?.text || undefined
}

// The engine keeps answering the last mouse selection after a key takes its highlight down. So
// the selection it answered at the person's last edit, or at the last cut, is an old one, and
// Ctrl+X does not cut it.
let oldSelection: string | undefined

// A selection in the composer holds its rows as drawn: the prompt mark before the first row, two
// spaces before each row under it, and a long line broken where it wraps. So the selected rows
// match the draft with any white space where one row ends and the next begins.
const PROMPT_MARK = /^❯ ?/
const ROW_INDENT = '  '
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function selectionPattern(selected: string): RegExp {
  const rows = selected.replace(/\r\n/g, '\n').split('\n')
  const first = rows[0].replace(PROMPT_MARK, '')
  const lead = first.match(/^[ \t]*/)![0]
  const parts = [first.slice(lead.length), ...rows.slice(1).map(row => (row.startsWith(ROW_INDENT) ? row.slice(ROW_INDENT.length) : row))]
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
// lies, so a text that is in the draft more than once answers 'repeated', unless a cut of any
// copy leaves the same message. A text that is not there (a selection in the transcript)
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
    pattern.lastIndex = found.index + found[0].match(/^[ \t]*/)![0].length + 1
  }
  return first
}

// Ctrl+X: cuts the part of the message selected with the mouse since the last edit, or else the
// whole message. A selected text that is in the message more than once is not cut: a toast asks
// for a longer part. When the copy fails, the text stays.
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

// The cut button sits in the composer's footer, hidden: it draws nothing and takes no room,
// but stays mounted, so Ctrl+X still presses it. The footer's mode labels, and what other
// mods draw there, are drawn as before (next(e)).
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

// Whether the clipboard holds a picture, asked through PowerShell (Windows only). The script
// writes PICTURE_MARK when it does, and nothing when it does not.
const PICTURE_MARK = 'PICTURE'
const ASK_CLIPBOARD_PICTURE = [
  'Add-Type -AssemblyName System.Windows.Forms',
  `if ([System.Windows.Forms.Clipboard]::ContainsImage()) { [Console]::Out.Write('${PICTURE_MARK}') }`,
].join('\n')

// False also when this is not Windows, or when PowerShell fails.
async function clipboardHoldsPicture($: EngineInterface): Promise<boolean> {
  try {
    if (!(await isWindows($))) return false
    const { stdout } = await $.process.run(['powershell', '-NoProfile', '-STA', '-Command', ASK_CLIPBOARD_PICTURE], { timeoutMs: POWERSHELL_TIMEOUT_MS })
    return stdout.trim() === PICTURE_MARK
  } catch {
    return false
  }
}

// Ctrl+A: the message stays as it is and is drawn as selected.
function highlightMessage(e: PromptEditInput): PromptEditResult {
  return {
    text: e.text,
    cursor: e.cursor,
    decorations: [{ start: 0, end: e.text.length, color: 'inverseText', backgroundColor: 'suggestion' }],
  }
}

// Ctrl+U: copies the message, then empties the composer. When the copy fails, the text stays.
async function cutMessage($: EngineInterface, e: PromptEditInput): Promise<PromptEditResult> {
  if (!(await copyOrToast($, { text: e.text }))) return { text: e.text, cursor: e.cursor }
  $.ui.toast(CUT_TOAST)
  return { text: '', cursor: 0 }
}

// The message Ctrl+A highlighted, until the next edit of the composer.
let highlighted: string | null = null

async function handleEdit($: EngineInterface, e: PromptEditInput, next: (e: PromptEditInput) => Promise<PromptEditResult>): Promise<PromptEditResult> {
  if (!(await isCliSession($))) return next(e)
  const key = e.key
  // A click in the composer moves the cursor with no key; any other edit makes the selection old.
  if (key || e.inputText !== '' || e.start !== e.end) oldSelection = await mouseSelection($)
  // A terminal that pastes on Ctrl+V itself pastes nothing when the clipboard holds only a
  // picture: the composer sees an empty paste. A mod cannot attach a picture, so the toast
  // points to Alt+V, which Claude Code reads as a key and answers with its own picture paste.
  if (!key && e.inputText === '' && e.start === e.end && (await clipboardHoldsPicture($))) {
    $.ui.toast(PICTURE_TOAST)
  }
  const wasHighlighted = highlighted === e.text
  highlighted = null
  if (!key) return next(e)

  const isDeleteKey = key.key === 'backspace' || key.key === 'delete'
  if (wasHighlighted && isDeleteKey && !key.ctrl && !key.meta) return { text: '', cursor: 0 }

  const isCtrlOnly = key.ctrl === true && !key.meta && !key.shift
  if (!isCtrlOnly) return next(e)

  if (e.text === '') return next(e)
  const letter = key.key.toLowerCase()
  if (letter === 'a') {
    highlighted = e.text
    return highlightMessage(e)
  }
  if (letter === 'u') return cutMessage($, e)
  return next(e)
}

export const register: Register = on => {
  registerCutButton(on)
  on('prompt.edit', handleEdit).catch(($, e, next) => reportFailure($, e, next, 'the composer keys'))
}
