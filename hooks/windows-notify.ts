import { atom, read, update, type EngineInterface, type Register } from 'claude-code'
import { isCliSession } from './cli-only'
import { reportFailure } from './report-failure'
import { isWindows } from './windows'

// The Windows notifications part of better-claude-terminal. When Claude finishes a turn
// (classic.Stop) or Claude Code needs the person (classic.Notification), the mod runs
// windows-notify.ps1, which shows a Windows notification. Off Windows it does nothing.
// The bell at the right end of the model row (model-status.tsx) turns the notifications of
// this session off and on. The last choice is also the start value of each new session.

const notificationsOn = atom({ plugin: 'better-claude-terminal', key: 'notificationsOn' } as const, true)
// The last choice, kept across sessions.
const DEFAULT_KEY = 'notificationsOn'
const SCRIPT = 'hooks/windows-notify.ps1'
const NOTIFY_TIMEOUT_MS = 15_000
// The text when the hook input holds none.
const FINISHED_TEXT = 'Claude finished.'
const NEEDS_YOU_TEXT = 'Claude Code needs you.'

// Whether this session shows notifications; read while the model row draws.
export function readNotificationsOn($: EngineInterface): Promise<boolean> {
  return read($, notificationsOn)
}

// Runs at each session start, called by register.tsx. A new session takes the last choice;
// a plugin reload keeps the session's own value.
export async function startNotifySwitch($: EngineInterface) {
  const held = await $.state.get({ plugin: 'better-claude-terminal', key: 'notificationsOn' })
  if (held.value !== undefined) return
  const isOn = (await $.store.get(DEFAULT_KEY)) !== false
  await update($, notificationsOn, () => isOn)
}

// The bell's press: turns this session's notifications over and keeps the choice for new
// sessions.
export async function toggleNotifications($: EngineInterface) {
  const isOn = await update($, notificationsOn, now => !now)
  await $.store.set(DEFAULT_KEY, isOn)
}

// Shows a notification for the classic hook input `e`. The script reads `e` from stdin for
// the chat's name, the project folder and the text, and shows `text` when `e` has none.
async function notify($: EngineInterface, e: object, text: string) {
  if (!(await isWindows($)) || !(await read($, notificationsOn))) return
  const argv = ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', `${$.plugin.root}/${SCRIPT}`, '-Text', text]
  await $.process.run(argv, { stdin: JSON.stringify(e), timeoutMs: NOTIFY_TIMEOUT_MS }).catch(() => undefined)
}

export const register: Register = on => {
  on('classic.Stop', async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const result = await next(e)
    await notify($, e, FINISHED_TEXT)
    return result
  }).catch(($, e, next) => reportFailure($, e, next, 'the Windows notification'))
  on('classic.Notification', async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const result = await next(e)
    await notify($, e, NEEDS_YOU_TEXT)
    return result
  }).catch(($, e, next) => reportFailure($, e, next, 'the Windows notification'))
}
