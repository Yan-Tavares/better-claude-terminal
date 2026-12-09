import type { EngineInterface, Register } from 'claude-code'
import { isCliSession } from './cli-only'
import { reportFailure } from './report-failure'

// In the fullscreen view, replaces a tool result with one dim line, "⎿  ▸ 21 lines". A click on
// the line opens the full command and result, and a second click closes them. A failed call
// keeps its error. Ctrl+O and --verbose show every result in full.

// The results opened by a click. A reload starts with all of them closed.
const opened = new Set<string>()

const ANSI_CODE = /\x1b\[[0-9;?]*[A-Za-z]/g
const OPEN_LABEL = '⎿  ▾ hide'
const CLOSED_MARK = '⎿  ▸'

type Ui = ReturnType<EngineInterface['ui']['resolve']>
type FullInput = { label: string; text: string }

const clean = (text: string) => text.replace(ANSI_CODE, '').replace(/\s+$/, '')

// The text of a result, when the mod can read one: a plain string, a shell's stdout and
// stderr, or the text blocks of an MCP tool. Undefined for any other result (an edit's
// diff, a file read): the tool's own drawing then shows it when opened.
export function resultText(output: unknown): string | undefined {
  if (typeof output === 'string') return clean(output)
  if (Array.isArray(output)) return textBlocks(output)
  if (!output || typeof output !== 'object') return undefined
  const { stdout, stderr, content } = output as { stdout?: unknown; stderr?: unknown; content?: unknown }
  if (typeof stdout === 'string' || typeof stderr === 'string') {
    return clean([stdout, stderr].filter(part => typeof part === 'string' && part.trim()).join('\n'))
  }
  if (Array.isArray(content)) return textBlocks(content)
  return undefined
}

function isTextBlock(block: unknown): block is { text: string } {
  const { type, text } = (block ?? {}) as { type?: unknown; text?: unknown }
  return type === 'text' && typeof text === 'string'
}

function textBlocks(blocks: unknown[]): string | undefined {
  const texts = blocks.filter(isTextBlock)
  return texts.length > 0 ? clean(texts.map(block => block.text).join('\n')) : undefined
}

// The full command or script a call ran, for the tools whose input has one (Bash,
// PowerShell, REPL). The row above shows it cut when it is long.
export function fullInput(input: unknown): FullInput | undefined {
  const { command, code } = (input ?? {}) as { command?: unknown; code?: unknown }
  if (typeof command === 'string' && command.trim()) return { label: 'Command', text: clean(command) }
  if (typeof code === 'string' && code.trim()) return { label: 'Code', text: clean(code) }
  return undefined
}

// What the dim line of a closed result says: its size, or "show result" when the mod cannot
// read the text.
function resultSize(text: string | undefined): string {
  if (text === undefined) return 'show result'
  if (text === '') return 'no output'
  const lineCount = text.split('\n').length
  return `${lineCount} ${lineCount === 1 ? 'line' : 'lines'}`
}

function lineLabel(isOpen: boolean, text: string | undefined): string {
  return isOpen ? OPEN_LABEL : `${CLOSED_MARK} ${resultSize(text)}`
}

function resultButton($: EngineInterface, { Button }: Ui, id: string, label: string) {
  const toggle = () => {
    if (opened.has(id)) opened.delete(id)
    else opened.add(id)
    $.ui.invalidate('ui.render')
  }
  return (
    <Button key={`result-${id}`} plain dimColor onPress={toggle}>
      {label}
    </Button>
  )
}

function commandBlock({ Box, Text }: Ui, input: FullInput | undefined) {
  if (!input) return null
  return (
    <Box flexDirection="column" paddingLeft={3}>
      <Text dimColor>{`${input.label}:`}</Text>
      <Text>{input.text}</Text>
    </Box>
  )
}

function outputBlock({ Box, Text }: Ui, text: string, hasInput: boolean) {
  if (text === '') return null
  return (
    <Box flexDirection="column" paddingLeft={3} marginTop={hasInput ? 1 : 0}>
      {hasInput && <Text dimColor>Output:</Text>}
      <Text>{text}</Text>
    </Box>
  )
}

export const register: Register = on => {
  // The command's input is on the ToolUse row only; the result row reads it from here.
  const inputs = new Map<string, unknown>()
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    inputs.set(e.props.tool_use_id, e.props.input)
    return next(e)
  }).catch(($, e, next) => reportFailure($, e, next, 'the compact results'))

  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const { tool_use_id, output, isErrored, isExpanded } = e.props
    // The normal view prints old rows into the terminal scrollback, where they cannot open or close.
    if (isExpanded || isErrored || e.viewport?.isFullscreen !== true) return next(e)
    const text = resultText(output)
    const input = fullInput(inputs.get(tool_use_id))
    if (text === '' && !input) return next(e)
    const ui = $.ui.resolve(e)
    const { Box } = ui
    const isOpen = opened.has(tool_use_id)
    const button = resultButton($, ui, tool_use_id, lineLabel(isOpen, text))
    if (!isOpen) return <Box paddingLeft={2}>{button}</Box>
    return (
      <Box flexDirection="column" paddingLeft={2}>
        {button}
        {commandBlock(ui, input)}
        {text === undefined ? await next(e) : outputBlock(ui, text, input !== undefined)}
      </Box>
    )
  }).catch(($, e, next) => reportFailure($, e, next, 'the compact results'))
}
