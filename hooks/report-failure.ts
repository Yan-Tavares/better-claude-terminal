import type { EngineInterface, HookFailure } from 'claude-code'

// Claude Code skips a hook that fails, so a part could stop with no sign. Each hook calls
// reportFailure from its `.catch` handler. It shows a toast once per part and session.
// Then `next(e)` replays what the hook's own `next` settled to, or runs what is beneath when the
// hook failed before it called `next`.
const reported = new Set<string>()
const DETAIL_CHARS = 120

export function failureText(error: HookFailure): string {
  if (error.kind === 'timeout') return 'it took too long'
  const message = error.message?.trim() || 'an error'
  return message.length > DETAIL_CHARS ? `${message.slice(0, DETAIL_CHARS)}...` : message
}

export function reportFailure($: EngineInterface, e: any, next: any, part: string) {
  if (!reported.has(part)) {
    reported.add(part)
    $.ui.toast(`better-claude-terminal: ${part} failed (${failureText(next.error)}). Claude Code went on without it.`)
  }
  return next(e)
}
