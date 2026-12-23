// Quota normalization and the status-bar text derived from it.
import { assert, test } from 'orca/testing'
import { modelSummaries, qoderQuotaWindows } from './quota'
import { statusOf } from './worker'

test('normalizes plan, add-on and organization buckets with used/total percentages', () => {
  const windows = qoderQuotaWindows({
    at: 1,
    usage: {
      userQuota: { total: 200, used: 50, remaining: 150, unit: 'credits' },
      addOnQuota: { total: 10, remaining: 10, unit: 'credits' },
      orgResourcePackage: { used: 6403, cap: 8000, remaining: 1597, available: true, unit: 'credits' },
      expiresAt: 1798560000000
    } as never
  })
  assert.deepEqual(windows.map((window) => window.id), ['plan', 'addon', 'org'])
  assert.equal(windows[0]?.remainingPercent, 75)
  assert.equal(windows[0]?.resetsAt, 1798560000)
  assert.equal(windows[1]?.remainingPercent, 100)
  assert.equal(windows[2]?.remainingPercent, 20)
  assert.equal(windows[2]?.total, 8000)
})

test('drops an unavailable organization bucket and never-expiring sentinel', () => {
  const windows = qoderQuotaWindows({
    at: 1,
    usage: {
      userQuota: { total: 100, used: 1, unit: 'credits' },
      orgResourcePackage: { used: 1, cap: 10, available: false, unit: 'credits' },
      expiresAt: 0
    } as never
  })
  assert.deepEqual(windows.map((window) => window.id), ['plan'])
  assert.equal(windows[0]?.resetsAt, undefined)
  assert.equal(windows[0]?.remainingPercent, 99)
})

test('drops account-added models and keeps the enabled official ones', () => {
  const models = modelSummaries([
    { value: 'auto', displayName: 'Auto', description: '', source: 'system', isEnabled: true, priceFactor: 0.3 } as never,
    { value: 'mine', displayName: 'Mine', description: '', source: 'user', isEnabled: true } as never,
    { value: 'off', displayName: 'Off', description: '', source: 'system', isEnabled: false } as never
  ])
  assert.deepEqual(models.map((model) => model.id), ['auto'])
  assert.equal(models[0]?.priceFactor, 0.3)
})

test('status bar reports install, sign-in and remaining percent', () => {
  const base = { at: 1, signedIn: true, quotas: [], account: { email: 'a@b.c' } }
  assert.match(statusOf({ ...base, cli: null, signedIn: false }).text, /未安装/)
  assert.match(statusOf({ ...base, cli: { path: '/x/qodercli' }, signedIn: false }).text, /未登录/)
  const healthy = statusOf({
    ...base,
    cli: { path: '/x/qodercli' },
    quotas: [{ id: 'plan', remaining: 150, total: 200, remainingPercent: 75, unit: 'credits' }]
  })
  assert.equal(healthy.text, 'Qoder 75%')
  assert.equal(healthy.tone, 'success')
  assert.match(healthy.tooltip, /a@b\.c/)
  assert.equal(statusOf({
    ...base,
    cli: { path: '/x/qodercli' },
    quotas: [{ id: 'plan', remainingPercent: 5 }]
  }).tone, 'danger')
  assert.equal(statusOf({ ...base, cli: { path: '/x/qodercli' } }).text, 'Qoder 已登录')
})
