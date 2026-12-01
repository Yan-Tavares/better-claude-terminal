import { mock, test as kitTest } from 'claude-code/testing'

// The tests run as a claude command session, where the mod's hooks act (cli-only.ts). `env`
// adds the variables a test needs on top of CLAUDE_CODE_ENTRYPOINT.
type Body = ($: any, on: any) => unknown
export function test(name: string, envOrBody: Record<string, string> | Body, body?: Body) {
  const env = typeof envOrBody === 'function' ? {} : envOrBody
  const run = typeof envOrBody === 'function' ? envOrBody : body!
  return kitTest(name, (($: any, on: any) => {
    mock.env(on, { CLAUDE_CODE_ENTRYPOINT: 'cli', ...env })
    return run($, on)
  }) as any)
}
