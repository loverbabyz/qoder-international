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
