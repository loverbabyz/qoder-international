/**
 * The plugin's worker: answers the panel, refreshes the quota, keeps the
 * status bar item current and runs the CLI's sign-in.
 */

import type { OrcaWorkerApi } from 'orca/worker'
import { QoderLogin } from './login'
import type { QoderSnapshot } from './protocol'
import { QoderAccountService } from './service'

const STATUS_ID = 'quota'
const REFRESH_COMMAND = 'qoder.refresh'
const DEFAULT_REFRESH_SECONDS = 300

type StatusTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

/** Status bar tone for a remaining percentage. */
function toneFor(percent: number): StatusTone {
  if (percent >= 50) return 'success'
  if (percent >= 20) return 'warning'
  return 'danger'
}

/** What the status bar item should say for one snapshot. */
export function statusOf(snapshot: QoderSnapshot): { text: string; tone: StatusTone; tooltip: string } {
  if (snapshot.cli === null) {
    return {
      text: 'Qoder 未安装',
      tone: 'neutral',
      tooltip: '未检测到 qodercli；安装并登录后这里会显示账户配额。',
    }
  }
  const who = snapshot.account?.email ?? snapshot.account?.name ?? ''
  if (!snapshot.signedIn) {
    return {
      text: 'Qoder 未登录',
      tone: 'warning',
      tooltip: ['qodercli 已安装但尚未登录。', who].filter(Boolean).join(' '),
    }
  }
  const plan = snapshot.quotas.find((window) => window.id === 'plan')
    ?? snapshot.quotas.find((window) => window.remainingPercent !== undefined)
  const percent = plan?.remainingPercent
  if (percent === undefined) {
    return {
      text: 'Qoder 已登录',
      tone: 'neutral',
      tooltip: ['Qoder 国际版账户已登录；本轮未返回百分比额度。', who].filter(Boolean).join(' '),
    }
  }
  const figures = plan?.remaining !== undefined && plan?.total !== undefined
    ? `剩余 ${plan.remaining} / ${plan.total}${plan.unit === undefined ? '' : ` ${plan.unit}`}`
    : '剩余额度'
  return {
    text: `Qoder ${percent}%`,
    tone: toneFor(percent),
    tooltip: [who, figures].filter(Boolean).join(' · '),
  }
}

let cleanup: (() => void) | undefined

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const service = new QoderAccountService()
  const login = new QoderLogin()
  let timer: ReturnType<typeof setInterval> | undefined
  let stopped = false
  let intervalSeconds = DEFAULT_REFRESH_SECONDS

  const updateStatus = async (snapshot: QoderSnapshot): Promise<void> => {
    try {
      await orca.host.call('statusBar.update', { id: STATUS_ID, ...statusOf(snapshot) })
    } catch (error) {
      orca.log(`qoder status bar update failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const refresh = async (fresh: boolean, broadcast: boolean): Promise<QoderSnapshot> => {
    const snapshot = await service.account(fresh)
    await updateStatus(snapshot)
    if (broadcast) orca.panels.post('qoder.updated', { snapshot })
    return snapshot
  }

  const poll = async (): Promise<void> => {
    if (stopped) return
    try {
      await refresh(false, true)
    } catch (error) {
      orca.log(`qoder quota poll failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const schedule = (): void => {
    if (timer !== undefined) clearInterval(timer)
    if (stopped) return
    timer = setInterval(() => { void poll() }, intervalSeconds * 1000)
    ;(timer as { unref?: () => void }).unref?.()
  }

  // Settings first: a request that arrives the moment the worker is ready must
  // already use the configured CLI path.
  const initialCli = await orca.settings.get('cliPath')
  await service.setCliPath(typeof initialCli === 'string' ? initialCli : '')
  const initialSeconds = await orca.settings.get('refreshSeconds')
  if (typeof initialSeconds === 'number' && Number.isFinite(initialSeconds)) {
    intervalSeconds = Math.min(3600, Math.max(60, Math.round(initialSeconds)))
  }

  orca.panels.handle('qoder.account', async ({ fresh, accountChanged }) => {
    if (accountChanged === true) await service.accountChanged()
    return refresh(fresh === true, false)
  })

  orca.panels.handle('qoder.models', async ({ fresh }) => service.modelList(fresh === true))

  // The request answers with the link; the outcome follows as an event, since
  // the CLI only exits once the browser has finished.
  orca.panels.handle('qoder.login', async () => {
    const cli = service.cli()
    if (cli === undefined) {
      orca.panels.post('qoder.login.finished', { ok: false, message: '未检测到 qodercli，请先安装。' })
      return { url: null }
    }
    const attempt = login.start(cli)
    void attempt.done.then(async (result) => {
      orca.log(`qoder login: ${result.message}`)
      if (result.ok) {
        try {
          await service.accountChanged()
          await refresh(true, true)
        } catch (error) {
          orca.log(`qoder login refresh failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      orca.panels.post('qoder.login.finished', result)
    })
    return { url: await attempt.link }
  })

  orca.panels.handle('qoder.login.cancel', async () => ({ cancelled: login.cancel() }))

  orca.commands.register(REFRESH_COMMAND, async () => {
    const snapshot = await refresh(true, true)
    if (snapshot.cli === null) return '未检测到 qodercli，请先安装并登录。'
    if (snapshot.account?.email !== undefined) return `Qoder 国际版账户已刷新：${snapshot.account.email}`
    return snapshot.signedIn ? 'Qoder 国际版账户已刷新' : 'qodercli 尚未登录。'
  })

  const settingsSubscription = orca.settings.onDidChange((change) => {
    void (async () => {
      try {
        if (change.key === 'cliPath') {
          const value = await orca.settings.get('cliPath')
          await service.setCliPath(typeof value === 'string' ? value : '')
          await refresh(false, true)
        } else if (change.key === 'refreshSeconds') {
          const value = await orca.settings.get('refreshSeconds')
          if (typeof value === 'number' && Number.isFinite(value)) {
            intervalSeconds = Math.min(3600, Math.max(60, Math.round(value)))
            schedule()
          }
        }
      } catch (error) {
        orca.log(`qoder settings change failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })()
  })

  schedule()
  cleanup = () => {
    stopped = true
    if (timer !== undefined) clearInterval(timer)
    login.cancel()
    settingsSubscription?.dispose?.()
  }
  // Fill the status bar without making the first panel request wait for it.
  void poll()
}

/** Orca awaits this for up to 2 seconds before it stops the worker. */
export function deactivate(): void {
  cleanup?.()
  cleanup = undefined
}
