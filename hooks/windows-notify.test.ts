// Tests of windows-notify.ts: a Windows notification when Claude finishes or needs the person.
import { expect } from 'claude-code/testing'
import { test } from './testing'

type Run = { argv: string[]; stdin?: string }

// Stands for the engine on the given platform, with no settings hook beneath the mod, and
// records each PowerShell run.
function engineOn(on: any, platform: string): Run[] {
  const runs: Run[] = []
  on('classic.Stop', () => ({}) as any)
  on('classic.Notification', () => ({}) as any)
  on('session.info', () => ({ value: { platform } }) as any)
  on('process.run', (_: unknown, e: any) => {
    runs.push({ argv: e.argv, stdin: e.init?.stdin })
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return runs
}

const STOP = { stop_hook_active: false, last_assistant_message: 'Done.' }
const NEEDS_YOU = { message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt' }

test('when Claude finishes, the mod runs windows-notify.ps1 with the hook input on stdin', async ($, on) => {
  const runs = engineOn(on, 'windows')
  await ($ as any).classic.Stop(STOP)
  expect(runs.length).toBe(1)
  const { argv, stdin } = runs[0]!
  expect(argv.slice(0, 5)).toEqual(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File'])
  expect(argv[5]!.replaceAll('\\', '/').endsWith('hooks/windows-notify.ps1')).toBe(true)
  expect(argv.slice(6)).toEqual(['-Text', 'Claude finished.'])
  expect(JSON.parse(stdin!)).toMatchObject({ hook_event_name: 'Stop', last_assistant_message: 'Done.' })
})

test('when Claude Code needs the person, the text to fall back on says so', async ($, on) => {
  const runs = engineOn(on, 'windows')
  await ($ as any).classic.Notification(NEEDS_YOU)
  expect(runs.map(run => run.argv.at(-1))).toEqual(['Claude Code needs you.'])
  expect(JSON.parse(runs[0]!.stdin!)).toMatchObject({ hook_event_name: 'Notification', message: NEEDS_YOU.message })
})

test('off Windows the mod runs nothing', async ($, on) => {
  const runs = engineOn(on, 'linux')
  await ($ as any).classic.Stop(STOP)
  await ($ as any).classic.Notification(NEEDS_YOU)
  expect(runs).toEqual([])
})

test('a session muted with the bell shows no notification', async ($, on) => {
  const runs = engineOn(on, 'windows')
  on('store.set', () => ({ value: undefined }) as any)
  on('agent.list', () => ({ value: [] }) as any)
  on('ui.render', () => ({ type: 'Text', props: {}, children: [''] }) as any)
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('command.run', () => ({ text: '' }))
  await $.command.run({ command: 'model', args: '' } as any)
  const row = await $.ui.mount({ plugin: 'better-claude-terminal', surface: 'terminal', component: 'PromptHint', props: { isDraft: false, isWorking: false, hint: '' } } as any)
  await row.press({ key: 'bell' })
  await row.unmount()
  await ($ as any).classic.Stop(STOP)
  expect(runs).toEqual([])
})

test('in a session of the VS Code extension the mod runs nothing', { CLAUDE_CODE_ENTRYPOINT: 'claude-vscode' }, async ($, on) => {
  const runs = engineOn(on, 'windows')
  await ($ as any).classic.Stop(STOP)
  expect(runs).toEqual([])
})
