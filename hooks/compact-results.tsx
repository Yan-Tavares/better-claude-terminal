import type { Register } from 'claude-code'
import { isCliSession } from './cli-only'
import { reportFailure } from './report-failure'

// The compact results part of better-claude-terminal.
// In the fullscreen view, a tool call shows its command row and one dim line under it,
// "⎿ ▸ 21 lines", in place of its result. A click on that line opens the full command (the
// row cuts a long one) and the full result under the row, and a second click closes them.
// A call that failed keeps its error on screen. Ctrl+O and --verbose show every result in
// full, as without the mod.
//
// The normal view keeps Claude Code's own result: it prints old rows into the terminal
// scrollback, where they cannot open or close.

// The results opened by a click. A reload starts with all of them closed.
const opened = new Set<string>()

const ANSI_CODE = /\x1b\[[0-9;?]*[A-Za-z]/g
const OPEN_LABEL = '⎿  ▾ hide'
const CLOSED_MARK = '⎿  ▸'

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
export function fullInput(input: unknown): { label: string; text: string } | undefined {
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
    if (isExpanded || isErrored || e.viewport?.isFullscreen !== true) return next(e)
    const text = resultText(output)
    const input = fullInput(inputs.get(tool_use_id))
    if (text === '' && !input) return next(e)
    const isOpen = opened.has(tool_use_id)
    const label = isOpen ? OPEN_LABEL : `${CLOSED_MARK} ${resultSize(text)}`
    const { Box, Button, Text } = $.ui.resolve(e)
    const toggle = () => {
      if (opened.has(tool_use_id)) opened.delete(tool_use_id)
      else opened.add(tool_use_id)
      $.ui.invalidate('ui.render')
    }
    const button = (
      <Button key={`result-${tool_use_id}`} plain dimColor onPress={toggle}>
        {label}
      </Button>
    )
    if (!isOpen) return <Box paddingLeft={2}>{button}</Box>
    return (
      <Box flexDirection="column" paddingLeft={2}>
        {button}
        {input && (
          <Box flexDirection="column" paddingLeft={3}>
            <Text dimColor>{`${input.label}:`}</Text>
            <Text>{input.text}</Text>
          </Box>
        )}
        {text === undefined ? await next(e) : text !== '' && (
          <Box flexDirection="column" paddingLeft={3} marginTop={input ? 1 : 0}>
            {input && <Text dimColor>Output:</Text>}
            <Text>{text}</Text>
          </Box>
        )}
      </Box>
    )
  }).catch(($, e, next) => reportFailure($, e, next, 'the compact results'))
}
