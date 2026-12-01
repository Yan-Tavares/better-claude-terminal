import type { EngineInterface, HookFailure } from 'claude-code'

// Claude Code skips a hook that fails, so a part of the mod could stop working with no sign.
// Each hook of the mod calls reportFailure from its `.catch` handler (the engine takes only a
// function literal there): it tells the person in a toast, once per part and session, and
// lets the event go on as if the hook had passed it on.
// There `next(e)` replays what the hook's own call to `next` settled to, or runs what is
// beneath when the hook failed before it called `next`.
const reported = new Set<string>()
const DETAIL_CHARS = 120

// Why the hook failed, in a few words.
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
