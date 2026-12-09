import { atom, read, update, type EngineInterface } from 'claude-code'
import { isWindows } from './windows'

// The bell on the model row switches the Windows notifications of a session. Claude Code raises
// its Notification event, and the command hook in hooks.json runs windows-notify.ps1 for it. That
// hook cannot read the bell, so a muted session has a file that the script looks for.

const NOTIFICATIONS_ON_KEY = { plugin: 'better-claude-terminal', key: 'notificationsOn' } as const
const notificationsOn = atom(NOTIFICATIONS_ON_KEY, true)
// The $.store key of the last choice, which a new session starts with.
const STORE_KEY = 'notificationsOn'

export function readNotificationsOn($: EngineInterface): Promise<boolean> {
  return read($, notificationsOn)
}

// A new session takes the last choice. A plugin reload keeps the value of the session.
export async function startNotifySwitch($: EngineInterface) {
  const held = await $.state.get(NOTIFICATIONS_ON_KEY)
  if (held.value === undefined) {
    const isOn = (await $.store.get(STORE_KEY)) !== false
    await update($, notificationsOn, () => isOn)
  }
  await writeMuteFile($, await read($, notificationsOn))
}

export async function toggleNotifications($: EngineInterface) {
  const isOn = await update($, notificationsOn, now => !now)
  await $.store.set(STORE_KEY, isOn)
  await writeMuteFile($, isOn)
}

// The file is muted-<the process id of Claude Code> in the plugin's data folder.
async function writeMuteFile($: EngineInterface, isOn: boolean) {
  if (!(await isWindows($))) return
  const env = await $.process.hookEnv()
  const path = `${env.CLAUDE_PLUGIN_DATA}/muted-${env.CLAUDE_PID}`
  if (isOn) await $.fs.remove(path).catch(() => undefined)
  else await $.fs.write(path, '')
}
