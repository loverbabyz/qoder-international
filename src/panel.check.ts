// `orca plugin check` renders the panel once per scenario; each stands in for
// what the worker answers so the states paint without a live Qoder login.
import { defineCheck } from 'orca/testing'

const now = Date.now()

export default defineCheck({
  signedIn: {
    requests: {
      'qoder.account': {
        at: now,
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
      },
      'qoder.models': {
        models: [
          { id: 'auto', name: 'Auto', priceFactor: 0.3 },
          { id: 'fast', name: 'Fast', priceFactor: 0.6 }
        ]
      }
    }
  },
  cliMissing: {
    requests: {
      'qoder.account': { at: now, cli: null, signedIn: false, quotas: [] },
      'qoder.models': { models: [] }
    }
  },
  signedOut: {
    requests: {
      'qoder.account': {
        at: now,
        cli: { path: '/Users/me/.local/bin/qodercli' },
        signedIn: false,
        quotas: []
      },
      'qoder.models': { models: [], error: '尚未登录' }
    }
  }
})
