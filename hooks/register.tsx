import type { Register } from 'claude-code'

import { register as registerCompactResults } from './compact-results'
import { register as registerComposerKeys } from './composer-keys'
import { clearLivePills, refreshColor, register as registerMessageFrame } from './message-frame'
import { noteTurnEnd, register as registerModelStatus, startModelStatus } from './model-status'
import { register as registerWindowsNotify, startNotifySwitch } from './windows-notify'
import { register as registerSetupKeys, startSetupKeys } from './setup-keys'
import { isCliSession } from './cli-only'
import { reportFailure } from './report-failure'

// better-claude-terminal: one mod for a cleaner Claude Code terminal. Each part is a file of
// its own:
// - message-frame.tsx frames your messages, colours replies with the /color session colour,
//   and shows the skills, agents and question answers under the tool line;
// - compact-results.tsx hides each tool result, and the full command, behind a line a
//   click opens, in the fullscreen view;
// - model-status.tsx shows the model, effort, cache time and working agents under the
//   composer, and the plan limits and context meter above it;
// - composer-keys.tsx gives the composer Windows-style keys;
// - setup-keys.ts adds and removes the optional key settings Ctrl+X needs, through
//   /bct-setup-keys and /bct-remove-keys;
// - windows-notify.ts shows a Windows notification through windows-notify.ps1 when Claude
//   finishes or needs you, and holds the bell that turns them off for a session.
export const register: Register = (on, options) => {
  // A plugin hooks an event with no matcher only once, so the parts' session start and turn
  // end are here.
  on('session.start', async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    const result = await next(e)
    await refreshColor($)
    await startModelStatus($)
    await startSetupKeys($)
    await startNotifySwitch($)
    return result
  }).catch(($, e, next) => reportFailure($, e, next, 'its session start'))
  on('turn.complete', async ($, e, next) => {
    if (!(await isCliSession($))) return next(e)
    if (!e.agentId) {
      clearLivePills()
      noteTurnEnd()
    }
    return next(e)
  }).catch(($, e, next) => reportFailure($, e, next, 'its end-of-turn step'))
  registerMessageFrame(on, options)
  registerModelStatus(on, options)
  registerComposerKeys(on, options)
  registerCompactResults(on, options)
  registerSetupKeys(on, options)
  registerWindowsNotify(on, options)
}
