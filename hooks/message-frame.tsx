import type { EngineInterface, Register } from 'claude-code'
import { isCliSession } from './cli-only'
import { reportFailure } from './report-failure'

// The message frame part of better-claude-terminal.
// Draws each message the person typed in a rounded frame, with an empty row above and
// below, so it stands apart from Claude's replies. The mod draws the message itself
// instead of Claude Code's row: that row has a grey background and an empty first line,
// which would sit inside the frame. Notifications and messages from other sessions or
// agents keep their normal row.
//
// The session colour picked with /color colours the frame and a thin bar that runs left of
// each of Claude's replies. With no colour picked, the frame and the bar are grey.
//
// Under the dim line that counts a group of tool calls ("Searched for 1 pattern, called 1
// tool") the mod draws a small tree: a "Skills" branch with a pill for each skill Claude
// loaded, an "Agents" branch with a pill for each agent it started, then the answers picked
// in its multiple choice questions. Focus view keeps that line, so the tree stays on screen
// there too. While calls run, their pills show on the live tool line, and leave it once a
// tool line shows the call. A Skill or Agent call that Claude Code draws as a row of its own
// gets its pill under that row.

// Origins of the person's own messages: typed at the composer, or sent from a phone or
// the web through Remote Control.
const OWN_MESSAGE_ORIGINS = new Set(['composer', 'bridge'])

const ASK_TOOL = 'AskUserQuestion'

const COLOR_WITHOUT_SESSION_COLOR = 'inactive'

// Claude Code's "quote" border style: a left quarter block (▎) down the left side, and
// spaces on the other sides. Its top row of spaces stands in for the empty row Claude Code
// leaves above a reply; the bar runs between the top and bottom rows, beside the text only.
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

// Reads the transcript from its end, a chunk at a time, for the last /color pick.
// Answers the colour to draw, or undefined when none is picked or it was reset.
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

// The session colour now; read again at each session start and after each /color.
let sessionColor: string | undefined

// Also runs at each session start, called by register.tsx.
export async function refreshColor($: EngineInterface) {
  sessionColor = await readSessionColor($).catch(() => undefined)
  $.ui.invalidate('ui.render')
}

// The colour of the message frame and the reply bar.
function frameColor() {
  return sessionColor ?? COLOR_WITHOUT_SESSION_COLOR
}

type Ui = ReturnType<EngineInterface['ui']['resolve']>

// The mark that heads a branch of the tree, and spaces of the same width to keep the rows
// beneath it in line.
const BRANCH_MARK = '⎿  '
const BRANCH_INDENT = '   '

type AskedQuestion = { question: string }
type AskResult = { questions?: AskedQuestion[]; answers?: Record<string, string>; response?: string }
type Answer = { question: string; answer: string }

// The answers of one question round: each answered question and what the person picked,
// then the free text they typed, if any.
export function answersOf(result: AskResult | undefined): Answer[] {
  const answers: Answer[] = []
  for (const { question } of result?.questions ?? []) {
    const answer = result?.answers?.[question]
    if (answer) answers.push({ question, answer })
  }
  const response = result?.response?.trim()
  if (response) answers.push({ question: 'Your own words', answer: response })
  return answers
}

const AGENT_TOOLS = new Set(['Agent', 'Task'])

type Pill = { kind: 'skill' | 'agent'; label: string }
type PillKind = { kind: Pill['kind']; label: string; color: string }
type PillBranch = PillKind & { pills: Pill[] }

// Skills in orange, agents in blue, the same shades /color offers; each kind under its own
// branch of the tree, its label first, its pills on the rows under it.
const PILL_KINDS: PillKind[] = [
  { kind: 'skill', label: 'Skills', color: ORANGE },
  { kind: 'agent', label: 'Agents', color: BLUE },
]

const textOrUndefined = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

type Call = { tool: string; input: unknown; tool_use_id?: string }

// What a call names in a pill: a Skill call its skill ("code-review"); an Agent call the
// agent it starts, its type and its description ("Explore · Survey the code").
function pillOf(call: Call): Pill | undefined {
  const input = (call.input ?? {}) as { skill?: unknown; description?: unknown; subagent_type?: unknown }
  if (call.tool === 'Skill') {
    const skill = textOrUndefined(input.skill)
    return skill ? { kind: 'skill', label: skill } : undefined
  }
  if (!AGENT_TOOLS.has(call.tool)) return undefined
  const description = textOrUndefined(input.description) ?? 'Agent'
  const type = textOrUndefined(input.subagent_type)
  return { kind: 'agent', label: type ? `${type} · ${description}` : description }
}

// A pill's identity: an agent by its label; a skill by its name without a plugin prefix, as
// the two places that name a skill may spell it with or without one.
function pillKey({ kind, label }: Pill) {
  const name = kind === 'skill' ? label.split(':').pop() : label
  return `${kind}:${name}`
}

// The pills of a group of tool calls: the skills it loaded and the agents it started,
// each once, in order.
export function pillsOf(calls: readonly Call[]): Pill[] {
  const pills = new Map<string, Pill>()
  for (const pill of calls.map(pillOf)) if (pill) pills.set(pillKey(pill), pill)
  return [...pills.values()]
}

// Skills and agents heard as their calls started, and not yet shown by a tool line. Claude
// Code adds a call made from inside a script to a tool line only when the script ends, so
// the live line shows these until a tool line, live or older, shows the call itself.
// A pill heard with its call's id leaves by that id; a skill heard without one (expanded for
// the model, from a script) leaves by its name.
type LivePill = { pill: Pill; id?: string }
let livePills: LivePill[] = []

// The ids of the calls a tool line has shown. A call shown here once does not drop a pill
// again when its line is drawn again, so a skill called a second time stays live.
const shownCalls = new Set<string>()

// The skills whose Skill call the mod heard, until the engine expands each for the model:
// that expansion belongs to the call already noted, so it adds no pill of its own.
const calledSkills = new Set<string>()

function noteLivePill($: EngineInterface, pill: Pill | undefined, id?: string) {
  // Claude Code can draw a call's own row before the call starts: that row has shown it.
  if (!pill || (id && shownCalls.has(id))) return
  const key = pillKey(pill)
  if (livePills.some(live => live.id === id && pillKey(live.pill) === key)) return
  livePills = [...livePills, { pill, id }]
  $.ui.invalidate('ui.render')
}

// Drops the live pills of the calls a tool line shows for the first time. Answers true when
// a pill was dropped, so the live line must be drawn again.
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

// Drops the live pills of the agents heard so far, once a launch group row shows them.
// Answers true when a pill was dropped.
function dropLiveAgentPills(): boolean {
  const before = livePills.length
  livePills = livePills.filter(live => live.pill.kind !== 'agent')
  return livePills.length !== before
}

// The end of the main turn empties the live line; called by register.tsx.
export function clearLivePills() {
  livePills = []
  calledSkills.clear()
}

// The live line is another component from the tool line that took its pills: draws it again
// once the tool line is drawn.
function redrawLiveLine($: EngineInterface) {
  void Promise.resolve().then(() => $.ui.invalidate('ui.render'))
}

// The pills one group shows: those its own calls hold and, for the live group only, the
// live pills, each once.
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

// One branch of the tree: its label, then a rounded pill around the name of each skill or
// agent of its kind.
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

// The branches for these pills: one for each kind that has a pill, Skills first.
function pillBranches(ui: Ui, pills: Pill[]) {
  return PILL_KINDS.map(kind => ({ ...kind, pills: pills.filter(pill => pill.kind === kind.kind) }))
    .filter(branch => branch.pills.length > 0)
    .map(branch => pillBranch(ui, branch))
}

// The answered questions, one row each: the question dim, the answer under it in the
// session colour.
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

// An answered question round drawn as a row of its own, in place of Claude Code's run-on
// list: a heading, then the answers as in the tree under a tool line. The empty row above it
// is the one Claude Code leaves above each row of its own.
function answeredRound(ui: Ui, answers: Answer[]) {
  const { Box, Text } = ui
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text>
        <Text color="success">{'● '}</Text>
        <Text bold>Answered Claude's questions</Text>
      </Text>
      {answerRows(ui, answers)}
    </Box>
  )
}

export const register: Register = on => {
  on('command.run', { command: 'color' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const result = await next(e)
    await refreshColor($)
    return result
  }).catch(($, e, next) => reportFailure($, e, next, 'reading the /color pick'))

  // Under the line that counts a group of tool calls: the skills Claude loaded and the
  // agents it started in the group, as pills, then the answers of each question round, each
  // question with its answer under it. An unfolded group (ctrl+o) shows each call's own row
  // instead.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const { calls, isActive, isExpanded } = e.props
    if (dropShownPills(calls) && !isActive) redrawLiveLine($)
    if (isExpanded) return next(e)
    const pills = pillsToShow(calls, isActive)
    const answers = calls.flatMap(call => (call.tool === ASK_TOOL ? answersOf(call.output as AskResult | undefined) : []))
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

  // A call drawn as a row of its own. An answered question round is drawn by the mod, each
  // question dim with its answer under it. A Skill or Agent call gets its pill under the row
  // (a call from a script gets a row once the script ends): the pill moves there from the
  // live line. The full view (ctrl+o) keeps the plain row.
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const { tool, input, tool_use_id, isExpanded } = e.props
    if (isAgentLaunchGroup(tool, input)) {
      if (dropLiveAgentPills()) redrawLiveLine($)
      return next(e)
    }
    if (dropShownPills([{ tool, input, tool_use_id }])) redrawLiveLine($)
    if (isExpanded) return next(e)
    const answers = tool === ASK_TOOL ? answersOf(e.props.output as AskResult | undefined) : []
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

  // Hears the main conversation's Skill and Agent calls as they start, for the live line.
  on('tool.call', { tool: ['Skill', 'Agent'] }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    if (!e.agentId) {
      const pill = pillOf({ tool: e.tool, input: e })
      noteLivePill($, pill, e.tool_use_id)
      if (pill?.kind === 'skill') calledSkills.add(pillKey(pill))
    }
    return next(e)
  }).catch(($, e, next) => reportFailure($, e, next, 'the live pills'))

  // A skill is heard here when Claude Code expands its text for the model, which a Skill call
  // made from inside a script does without a tool.call the mod hears. The expansion of a call
  // the mod heard adds nothing: its pill is noted already, and may have left the live line.
  on('skill.prompt', async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const pill: Pill = { kind: 'skill', label: e.skill }
    if (!calledSkills.delete(pillKey(pill))) noteLivePill($, pill)
    return next(e)
  }).catch(($, e, next) => reportFailure($, e, next, 'the live pills'))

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
  // whose left border is the bar: so the bar is exactly as tall as the text. Claude Code's
  // own row would bring its empty top row inside the Box, and the bar would cover it.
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
