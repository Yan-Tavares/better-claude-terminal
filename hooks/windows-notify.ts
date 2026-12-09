import { atom, read, update, type EngineInterface, type Register } from 'claude-code'
import { isCliSession } from './cli-only'
import { reportFailure } from './report-failure'
import { isWindows } from './windows'

// Shows a Windows notification when Claude finishes (classic.Stop) or needs the person
// (classic.Notification). The bell on the model row switches the notifications of a session.

const NOTIFICATIONS_ON_KEY = { plugin: 'better-claude-terminal', key: 'notificationsOn' } as const
const notificationsOn = atom(NOTIFICATIONS_ON_KEY, true)
// The $.store key of the last choice, which a new session starts with.
const STORE_KEY = 'notificationsOn'
const SCRIPT = 'hooks/windows-notify.ps1'
const NOTIFY_TIMEOUT_MS = 15_000
// The text when the hook input holds none.
const FINISHED_TEXT = 'Claude finished.'
const NEEDS_YOU_TEXT = 'Claude Code needs you.'

export function readNotificationsOn($: EngineInterface): Promise<boolean> {
  return read($, notificationsOn)
}

// A new session takes the last choice. A plugin reload keeps the value of the session.
export async function startNotifySwitch($: EngineInterface) {
  const held = await $.state.get(NOTIFICATIONS_ON_KEY)
  if (held.value !== undefined) return
  const isOn = (await $.store.get(STORE_KEY)) !== false
  await update($, notificationsOn, () => isOn)
}

export async function toggleNotifications($: EngineInterface) {
  const isOn = await update($, notificationsOn, now => !now)
  await $.store.set(STORE_KEY, isOn)
}

// The script reads the hook input `e` from stdin. It shows `text` when `e` holds none.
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
