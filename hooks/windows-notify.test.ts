// Tests of windows-notify.ts: the bell, and the file that mutes the command hook in hooks.json.
import { expect, mock } from 'claude-code/testing'
import { test } from './testing'

const SITE = { plugin: 'better-claude-terminal', surface: 'terminal' } as const
const MUTE_FILE = 'C:/data/muted-42'

// Mocks the engine on Windows and records each change of the mute file.
function engineOn(on: any) {
  const muteFile: string[] = []
  on('session.info', () => ({ value: { platform: 'windows', transcriptPath: 'session.jsonl' } }) as any)
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: 'C:/data', CLAUDE_PID: '42' } }) as any)
  on('fs.write', (_: unknown, e: any) => (muteFile.push(`write ${e.path.replaceAll('\\', '/')}`), { value: undefined }) as any)
  on('fs.remove', (_: unknown, e: any) => (muteFile.push(`remove ${e.path.replaceAll('\\', '/')}`), { value: undefined }) as any)
  return muteFile
}

test('the bell writes the mute file of the command hook when it turns off, and removes it when it turns on', async ($, on) => {
  const muteFile = engineOn(on)
  on('store.set', () => ({ value: undefined }) as any)
  on('ui.render', () => ({ type: 'Text', props: {}, children: [''] }) as any)
  on('agent.list', () => ({ value: [] }) as any)
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('command.run', () => ({ text: '' }))
  await $.command.run({ command: 'model', args: '' } as any)
  const row = await $.ui.mount({ ...SITE, component: 'PromptHint', props: { isDraft: false, isWorking: false, hint: '' } } as any)
  await row.press({ key: 'bell' })
  await row.press({ key: 'bell' })
  await row.unmount()
  expect(muteFile).toEqual([`write ${MUTE_FILE}`, `remove ${MUTE_FILE}`])
})

test('a session that starts with the bell off writes the mute file', async ($, on) => {
  const muteFile = engineOn(on)
  mock.clock(on, { now: Date.now() })
  mock.store(on, { notificationsOn: false })
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('agent.list', () => ({ value: [] }) as any)
  on('fs.exists', () => ({ value: false }))
  on('command.register', () => ({ value: undefined }) as any)
  on('session.start', () => ({ cwd: '/' }) as any)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true, source: 'startup' })
  expect(muteFile).toEqual([`write ${MUTE_FILE}`])
})
