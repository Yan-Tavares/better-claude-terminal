import type { EngineInterface, On, PromptEditInput, PromptEditResult, Register, UiCopyArgs } from 'claude-code'
import { isCliSession } from './cli-only'
import { reportFailure } from './report-failure'
import { isWindows } from './windows'

// The composer keys part of better-claude-terminal: Windows-style keys for Claude Code's
// terminal composer, which has no selection of its own.
// Ctrl+A selects the whole message: it highlights it until the next key, and copies nothing.
// Backspace or Delete right after Ctrl+A deletes the highlighted message.
// Ctrl+U cuts the whole message: copies it, then empties the composer.
// A paste that arrives empty while the clipboard holds a picture puts the picture in as an
// @ file mention (Windows only). Ctrl+V itself stays with Claude Code's own paste.
// Ctrl+X cuts the whole message too, through a hidden button in the composer's footer:
// the composer never passes Ctrl+X to a mod, so /bct-setup-keys links Ctrl+X in keybindings.json to
// the engine action CUT_ACTION, and the button takes that action's key (see README.md).
// In an empty composer Ctrl+A and Ctrl+U pass on, so Claude Code's own use of them still works.

// An engine action with no handler while the composer has the keys; only the diff panel
// handles it, so Ctrl+X cycles the diff base there instead of cutting.
const CUT_ACTION = 'app:cycleDiffBase'

const CUT_TOAST = 'Message cut to the clipboard.'

const POWERSHELL_TIMEOUT_MS = 10_000

// Copies to the clipboard. When the copy fails, toasts the reason and answers false.
async function copyOrToast($: EngineInterface, args: UiCopyArgs): Promise<boolean> {
  const copied = await $.ui.copy(args)
  if (!copied.isCopied) $.ui.toast(`The message was not copied (${copied.reason}).`)
  return copied.isCopied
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
              if (box.text === '') return
              if (!(await copyOrToast($, { text: box.text, surface: press.surface }))) return
              await $.prompt.fill({ text: '', mode: 'replace' })
              $.ui.toast(CUT_TOAST)
            }}
          />
        </Box>
      </Box>
    )
  }).catch(($, e, next) => reportFailure($, e, next, 'the Ctrl+X cut button'))
}

// The picture on the clipboard, read through PowerShell (Windows only). It is saved as a PNG
// file and pasted as an @ mention of that file in brackets, [ @path ], so Claude Code attaches
// the picture to the message when it is sent. The script writes "PICTURE <path>" or nothing,
// in UTF-8.
const PICTURE_PREFIX = 'PICTURE '
const READ_CLIPBOARD_PICTURE = [
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.Windows.Forms, System.Drawing',
  '$img = [System.Windows.Forms.Clipboard]::GetImage()',
  'if ($img) {',
  "  $dir = Join-Path $env:TEMP 'claude-paste'",
  '  New-Item -ItemType Directory -Force -Path $dir | Out-Null',
  "  $path = Join-Path $dir ('paste-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.png')",
  '  $img.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)',
  `  [Console]::Out.Write('${PICTURE_PREFIX}' + $path)`,
  '}',
].join('\n')

// Answers the path of the picture saved from the clipboard, or null when the clipboard holds
// no picture, when this is not Windows, or when PowerShell fails.
async function readClipboardPicture($: EngineInterface): Promise<string | null> {
  try {
    if (!(await isWindows($))) return null
    const { stdout } = await $.process.run(['powershell', '-NoProfile', '-STA', '-Command', READ_CLIPBOARD_PICTURE], { timeoutMs: POWERSHELL_TIMEOUT_MS })
    return stdout.startsWith(PICTURE_PREFIX) ? stdout.slice(PICTURE_PREFIX.length).trim() : null
  } catch {
    return null
  }
}

// An @ mention of a file; a path with a space goes in quotes.
function mentionOf(path: string): string {
  const slashed = path.replaceAll('\\', '/')
  return slashed.includes(' ') ? `@"${slashed}"` : `@${slashed}`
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
  // A terminal that pastes on Ctrl+V itself pastes nothing when the clipboard holds only a
  // picture: the composer sees an empty paste, and the mod pastes the picture.
  if (!key && e.inputText === '' && e.start === e.end) {
    const picture = await readClipboardPicture($)
    if (picture) return next({ ...e, inputText: `[ ${mentionOf(picture)} ] ` })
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
