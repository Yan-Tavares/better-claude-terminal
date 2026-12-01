import type { EngineInterface } from 'claude-code'

// The notifications and the Alt+V toast for pictures work through Windows PowerShell, so
// they run on Windows alone. The platform does not change during a session, so it is read once.
let isWin: boolean | undefined

export async function isWindows($: EngineInterface): Promise<boolean> {
  if (isWin === undefined) {
    const info = await $.session.info().catch(() => undefined)
    isWin = info?.platform === 'windows'
  }
  return isWin
}
