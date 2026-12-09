import type { EngineInterface, On, Register } from 'claude-code'
import { isCliSession } from './cli-only'
import { reportFailure } from './report-failure'

// Draws the person's own messages in a frame and Claude's replies with a bar, both in the /color
// session colour. Under the line that counts a group of tool calls, it draws a tree of skill and
// agent pills and the answers to multiple-choice questions.

// Origins that count as the person's own message: the composer, and Remote Control (phone or web).
const OWN_MESSAGE_ORIGINS = new Set(['composer', 'bridge'])

const ASK_TOOL = 'AskUserQuestion'
const ANSWERED_HEADING = "Answered Claude's questions"
const OWN_WORDS_QUESTION = 'Your own words'

const COLOR_WITHOUT_SESSION_COLOR = 'inactive'

// Claude Code's border style that draws a bar (▎) on the left and spaces on the other sides.
const BAR_BORDER = 'quote'

const BLUE = '#6a9bcc'
const ORANGE = '#d97757'

// The colours /color offers, as Claude Code's dark theme draws them.
const SESSION_COLORS: Record<string, string> = {
  red: '#dc2626',
  blue: BLUE,
  green: '#16a34a',
  yellow: '#ca8a04',
  purple: '#827dbd',
  orange: ORANGE,
  pink: '#c46686',
  cyan: '#0891b2',
}

// /color saves its pick in the session's transcript as a line
// {"type":"agent-color","agentColor":"cyan",...}; the last such line is the colour now.
const COLOR_LINE = /^\{"type":"agent-color","agentColor":"([a-z]+)"/gm
const CHUNK = 1024 * 1024
const OVERLAP = 256

// Reads the transcript from its end, one chunk at a time, for the last /color pick. Each chunk
// reads OVERLAP bytes past its end, so a line across a chunk border stays whole.
// Gives undefined when no colour is picked or the pick was reset.
async function readSessionColor($: EngineInterface): Promise<string | undefined> {
  const { transcriptPath } = await $.session.info()
  if (!transcriptPath || !(await $.fs.exists(transcriptPath))) return undefined
  const { size } = await $.fs.stat(transcriptPath)
  for (let end = size; end > 0; end -= CHUNK) {
    const offset = Math.max(0, end - CHUNK)
    const text = await $.fs.read(transcriptPath, { offset, length: Math.min(end + OVERLAP, size) - offset })
    const lastPick = [...text.matchAll(COLOR_LINE)].at(-1)?.[1]
    if (lastPick) return SESSION_COLORS[lastPick]
  }
  return undefined
}

// Read at each session start and after each /color.
let sessionColor: string | undefined

export async function refreshColor($: EngineInterface) {
  sessionColor = await readSessionColor($).catch(() => undefined)
  $.ui.invalidate('ui.render')
}

function frameColor() {
  return sessionColor ?? COLOR_WITHOUT_SESSION_COLOR
}

type Ui = ReturnType<EngineInterface['ui']['resolve']>

// The mark that heads a tree branch, and spaces as wide to line up the rows below it.
const BRANCH_MARK = '⎿  '
const BRANCH_INDENT = '   '

type AskedQuestion = { question: string }
type AskResult = { questions?: AskedQuestion[]; answers?: Record<string, string>; response?: string }
type Answer = { question: string; answer: string }

// Each answered question with its answer, then the person's own text, if any.
export function answersOf(result: AskResult | undefined): Answer[] {
  const answers: Answer[] = []
  for (const { question } of result?.questions ?? []) {
    const answer = result?.answers?.[question]
    if (answer) answers.push({ question, answer })
  }
  const response = result?.response?.trim()
  if (response) answers.push({ question: OWN_WORDS_QUESTION, answer: response })
  return answers
}

// The answers of an AskUserQuestion call; none for any other tool.
function askAnswers(tool: string, output: unknown): Answer[] {
  return tool === ASK_TOOL ? answersOf(output as AskResult | undefined) : []
}

const AGENT_TOOLS = new Set(['Agent', 'Task'])
const DEFAULT_AGENT_LABEL = 'Agent'

type Pill = { kind: 'skill' | 'agent'; label: string }
type PillKind = { kind: Pill['kind']; label: string; color: string }
type PillBranch = PillKind & { pills: Pill[] }

// Each kind of pill has its own branch and colour, the same shades /color offers.
const PILL_KINDS: PillKind[] = [
  { kind: 'skill', label: 'Skills', color: ORANGE },
  { kind: 'agent', label: 'Agents', color: BLUE },
]

const textOrUndefined = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

type Call = { tool: string; input: unknown; tool_use_id?: string }

// What a call names in a pill: a Skill call its skill ("code-review"); an Agent call its type
// and description ("Explore · Survey the code").
function pillOf(call: Call): Pill | undefined {
  const input = (call.input ?? {}) as { skill?: unknown; description?: unknown; subagent_type?: unknown }
  if (call.tool === 'Skill') {
    const skill = textOrUndefined(input.skill)
    return skill ? { kind: 'skill', label: skill } : undefined
  }
  if (!AGENT_TOOLS.has(call.tool)) return undefined
  const description = textOrUndefined(input.description) ?? DEFAULT_AGENT_LABEL
  const type = textOrUndefined(input.subagent_type)
  return { kind: 'agent', label: type ? `${type} · ${description}` : description }
}

// A pill's identity: an agent by its label; a skill by its name without a plugin prefix, as
// the two places that name a skill may spell it with or without one.
function pillKey({ kind, label }: Pill) {
  const name = kind === 'skill' ? label.split(':').pop() : label
  return `${kind}:${name}`
}

// The skills a group of tool calls loaded and the agents it started, each once, in order.
export function pillsOf(calls: readonly Call[]): Pill[] {
  const pills = new Map<string, Pill>()
  for (const pill of calls.map(pillOf)) if (pill) pills.set(pillKey(pill), pill)
  return [...pills.values()]
}

// Pills heard as their calls started, not yet shown by a tool line. Claude Code adds a call
// made from inside a script to a tool line only when the script ends, so the live line shows
// these until a tool line shows the call.
// A pill heard with its call's id leaves by that id; a skill heard without one (expanded for
// the model, from a script) leaves by its name.
type LivePill = { pill: Pill; id?: string }
let livePills: LivePill[] = []

// The ids of the calls a tool line has shown. A call shown here once does not drop a pill
// again when its line is drawn again, so a skill called a second time stays live.
const shownCalls = new Set<string>()

// The skills whose Skill call the mod heard, until the engine expands each for the model.
// That expansion belongs to the call already noted, so it adds no pill of its own.
const calledSkills = new Set<string>()

function noteLivePill($: EngineInterface, pill: Pill | undefined, id?: string) {
  // Claude Code can draw a call's own row before the call starts: that row has shown it.
  if (!pill || (id && shownCalls.has(id))) return
  const key = pillKey(pill)
  if (livePills.some(live => live.id === id && pillKey(live.pill) === key)) return
  livePills = [...livePills, { pill, id }]
  $.ui.invalidate('ui.render')
}

// Drops the live pills of the calls a tool line shows for the first time. Gives true when a
// pill was dropped, so the live line must be drawn again.
function dropShownPills(calls: readonly Call[]): boolean {
  const before = livePills.length
  for (const call of calls) {
    const id = call.tool_use_id
    if (!id || shownCalls.has(id)) continue
    shownCalls.add(id)
    const pill = pillOf(call)
    if (!pill) continue
    const key = pillKey(pill)
    livePills = livePills.filter(live => (live.id ? live.id !== id : pillKey(live.pill) !== key))
  }
  return livePills.length !== before
}

// Claude Code draws a reply that starts several agents at once as one row of its own
// ("2 background agents launched", each agent on a line under it). Its ToolUse carries no
// input, and the engine draws that row without what a hook adds to it, so the mod adds no
// pill there: the row names each agent itself.
function isAgentLaunchGroup(tool: string, input: unknown): boolean {
  return AGENT_TOOLS.has(tool) && Object.keys((input ?? {}) as object).length === 0
}

// Drops the live pills of the agents heard so far. Gives true when a pill was dropped.
function dropLiveAgentPills(): boolean {
  const before = livePills.length
  livePills = livePills.filter(live => live.pill.kind !== 'agent')
  return livePills.length !== before
}

// Empties the live line. Runs at the end of the main turn.
export function clearLivePills() {
  livePills = []
  calledSkills.clear()
}

// The live line is another component from the tool line that took its pills: draws it again
// once the tool line is drawn.
function redrawLiveLine($: EngineInterface) {
  void Promise.resolve().then(() => $.ui.invalidate('ui.render'))
}

// The pills of a group: those its own calls hold and, for the live group only, the live
// pills, each once.
function pillsToShow(calls: readonly Call[], isActive: boolean): Pill[] {
  const ownPills = pillsOf(calls)
  if (!isActive) return ownPills
  const pills = new Map<string, Pill>()
  for (const pill of [...ownPills, ...livePills.map(live => live.pill)]) {
    const key = pillKey(pill)
    if (!pills.has(key)) pills.set(key, pill)
  }
  return [...pills.values()]
}

function pillBranch({ Box, Text }: Ui, { kind, label, color, pills }: PillBranch) {
  return (
    <Box key={kind} flexDirection="column" paddingLeft={2}>
      <Text>
        <Text dimColor>{BRANCH_MARK}</Text>
        <Text color={color}>{label}</Text>
      </Text>
      <Box paddingLeft={3} flexWrap="wrap">
        {pills.map(pill => (
          <Box key={pill.label} borderStyle="round" borderColor={color} paddingX={1} marginRight={1}>
            <Text color={color}>{pill.label}</Text>
          </Box>
        ))}
      </Box>
    </Box>
  )
}

function pillBranches(ui: Ui, pills: Pill[]) {
  return PILL_KINDS.map(kind => ({ ...kind, pills: pills.filter(pill => pill.kind === kind.kind) }))
    .filter(branch => branch.pills.length > 0)
    .map(branch => pillBranch(ui, branch))
}

function answerRows({ Box, Text }: Ui, answers: Answer[]) {
  return answers.map((line, index) => (
    <Box key={`answer-${index}`} paddingLeft={2}>
      <Text dimColor>{index === 0 ? BRANCH_MARK : BRANCH_INDENT}</Text>
      <Box flexDirection="column" flexShrink={1}>
        <Text dimColor>{line.question}</Text>
        <Text color={sessionColor}>{`→ ${line.answer}`}</Text>
      </Box>
    </Box>
  ))
}

// An answered question round drawn as a row of its own. The margin is the empty row that
// Claude Code leaves above each row of its own.
function answeredRound(ui: Ui, answers: Answer[]) {
  const { Box, Text } = ui
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text>
        <Text color="success">{'● '}</Text>
        <Text bold>{ANSWERED_HEADING}</Text>
      </Text>
      {answerRows(ui, answers)}
    </Box>
  )
}

function registerColorCommand(on: On) {
  on('command.run', { command: 'color' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const result = await next(e)
    await refreshColor($)
    return result
  }).catch(($, e, next) => reportFailure($, e, next, 'reading the /color pick'))
}

function registerToolGroup(on: On) {
  // An unfolded group (ctrl+o) shows each call's own row, so it gets no tree.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const { calls, isActive, isExpanded } = e.props
    if (dropShownPills(calls) && !isActive) redrawLiveLine($)
    if (isExpanded) return next(e)
    const pills = pillsToShow(calls, isActive)
    const answers = calls.flatMap(call => askAnswers(call.tool, call.output))
    if (pills.length === 0 && answers.length === 0) return next(e)
    const ui = $.ui.resolve(e)
    const { Box } = ui
    return (
      <Box flexDirection="column">
        {await next(e)}
        {pillBranches(ui, pills)}
        {answerRows(ui, answers)}
      </Box>
    )
  }).catch(($, e, next) => reportFailure($, e, next, 'the pills under the tool line'))
}

function registerToolRow(on: On) {
  // A call drawn as a row of its own: the mod draws an answered question round itself, and a
  // Skill or Agent call gets its pill under the row, moved there from the live line. A call
  // made from a script gets its row once the script ends.
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const { tool, input, tool_use_id, isExpanded } = e.props
    if (isAgentLaunchGroup(tool, input)) {
      if (dropLiveAgentPills()) redrawLiveLine($)
      return next(e)
    }
    if (dropShownPills([{ tool, input, tool_use_id }])) redrawLiveLine($)
    if (isExpanded) return next(e)
    const answers = askAnswers(tool, e.props.output)
    if (answers.length > 0) return answeredRound($.ui.resolve(e), answers)
    const pill = pillOf({ tool, input })
    if (!pill) return next(e)
    const ui = $.ui.resolve(e)
    const { Box } = ui
    return (
      <Box flexDirection="column">
        {await next(e)}
        {pillBranches(ui, [pill])}
      </Box>
    )
  }).catch(($, e, next) => reportFailure($, e, next, 'the pill under a tool row'))
}

function registerLivePills(on: On) {
  // Hears the main conversation's Skill and Agent calls as they start.
  on('tool.call', { tool: ['Skill', 'Agent'] }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    if (e.agentId) return next(e)
    const pill = pillOf({ tool: e.tool, input: e })
    noteLivePill($, pill, e.tool_use_id)
    if (pill?.kind === 'skill') calledSkills.add(pillKey(pill))
    return next(e)
  }).catch(($, e, next) => reportFailure($, e, next, 'the live pills'))

  // Claude Code expands a skill's text for the model here. A Skill call made from inside a
  // script does so without a tool.call the mod hears. The expansion of a call the mod heard
  // adds nothing: its pill is noted already, and may have left the live line.
  on('skill.prompt', async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const pill: Pill = { kind: 'skill', label: e.skill }
    if (!calledSkills.delete(pillKey(pill))) noteLivePill($, pill)
    return next(e)
  }).catch(($, e, next) => reportFailure($, e, next, 'the live pills'))
}

function registerFrames(on: On) {
  // The mod draws the message itself: Claude Code's own row has a grey background and an
  // empty first line, which would sit inside the frame. Other origins keep their row.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    if (!OWN_MESSAGE_ORIGINS.has(e.props.origin.kind)) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box borderStyle="round" borderColor={frameColor()} paddingX={1} marginY={1}>
        <Text dimColor>{'❯ '}</Text>
        <Box flexShrink={1}>
          <Text>{e.props.text}</Text>
        </Box>
      </Box>
    )
  }).catch(($, e, next) => reportFailure($, e, next, 'the message frame'))

  // The mod draws the reply's text itself, with Claude Code's markdown renderer, in a Box
  // whose left border is the bar, so the bar is as tall as the text. Claude Code's own row
  // would bring its empty top row inside the Box, and the bar would cover it.
  // The negative bottom margin takes back the border's bottom row of spaces.
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const { Box, Markdown } = $.ui.resolve(e)
    return (
      <Box borderStyle={BAR_BORDER} borderColor={frameColor()} paddingLeft={1} marginBottom={-1}>
        <Markdown text={e.props.text} />
      </Box>
    )
  }).catch(($, e, next) => reportFailure($, e, next, 'the reply bar'))
}

export const register: Register = on => {
  registerColorCommand(on)
  registerToolGroup(on)
  registerToolRow(on)
  registerLivePills(on)
  registerFrames(on)
}
