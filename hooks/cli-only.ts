import type { EngineInterface } from 'claude-code'

// The mod acts only in the claude command. The VS Code extension, the desktop app and the SDK
// start Claude Code with another CLAUDE_CODE_ENTRYPOINT.
// The engine allows no wrapper around `on`, so each hook starts with this check.
let isCli: boolean | undefined

export async function isCliSession($: EngineInterface): Promise<boolean> {
  if (isCli === undefined) {
    const entry = await $.env.get('CLAUDE_CODE_ENTRYPOINT')
    isCli = entry === undefined || entry === 'cli'
  }
  return isCli
}
