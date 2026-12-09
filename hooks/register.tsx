import type { Register } from 'claude-code'

import { register as registerCompactResults } from './compact-results'
import { register as registerComposerKeys } from './composer-keys'
import { clearLivePills, refreshColor, register as registerMessageFrame } from './message-frame'
import { noteTurnEnd, register as registerModelStatus, startModelStatus } from './model-status'
import { register as registerWindowsNotify, startNotifySwitch } from './windows-notify'
import { register as registerSetupKeys, startSetupKeys } from './setup-keys'
import { isCliSession } from './cli-only'
import { reportFailure } from './report-failure'

// The module hooks.json loads. It hooks session.start and turn.complete once for all parts,
// then calls the register of each part.
export const register: Register = (on, options) => {
  // A plugin can hook an event with no matcher only once, so the session start and turn end of all
  // parts are here.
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
