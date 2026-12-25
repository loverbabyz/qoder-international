// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { QoderSnapshot } from './protocol'

const snapshot: QoderSnapshot = {
  at: Date.now(),
  cli: { path: '/Users/me/.local/bin/qodercli', version: '1.1.100' },
  account: {
    email: 'user@example.com',
    name: 'Qoder User',
    subscriptionType: 'Enterprise',
    organizationName: 'Example Corp'
  },
  signedIn: true,
  quotas: [
    { id: 'plan', remaining: 150, total: 200, remainingPercent: 75, unit: 'credits', resetsAt: 1798560000 },
    { id: 'org', remaining: 1597, total: 8000, remainingPercent: 20, unit: 'credits' }
  ]
}

const models = { models: [{ id: 'auto', name: 'Auto', priceFactor: 0.3 }] }

test('draws the account, quota and models from the worker', async () => {
  const host = mockHost({
    requests: {
      'qoder.account': () => snapshot,
      'qoder.models': () => models
    }
  })
  const view = await mount(panel, { host })
  const tree = JSON.stringify(view.tree())
  assert.match(tree, /user@example\.com/)
  assert.match(tree, /Enterprise/)
  assert.match(tree, /套餐额度/)
  assert.match(tree, /75%/)
  assert.match(tree, /Auto/)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('refresh asks the worker for a fresh quota reading', async () => {
  const fresh: boolean[] = []
  const host = mockHost({
    requests: {
      'qoder.account': (input) => {
        fresh.push(input.fresh === true)
        return snapshot
      },
      'qoder.models': () => models
    }
  })
  const view = await mount(panel, { host })
  await view.press({ text: '刷新' })
  assert.ok(fresh.length >= 2, `expected initial + refresh, got ${fresh.length}`)
  assert.equal(fresh[0], false)
  assert.equal(fresh[1], true)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('explains how to install the CLI when none is found', async () => {
  const host = mockHost({
    requests: {
      'qoder.account': () => ({ at: 1, cli: null, signedIn: false, quotas: [] } satisfies QoderSnapshot),
      'qoder.models': () => ({ models: [] })
    }
  })
  const view = await mount(panel, { host })
  const tree = JSON.stringify(view.tree())
  assert.match(tree, /未检测到 qodercli/)
  assert.match(tree, /npm install -g @qoder-ai\/qodercli/)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

const signedOut: QoderSnapshot = {
  at: 1,
  cli: { path: '/Users/me/.local/bin/qodercli', version: '1.1.100' },
  signedIn: false,
  quotas: []
}

const loginLink = 'https://qoder.com/device/selectAccounts?sourceType=CLI&challenge=abc'

test('signs in through the worker: shows its link, opens it and can cancel', async () => {
  const cancelled: boolean[] = []
  const host = mockHost({
    requests: {
      'qoder.account': () => signedOut,
      'qoder.models': () => ({ models: [] }),
      'qoder.login': () => ({ url: loginLink }),
      'qoder.login.cancel': () => {
        cancelled.push(true)
        return { cancelled: true }
      }
    },
    results: { 'shell.openExternal': { opened: true } }
  })
  const view = await mount(panel, { host })
  assert.equal(/selectAccounts/.test(JSON.stringify(view.tree())), false)
  assert.equal(/账户读取失败/.test(JSON.stringify(view.tree())), false)
  await view.press({ text: /^登录$/ })
  assert.match(JSON.stringify(view.tree()), /selectAccounts/)
  await view.press({ text: /^打开登录页$/ })
  const opened = host.callsOf('shell.openExternal')
  assert.equal(opened.length, 1)
  assert.ok(JSON.stringify(opened).includes('challenge=abc'))
  await view.press({ text: /^取消$/ })
  assert.deepEqual(cancelled, [true])
  assert.deepEqual(view.refusals, [])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a finished sign-in clears the link and explains a failed one', async () => {
  const host = mockHost({
    requests: {
      'qoder.account': () => signedOut,
      'qoder.models': () => ({ models: [] }),
      'qoder.login': () => ({ url: loginLink })
    }
  })
  const view = await mount(panel, { host })
  await view.press({ text: /^登录$/ })
  await view.post('qoder.login.finished', { ok: false, message: '已取消登录。' })
  const tree = JSON.stringify(view.tree())
  assert.equal(/selectAccounts/.test(tree), false)
  assert.match(tree, /已取消登录。/)
  assert.ok(view.find({ text: /^登录$/ }) !== null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('shows a reading failure beside the sign-in card instead of hiding it', async () => {
  const host = mockHost({
    requests: {
      'qoder.account': () => ({ ...signedOut, error: 'qoder request timed out after 20000ms' }),
      'qoder.models': () => ({ models: [] })
    }
  })
  const view = await mount(panel, { host })
  const tree = JSON.stringify(view.tree())
  assert.match(tree, /账户读取失败/)
  assert.match(tree, /qoder request timed out after 20000ms/)
  assert.ok(view.find({ text: /^登录$/ }) !== null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('describes the CLI session command for signing out', async () => {
  const readings: Array<{ fresh?: boolean; accountChanged?: boolean }> = []
  const host = mockHost({
    requests: {
      'qoder.account': (input) => {
        readings.push(input)
        return snapshot
      },
      'qoder.models': () => models
    }
  })
  const view = await mount(panel, { host })
  await view.press({ text: /^退出登录$/ })
  assert.match(JSON.stringify(view.tree()), /\/logout/)
  const before = readings.length
  await view.press({ text: /^我已退出，刷新状态$/ })
  assert.ok(readings.length > before, 'pressing the refresh button reads the account again')
  assert.deepEqual(readings[readings.length - 1], { fresh: true, accountChanged: true })
  assert.equal(/\/logout/.test(JSON.stringify(view.tree())), false)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
