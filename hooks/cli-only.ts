import type { EngineInterface } from 'claude-code'

// The mod is for the claude command only. The VS Code extension, the desktop app and the SDK
// start Claude Code with another CLAUDE_CODE_ENTRYPOINT. There every hook of the mod starts
// with this check and passes its event on untouched, so nothing of the mod runs or draws.
// windows-notify.ps1 checks the same variable. The engine allows no wrapper around `on`, so
// the check is the first line of each hook.
let isCli: boolean | undefined

export async function isCliSession($: EngineInterface): Promise<boolean> {
  if (isCli === undefined) {
    const entry = await $.env.get('CLAUDE_CODE_ENTRYPOINT')
    isCli = entry === undefined || entry === 'cli'
  }
  return isCli
}
