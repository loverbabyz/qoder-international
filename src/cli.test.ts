// CLI discovery: whether each install layout is found and the environment is safe.
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import { cliChildEnv, foreignCliOverride, isForeignCliPath, resolveQoderCli } from './cli'

const home = os.homedir()

/** A machine that only has `targets`, with no PATH entries. */
function machine(targets: readonly string[], readdir?: (dir: string) => readonly string[]) {
  const set = new Set(targets)
  return {
    env: { PATH: '' } as { PATH: string; QODERCLI_PATH?: string },
    platform: 'darwin' as const,
    execPath: '/usr/bin/node',
    electron: false,
    exists: (candidate: string) => set.has(candidate),
    readdir: readdir ?? (() => [])
  }
}

test('finds the CLI at ~/.local/bin, which bridge 1.3.7 missed', () => {
  const target = path.join(home, '.local', 'bin', 'qodercli')
  assert.deepEqual(resolveQoderCli(machine([target])), { path: target })
})

test('scans ~/.qoder/bin/qodercli and picks the newest versioned binary', () => {
  const dir = path.join(home, '.qoder', 'bin', 'qodercli')
  const newest = path.join(dir, 'qodercli-1.1.100')
  const older = path.join(dir, 'qodercli-1.1.96')
  const found = resolveQoderCli(machine([newest, older], () => ['qodercli-1.1.96', 'qodercli-1.1.100', 'notes.md']))
  assert.deepEqual(found, { path: newest })
})

test('honours an explicit settings path over every auto-detected candidate', () => {
  const explicit = '/opt/custom/qodercli'
  const automatic = path.join(home, '.local', 'bin', 'qodercli')
  assert.deepEqual(resolveQoderCli({ ...machine([explicit, automatic]), override: explicit }), { path: explicit })
})

test('drops a foreign QODERCLI_PATH from the child environment and keeps metering on', () => {
  const child = cliChildEnv({ PATH: '/bin', QODERCLI_PATH: '/opt/qoderclicn/qoderclicn' })
  assert.equal(child.QODERCLI_PATH, undefined)
  assert.equal(child.QODER_EXPOSE_TOKEN_USAGE, '1')
  assert.equal(child.PATH, '/bin')
})

test('keeps a neutral QODERCLI_PATH and reports a foreign-only machine', () => {
  const neutral = '/opt/custom/qodercli'
  assert.equal(cliChildEnv({ PATH: '/bin', QODERCLI_PATH: neutral }).QODERCLI_PATH, neutral)
  const foreign = '/opt/qoderclicn/qoderclicn'
  const lookup = machine([])
  lookup.env.QODERCLI_PATH = foreign
  assert.equal(foreignCliOverride(lookup), foreign)
})

test('tells the two editions apart by path', () => {
  assert.equal(isForeignCliPath('/Users/me/.qoder-cn/local/qodercli'), true)
  assert.equal(isForeignCliPath('/Users/me/@qodercn-ai/qoderclicn/bundle/qoderclicn.js'), true)
  assert.equal(isForeignCliPath('/Users/me/.qoder/local/qodercli'), false)
  assert.equal(isForeignCliPath('/opt/custom/qodercli'), false)
})
