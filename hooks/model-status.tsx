import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, Register, Timer } from 'claude-code'

import { readNotificationsOn, toggleNotifications } from './windows-notify'
import { isCliSession } from './cli-only'
import { reportFailure } from './report-failure'
import { isWindows } from './windows'

// The parts of better-claude-terminal around the composer: the model row under it (model,
// effort, cache time, Auto-rewarm switch) with the tree of running agents, and the band above
// it with the plan limits and the context meter.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const GREEN = '#4ade80'
const AMBER = '#fbbf24'
const RED = '#f87171'
const MARKER_GREY = '#8b90a0'

const LOCALE = 'en-US'
const SESSION_LABEL = 'This session'
const FILLED_CELL = '█'
const EMPTY_CELL = '░'

// The model row and the limits band read this value while they draw: raising it redraws those
// two and not the messages the rest of the mod draws.
const statusTick = atom({ plugin: 'better-claude-terminal', key: 'statusTick' } as const, 0)

function redraw($: EngineInterface) {
  return update($, statusTick, tick => tick + 1)
}

type Ui = ReturnType<EngineInterface['ui']['resolve']>

// The part used, in percent, from which a meter turns amber and red.
type ColorSteps = { amberFrom: number; redFrom: number }
const CONTEXT_COLORS: ColorSteps = { amberFrom: 60, redFrom: 80 }
const LIMIT_COLORS: ColorSteps = { amberFrom: 75, redFrom: 90 }

function usageColor(percent: number, { amberFrom, redFrom }: ColorSteps): string {
  if (percent >= redFrom) return RED
  return percent >= amberFrom ? AMBER : GREEN
}

// --- Model and effort ---

let modelName: string | undefined

// Mods cannot ask for the effort. It comes from each request of the main conversation and from
// /effort, so a change with Shift+Up or Shift+Down shows with the next request.
let effortLevel: string | undefined

const EFFORT_LEVELS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])

function showEffort($: EngineInterface, level: unknown) {
  if (typeof level !== 'string' || !EFFORT_LEVELS.has(level) || level === effortLevel) return
  effortLevel = level
  return redraw($)
}

// "Opus 5.5 · high", or the parts that are known.
export function hintTail(model?: string, effort?: string): string {
  return [model, effort].filter(Boolean).join(' · ')
}

// "claude-opus-5-5" (with or without a "[1m]" tag) reads "Opus 5.5"; any other id as it is.
export function readableModel(id: string): string {
  const parts = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id)
  if (!parts) return id
  const [, family = '', major, minor] = parts
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}.${minor}`
}

async function refreshModel($: EngineInterface) {
  modelName = readableModel(await $.session.model())
  redraw($)
}

// --- The agent tree ---

const ACTIVE_STATUSES = new Set(['pending', 'running', 'waiting'])
const AGENT_REDRAW_MS = 2000

type TreeAgent = { id: string; parentId?: string; description: string; model?: string; effort?: unknown; status: string; tokenCount?: number }
type TreeLine = { branch: string; text: string; details: string; agentId?: string }

// "39.0k tokens", "850 tokens".
function tokenText(count: number): string {
  return count >= 1000 ? `${(count / 1000).toFixed(1)}k tokens` : `${count} tokens`
}

function agentDetails(agent: TreeAgent): string {
  const effort = typeof agent.effort === 'string' ? agent.effort : undefined
  const tokens = agent.tokenCount ? tokenText(agent.tokenCount) : undefined
  // The tree lists only working agents, so "running" is not shown; "pending" and "waiting" are.
  const status = agent.status === 'running' ? undefined : agent.status
  return [hintTail(agent.model && readableModel(agent.model), effort), status, tokens].filter(Boolean).join(' · ')
}

// The ids of the working agents and of every agent above them.
function shownAgentIds(agents: readonly TreeAgent[]): Set<string> {
  const byId = new Map(agents.map(agent => [agent.id, agent]))
  const shown = new Set<string>()
  for (const agent of agents) {
    if (!ACTIVE_STATUSES.has(agent.status)) continue
    let at: TreeAgent | undefined = agent
    while (at && !shown.has(at.id)) {
      shown.add(at.id)
      at = at.parentId ? byId.get(at.parentId) : undefined
    }
  }
  return shown
}

// The shown agents, by the agent each hangs under. The key undefined is the root: an agent
// whose parent is not shown hangs under it.
function childrenByParent(agents: readonly TreeAgent[]): Map<string | undefined, TreeAgent[]> {
  const shown = shownAgentIds(agents)
  const children = new Map<string | undefined, TreeAgent[]>()
  for (const agent of agents) {
    if (!shown.has(agent.id)) continue
    const parentId = agent.parentId && shown.has(agent.parentId) ? agent.parentId : undefined
    const siblings = children.get(parentId)
    if (siblings) siblings.push(agent)
    else children.set(parentId, [agent])
  }
  return children
}

const BRANCH_MIDDLE = { branch: '├─ ', indent: '│  ' }
const BRANCH_LAST = { branch: '└─ ', indent: '   ' }

function branchLines(children: ReadonlyMap<string | undefined, TreeAgent[]>, parentId: string | undefined, prefix: string): TreeLine[] {
  const siblings = children.get(parentId) ?? []
  return siblings.flatMap((agent, index) => {
    const glyph = index === siblings.length - 1 ? BRANCH_LAST : BRANCH_MIDDLE
    const line = { branch: prefix + glyph.branch, text: agent.description, details: agentDetails(agent), agentId: agent.id }
    return [line, ...branchLines(children, agent.id, prefix + glyph.indent)]
  })
}

// One line per working agent and per agent above it, in tree order.
function agentLines(agents: readonly TreeAgent[]): TreeLine[] {
  return branchLines(childrenByParent(agents), undefined, '')
}

// The root line, then the agent lines. No lines at all when no agent works.
export function agentTree(root: TreeLine, agents: readonly TreeAgent[]): TreeLine[] {
  const lines = agentLines(agents)
  return lines.length > 0 ? [root, ...lines] : []
}

// A tree of more than TREE_ROWS lines shows a window of WINDOW_ROWS lines and, under it, a row of
// buttons that page up and down. The buttons take clicks in the fullscreen view.
const TREE_ROWS = 10
const WINDOW_ROWS = TREE_ROWS - 1

let treeOffset = 0

type TreeView = { start: number; end: number; above: number; below: number }

// The window of a tree of lineCount lines that starts at offset, moved to stay inside the
// tree, and how many lines are hidden above and below it.
export function treeWindow(lineCount: number, offset: number): TreeView {
  if (lineCount <= TREE_ROWS) return { start: 0, end: lineCount, above: 0, below: 0 }
  const start = Math.min(Math.max(0, offset), lineCount - WINDOW_ROWS)
  const end = start + WINDOW_ROWS
  return { start, end, above: start, below: lineCount - end }
}

let redrawTimer: Timer | null = null

function watchAgents($: EngineInterface) {
  if (redrawTimer) return
  redrawTimer = $.clock.every(AGENT_REDRAW_MS, () => redraw($))
}

function stopWatching() {
  redrawTimer?.cancel()
  redrawTimer = null
}

async function readAgentLines($: EngineInterface): Promise<TreeLine[]> {
  const agents = await $.agent.list().catch(() => [])
  return agentLines(agents)
}

// Moves the window of the tree to start at offset. The next draw keeps it inside the tree.
function showTreeFrom($: EngineInterface, offset: number) {
  treeOffset = offset
  return redraw($)
}

// One row per agent line. A press on its name puts that agent's transcript in the main view.
function agentRows($: EngineInterface, { Box, Button, Text }: Ui, lines: readonly TreeLine[]) {
  return lines.map(line => (
    <Box key={line.agentId}>
      <Text>{line.branch}</Text>
      <Button key={`agent-${line.agentId}`} label={line.text} plain onPress={() => $.ui.view({ agentId: line.agentId })} />
      <Text dimColor>{line.details && ` · ${line.details}`}</Text>
    </Box>
  ))
}

// The row of page buttons under a tree longer than its window; nothing when the tree shows whole.
function treePager($: EngineInterface, { Box, Button, Text }: Ui, view: TreeView) {
  if (view.above === 0 && view.below === 0) return null
  return (
    <Box key="tree-pages">
      <Text>{'   '}</Text>
      {view.above > 0 && <Button key="tree-up" label={`▲ ${view.above} more`} plain dimColor onPress={() => showTreeFrom($, view.start - WINDOW_ROWS)} />}
      {view.above > 0 && view.below > 0 && <Text>{'   '}</Text>}
      {view.below > 0 && <Button key="tree-down" label={`▼ ${view.below} more`} plain dimColor onPress={() => showTreeFrom($, view.start + WINDOW_ROWS)} />}
    </Box>
  )
}

// --- The prompt cache ---

// Claude Code writes the prompt cache for five minutes or one hour, and each request that
// reads it starts that time again. The time counts from the main conversation's last
// request; the lifetime is the one its last cache write named.
const FIVE_MINUTES = 5 * MINUTE
const CACHE_REDRAW_MS = 30_000
const TRANSCRIPT_TAIL = 2 * 1024 * 1024
const COLD = 'COLD'
let lastRequestAt: number | undefined
let cacheLifetime: number | undefined
let cacheTimer: Timer | null = null

type CacheWrite = { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number }

// The lifetime a cache write named, or undefined when it wrote nothing.
export function lifetimeOf(write: CacheWrite | undefined): number | undefined {
  if ((write?.ephemeral_1h_input_tokens ?? 0) > 0) return HOUR
  if ((write?.ephemeral_5m_input_tokens ?? 0) > 0) return FIVE_MINUTES
  return undefined
}

// "54m left", "<1m left", "COLD".
export function cacheText(now: number, requestAt?: number, lifetime?: number): string | undefined {
  if (requestAt === undefined) return undefined
  const left = requestAt + (lifetime ?? FIVE_MINUTES) - now
  if (left <= 0) return COLD
  const minutes = Math.floor(left / MINUTE)
  return minutes < 1 ? '<1m left' : `${minutes}m left`
}

// --- Auto-rewarm ---

// With Auto-rewarm on, the mod sends a short prompt shortly before the cache goes cold, so the
// cache is read again and stays warm. It pings only while the cache is warm: a cache that went
// cold while the computer slept stays cold. One ping per request, because the ping's own
// request starts the cache time again. "once" pings one time, then turns to "off".
type RewarmMode = 'off' | 'once' | 'on'
const NEXT_REWARM_MODE: Record<RewarmMode, RewarmMode> = { off: 'once', once: 'on', on: 'off' }
// How long before a cache goes cold the ping is due, by the cache's lifetime.
const REWARM_LEAD_HOUR_CACHE = 5 * MINUTE
const REWARM_LEAD_SHORT_CACHE = MINUTE
const rewarmMode = atom({ plugin: 'better-claude-terminal', key: 'rewarmMode' } as const, 'off' as RewarmMode)
const REWARM_PROMPT = 'Cache keep-alive from better-claude-terminal. Reply with only: ok'
let isTurnRunning = false
let rewarmedFor: number | undefined

export function noteTurnEnd() {
  isTurnRunning = false
}

// Whether the cache is warm and close enough to its end for a ping.
export function isRewarmDue(now: number, requestAt?: number, lifetime = FIVE_MINUTES): boolean {
  if (requestAt === undefined) return false
  const left = requestAt + lifetime - now
  const lead = lifetime >= HOUR ? REWARM_LEAD_HOUR_CACHE : REWARM_LEAD_SHORT_CACHE
  return left > 0 && left <= lead
}

// Runs on the cache timer. Pings at most once for each last request.
async function rewarmIfDue($: EngineInterface) {
  if (isTurnRunning || lastRequestAt === undefined || rewarmedFor === lastRequestAt) return
  const mode = await read($, rewarmMode)
  if (mode === 'off') return
  if (!isRewarmDue(await $.clock.now(), lastRequestAt, cacheLifetime)) return
  rewarmedFor = lastRequestAt
  if (mode === 'once') update($, rewarmMode, () => 'off')
  void $.prompt.submit({ text: REWARM_PROMPT })
}

// A compaction replaces the conversation, so the next request writes a new cache. A request
// time of 0 reads as COLD, and Auto-rewarm skips it.
function markCacheCold() {
  lastRequestAt = 0
}

const COMPACT_SUBTYPE = 'compact_boundary'
const COMPACT_BOUNDARY_TEXT = `"subtype":"${COMPACT_SUBTYPE}"`

function isCompaction(row: any): boolean {
  return row.type === 'system' && row.subtype === COMPACT_SUBTYPE && !row.isSidechain
}

// The end of the transcript as lines, newest first. No lines when there is no transcript.
async function readTranscriptTail($: EngineInterface): Promise<string[]> {
  const { transcriptPath } = await $.session.info()
  if (!transcriptPath || !(await $.fs.exists(transcriptPath))) return []
  const { size } = await $.fs.stat(transcriptPath)
  const offset = Math.max(0, size - TRANSCRIPT_TAIL)
  const tail = await $.fs.read(transcriptPath, { offset, length: size - offset })
  return tail.split('\n').reverse()
}

// Whether a line may hold a request: an assistant row that carries usage. This text test comes
// before the parse, which most lines do not need.
function mayBeRequest(line: string): boolean {
  return line.includes('"usage"') && line.includes('"role":"assistant"')
}

function parseRow(line: string): any {
  try { return JSON.parse(line) } catch { return undefined }
}

// Takes the request time and the cache lifetime from an assistant row of the main
// conversation. True once the lifetime is known, which ends the search.
function recordRequest(row: any): boolean {
  if (row.isSidechain || !row.message?.usage) return false
  const at = Date.parse(row.timestamp)
  if (Number.isFinite(at)) lastRequestAt ??= at
  cacheLifetime ??= lifetimeOf(row.message.usage.cache_creation)
  return cacheLifetime !== undefined
}

// Whether a compaction of the main conversation comes after its last request, in transcript
// lines that are newest first.
function endsWithCompaction(lines: string[]): boolean {
  for (const line of lines) {
    const isBoundary = line.includes(COMPACT_BOUNDARY_TEXT)
    if (!isBoundary && !mayBeRequest(line)) continue
    const row = parseRow(line)
    if (!row || row.isSidechain) continue
    if (isBoundary && isCompaction(row)) return true
    if (row.message?.usage) return false
  }
  return false
}

// Reads the end of the transcript for the main conversation's last request and its last cache
// write: so the row is right after a restart or a reload, before the next request. A compaction
// after the last request means the cache is cold.
async function readLastRequest($: EngineInterface) {
  const lines = await readTranscriptTail($)
  if (endsWithCompaction(lines)) return markCacheCold()
  for (const line of lines) {
    if (!mayBeRequest(line)) continue
    const row = parseRow(line)
    if (row && recordRequest(row)) break
  }
}

// /compact answers before its compaction row reaches the transcript. So the transcript is read
// once a second, for up to 10 seconds, until the row is there. A compaction at the threshold
// needs no check: a request follows it at once and writes the cache again.
const COMPACT_CHECK_MS = 1000
const COMPACT_CHECKS = 10

async function markColdAfterCompact($: EngineInterface) {
  for (let check = 0; check < COMPACT_CHECKS; check++) {
    await $.clock.sleep(COMPACT_CHECK_MS)
    if (!endsWithCompaction(await readTranscriptTail($))) continue
    markCacheCold()
    return redraw($)
  }
}

// --- The meters ---

const METER_CELLS = 8

// Forecast percents of the limit: the marker turns amber from the first, and red above the second.
const FORECAST_PAST_LIMIT = 100
const FORECAST_FAR_PAST_LIMIT = 130

// "128k", "1M", "1.5M".
export function tokenAmount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  return count >= 1000 ? `${Math.round(count / 1000)}k` : String(count)
}

// A meter: filled cells for the part used, then empty ones. With a forecast, the cell where
// the use is forecast to reach by the reset is a marker; past the end, the last cell. A
// forecast inside the filled part marks the last filled cell: the use ends about where it is.
export function meterCells(percent: number, forecast?: number): { filled: string; before: string; marker: string; after: string } {
  const filled = Math.min(METER_CELLS, Math.round((percent / 100) * METER_CELLS))
  const at = forecast === undefined ? -1 : Math.min(METER_CELLS - 1, Math.floor((forecast / 100) * METER_CELLS))
  const full = (count: number) => FILLED_CELL.repeat(count)
  const empty = (count: number) => EMPTY_CELL.repeat(count)
  if (at < 0) return { filled: full(filled), before: empty(METER_CELLS - filled), marker: '', after: '' }
  if (at < filled) return { filled: full(filled - 1), before: '', marker: FILLED_CELL, after: empty(METER_CELLS - filled) }
  return { filled: full(filled), before: empty(at - filled), marker: FILLED_CELL, after: empty(METER_CELLS - at - 1) }
}

function markerColor(forecast?: number): string {
  if (forecast === undefined || !(forecast >= FORECAST_PAST_LIMIT)) return MARKER_GREY
  return forecast > FORECAST_FAR_PAST_LIMIT ? RED : AMBER
}

// "5H ██░█░░░░ 21% SA 21:20", "Context 1M ██░░░░░░ 25%": the label, a dim note before the meter
// or after the part used, the meter with its forecast marker, and the part used.
type MeterNotes = { before?: string; after?: string; forecast?: number }
function meterItem({ Text }: Ui, label: string, percent: number, color: string, { before, after, forecast }: MeterNotes = {}) {
  const meter = meterCells(percent, forecast)
  return [
    <Text key="label" bold>{label}</Text>,
    <Text key="note" dimColor>{before ? ` ${before} ` : ' '}</Text>,
    <Text key="filled" color={color}>{meter.filled}</Text>,
    <Text key="before" dimColor>{meter.before}</Text>,
    <Text key="marker" color={markerColor(forecast)}>{meter.marker}</Text>,
    <Text key="after" dimColor>{meter.after}</Text>,
    <Text key="percent" color={color}>{` ${Math.round(percent)}%`}</Text>,
    after && <Text key="after-note" dimColor>{` ${after}`}</Text>,
  ]
}

// --- The plan's limits, as Claude Code's last response reported them ---

const LIMIT_KINDS = [
  { kind: 'five_hour', label: '5H', windowMs: 5 * HOUR },
  { kind: 'seven_day', label: 'W', windowMs: 7 * DAY },
]
type LimitKind = (typeof LIMIT_KINDS)[number]

// The pace a limit is forecast at: early in a window a few messages say little, so the
// window's own pace is blended with a usual pace of half the limit per window. The window's
// own pace counts for half once a quarter of the window has passed, and more after.
const USUAL_PERCENT = 50
const TRUST = 0.25

type LimitReading = { kind: string; percentUsed: number; resetsAt?: string }

// A limit whose window is running. Times are in ms; projected is the part used, in percent,
// that the limit reaches by its reset.
type PacedLimit = { label: string; percentUsed: number; resetsAt: number; runsOutAt: number; projected: number }
type Outlook = { text: string; tone: 'ok' | 'tight' | 'out' }

const TONE_COLORS: Record<Outlook['tone'], string> = { out: RED, tight: AMBER, ok: GREEN }

function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}

function weekday(at: number): string {
  return new Date(at).toLocaleDateString(LOCALE, { weekday: 'long' })
}

// When a limit runs out: "at 20:05" within a day, "on Thursday 15:00" further off.
function runOutName(at: number, now: number): string {
  return at - now < DAY ? `at ${clockTime(at)}` : `on ${weekday(at)} ${clockTime(at)}`
}

// A reset: "resets at 21:20" within a day, "resets on Saturday 21:20" further off.
function resetName(at: number, now: number): string {
  return at - now < DAY ? `resets at ${clockTime(at)}` : `resets on ${weekday(at)} ${clockTime(at)}`
}

// A limit's window at this pace. Undefined when its window is not running.
function pacedLimit({ label, windowMs }: LimitKind, { percentUsed, resetsAt: resetsAtText }: LimitReading, now: number): PacedLimit | undefined {
  const resetsAt = resetsAtText ? Date.parse(resetsAtText) : NaN
  if (!(resetsAt > now)) return undefined
  const elapsed = Math.max(1, windowMs - (resetsAt - now))
  const weight = elapsed / (elapsed + windowMs * TRUST)
  const rate = weight * (percentUsed / elapsed) + (1 - weight) * (USUAL_PERCENT / windowMs)
  const runsOutAt = percentUsed >= 100 ? now : now + (100 - percentUsed) / rate
  return { label, percentUsed, resetsAt, runsOutAt, projected: percentUsed + rate * (resetsAt - now) }
}

type ReportedLimit = { known: LimitKind; reading: LimitReading; paced: PacedLimit | undefined }

// For each kind in LIMIT_KINDS, the first reading of that kind that Claude Code reported, with
// its pace.
function reportedLimits(readings: readonly LimitReading[], now: number): ReportedLimit[] {
  return LIMIT_KINDS.flatMap(known => {
    const reading = readings.find(reported => reported.kind === known.kind)
    return reading ? [{ known, reading, paced: pacedLimit(known, reading, now) }] : []
  })
}

// The limits that run out before their reset, soonest first: "5H runs out at 20:05,
// resets at 21:20"; with several, "5H runs out at 20:05 (resets at 21:20) and W on
// Thursday 15:00 (resets on Saturday 21:20)".
function runOutText(short: readonly PacedLimit[], now: number): string {
  const [only] = short
  if (only && short.length === 1) return `${only.label} runs out ${runOutName(only.runsOutAt, now)}, ${resetName(only.resetsAt, now)}`
  return short
    .map((limit, i) => `${limit.label}${i === 0 ? ' runs out' : ''} ${runOutName(limit.runsOutAt, now)} (${resetName(limit.resetsAt, now)})`)
    .join(' and ')
}

// One line on the limits: a limit reached; when each limit that runs out before its reset
// does so at this pace; or on track with every running limit. Undefined when no limit has
// a running window.
function outlookOf(limits: readonly ReportedLimit[], now: number): Outlook | undefined {
  const running = limits.flatMap(({ paced }) => paced ?? [])
  if (running.length === 0) return undefined
  const reached = running.find(limit => limit.percentUsed >= 100)
  if (reached) return { text: `Limit reached. Usage resumes at ${clockTime(reached.resetsAt)}.`, tone: 'out' }
  const short = running.filter(limit => limit.runsOutAt < limit.resetsAt).sort((a, b) => a.runsOutAt - b.runsOutAt)
  if (short.length > 0) return { text: `At this pace ${runOutText(short, now)}.`, tone: 'tight' }
  const labels = running.map(limit => limit.label)
  return { text: labels.length === 1 ? `On track with the ${labels[0]} limit.` : `On track with ${labels.join(' and ')} limits.`, tone: 'ok' }
}

// The outlook for the readings Claude Code reported, in the order of LIMIT_KINDS.
export function limitOutlook(readings: readonly LimitReading[], now: number): Outlook | undefined {
  return outlookOf(reportedLimits(readings, now), now)
}

// When a limit resets, as the weekday's first two letters and the clock time: "SA 21:20".
// "" when the reset is unknown or passed.
export function resetLabel(resetsAt: string | undefined, now: number): string {
  const at = resetsAt ? Date.parse(resetsAt) : NaN
  if (!(at > now)) return ''
  const day = new Date(at).toLocaleDateString(LOCALE, { weekday: 'short' }).slice(0, 2).toUpperCase()
  return `${day} ${clockTime(at)}`
}

// --- The hooks ---

// Runs at each session start: reads the model and the last request, and starts the timer that
// redraws the cache countdown.
export async function startModelStatus($: EngineInterface) {
  await refreshModel($)
  await readLastRequest($).catch(() => undefined)
  cacheTimer?.cancel()
  cacheTimer = $.clock.every(CACHE_REDRAW_MS, () => {
    redraw($)
    void rewarmIfDue($)
  })
}

// What changes the model row and the band: a /model, the start of a turn, a /compact, a new
// agent, an /effort and each request.
function registerStatusEvents(on: On) {
  on('command.run', { command: 'model' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const result = await next(e)
    await refreshModel($)
    return result
  }).catch(($, e, next) => reportFailure($, e, next, 'the model row'))

  on('turn.start', async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    if (!e.agentId) isTurnRunning = true
    await refreshModel($)
    return next(e)
  }).catch(($, e, next) => reportFailure($, e, next, 'the model row'))

  // A /compact makes the cache cold. The organization guard skips a session.append hook, so the
  // hook watches the transcript for the compaction row.
  on('command.run', { command: 'compact' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const result = await next(e)
    void markColdAfterCompact($).catch(() => undefined)
    return result
  }).catch(($, e, next) => reportFailure($, e, next, 'the cache time'))

  on('agent.spawn', async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const result = await next(e)
    watchAgents($)
    await redraw($)
    return result
  }).catch(($, e, next) => reportFailure($, e, next, 'the agent tree'))

  on('command.run', { command: 'effort' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const result = await next(e)
    await showEffort($, e.args.trim().toLowerCase())
    return result
  }).catch(($, e, next) => reportFailure($, e, next, 'the effort level'))

  // Reads the effort and the cache time from the main conversation's requests only: a
  // subagent's or a side request would flip the label and restart the cache time.
  on('turn.step', async function* ($, e, next) {
    if (!(await isCliSession($))) return yield* next(e)
    const isMain = !e.agentId
    if (isMain) showEffort($, e.effort)
    const step = yield* next(e)
    if (isMain && step.usage) {
      lastRequestAt = await $.clock.now()
      cacheLifetime = lifetimeOf(step.usage) ?? cacheLifetime
      redraw($)
    }
    return step
  })
}

// The band above the composer: a line that says whether the plan's limits last until they
// reset, then the 5-hour and weekly limits and the context meter on one row.
function registerLimitsBand(on: On) {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    await read($, statusTick)
    if (e.props.hasSurvey) return next(e)
    const now = await $.clock.now()
    const { context, rateLimits } = await $.session.usage()
    const limits = reportedLimits(rateLimits, now)
    if (context.tokens === undefined && limits.length === 0) return next(e)
    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    const outlook = outlookOf(limits, now)
    const contextPercent = context.percent ?? 0
    const items = [
      ...limits.map(({ known, reading, paced }) => (
        <Text key={known.kind}>
          {meterItem(ui, known.label, reading.percentUsed, usageColor(reading.percentUsed, LIMIT_COLORS), { after: resetLabel(reading.resetsAt, now), forecast: paced?.projected })}
        </Text>
      )),
      context.tokens !== undefined && (
        <Text key="context">{meterItem(ui, 'Context', contextPercent, usageColor(contextPercent, CONTEXT_COLORS), { before: tokenAmount(context.window) })}</Text>
      ),
    ].filter(Boolean)
    return (
      <Box flexDirection="column" width={e.props.bodyColumns} marginTop={1}>
        {outlook && <Text color={TONE_COLORS[outlook.tone]}>{outlook.text}</Text>}
        <Box justifyContent="space-between" flexWrap="wrap">{items}</Box>
      </Box>
    )
  }).catch(($, e, next) => reportFailure($, e, next, 'the limits band'))
}

// The model button, then the cache time and the Auto-rewarm switch once a request is known.
// A press on the model button brings the main conversation back.
function modelRowStart($: EngineInterface, { Box, Button, Text }: Ui, text: string, cache: string | undefined, mode: RewarmMode) {
  return (
    <Box>
      <Button key="main" label={text || SESSION_LABEL} plain dimColor onPress={() => $.ui.view({})} />
      {cache && <Text dimColor>{' · Cache '}</Text>}
      {cache && <Text color={cache === COLD ? AMBER : GREEN}>{cache}</Text>}
      {cache && <Text dimColor>{' · '}</Text>}
      {cache && (
        <Button
          key="rewarm"
          label={`Auto-rewarm ${mode.toUpperCase()}`}
          plain
          dimColor={mode === 'off'}
          onPress={() => update($, rewarmMode, now => NEXT_REWARM_MODE[now])}
        />
      )}
    </Box>
  )
}

// The row under the hint line, with the working agents as a tree under it, and the hiding of
// Claude Code's own agent list.
function registerModelRow(on: On) {
  // The tree shows the same agents as Claude Code's own agent list, so that list is hidden.
  // "↓ to manage" still opens the full list.
  on('ui.render', { component: 'AgentRow' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    return next({ ...e, props: { ...e.props, isHidden: true } })
  }).catch(($, e, next) => reportFailure($, e, next, 'hiding the agent list'))

  // The notification bell (windows-notify.ts) sits at the right end of the row, on Windows only.
  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    await read($, statusTick)
    const text = hintTail(modelName, effortLevel)
    const cache = cacheText(Date.now(), lastRequestAt, cacheLifetime)
    const mode = await read($, rewarmMode)
    const hasBell = await isWindows($)
    const isNotifyOn = await readNotificationsOn($)
    const tree = await readAgentLines($)
    if (tree.length > 0) watchAgents($)
    else stopWatching()
    if (!text && !cache && tree.length === 0) return next(e)
    const view = treeWindow(tree.length, treeOffset)
    treeOffset = view.start
    const ui = $.ui.resolve(e)
    const { Box, Button, Text } = ui
    // The last, empty row leaves some space under the block.
    return (
      <Box flexDirection="column">
        {await next(e)}
        <Box justifyContent="space-between" width="100%">
          {modelRowStart($, ui, text, cache, mode)}
          {hasBell && <Button key="bell" label={isNotifyOn ? '🕭 ON' : '🕭 OFF'} plain dimColor={!isNotifyOn} onPress={() => toggleNotifications($)} />}
        </Box>
        {agentRows($, ui, tree.slice(view.start, view.end))}
        {treePager($, ui, view)}
        <Text>{' '}</Text>
      </Box>
    )
  }).catch(($, e, next) => reportFailure($, e, next, 'the model row'))
}

export const register: Register = on => {
  registerStatusEvents(on)
  registerLimitsBand(on)
  registerModelRow(on)
}
