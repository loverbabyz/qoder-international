// The right-sidebar "Qoder 国际版" panel. No build step: Orca strips the types
// and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  Code,
  EmptyState,
  Heading,
  KeyValue,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  set,
  shell,
  Spinner,
  Stack,
  Table,
  Text
} from 'orca'
import type { ModelsSnapshot, QoderSnapshot, QuotaWindow } from './protocol'

/** Last account reading; null until the worker answers. */
const account = atom<QoderSnapshot | null>(null)
/** Last model catalog; null until it answered. */
const models = atom<ModelsSnapshot | null>(null)
const loading = atom(true)
const refreshing = atom(false)
const modelsLoading = atom(false)
const requestError = atom<string | null>(null)
/** The authorization link the CLI printed for the sign-in in progress. */
const loginUrl = atom<string | null>(null)
/** `qoder.login` was asked and has not answered yet. */
const loginStarting = atom(false)
/** Why the last sign-in did not end in an account. */
const loginNotice = atom<string | null>(null)
/** Whether the sign-out instructions are shown. */
const signOutHelp = atom(false)
/** Tells one sign-in from the next, so a late answer cannot reopen a finished one. */
let loginRound = 0

const QUOTA_LABELS: Record<string, string> = {
  plan: '套餐额度',
  addon: '加量包',
  org: '组织资源包'
}

function quotaLabel(window: QuotaWindow): string {
  return QUOTA_LABELS[window.id] ?? window.id
}

function quotaFigures(window: QuotaWindow): string {
  const parts: string[] = []
  if (window.remaining !== undefined) {
    const unit = window.unit === undefined ? '' : ` ${window.unit}`
    parts.push(window.total === undefined
      ? `剩余 ${window.remaining}${unit}`
      : `剩余 ${window.remaining} / ${window.total}${unit}`)
  }
  if (window.remainingPercent !== undefined) parts.push(`${window.remainingPercent}%`)
  return parts.join(' · ')
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function requestAccount(fresh: boolean, accountChanged = false): Promise<void> {
  if (fresh) set(refreshing, true)
  set(requestError, null)
  try {
    const snapshot = await plugin.request('qoder.account', { fresh, accountChanged }, { timeoutMs: 60000 })
    set(account, snapshot)
  } catch (error) {
    set(requestError, describeError(error))
  } finally {
    set(loading, false)
    set(refreshing, false)
  }
}

async function requestModels(fresh: boolean): Promise<void> {
  set(modelsLoading, true)
  try {
    const snapshot = await plugin.request('qoder.models', { fresh }, { timeoutMs: 60000 })
    set(models, snapshot)
  } catch (error) {
    set(models, { models: [], error: describeError(error) })
  } finally {
    set(modelsLoading, false)
  }
}

async function refreshAll(accountChanged = false): Promise<void> {
  // The quota reading first: a CLI that changed on disk is picked up there.
  await Promise.all([requestAccount(true, accountChanged), requestModels(true)])
}

async function startLogin(): Promise<void> {
  const round = ++loginRound
  set(loginStarting, true)
  set(loginNotice, null)
  try {
    const { url } = await plugin.request('qoder.login', {}, { timeoutMs: 30000 })
    if (round !== loginRound) return
    set(loginUrl, url)
    // A CLI that printed no link has already ended; `qoder.login.finished` says why.
    if (url === null) set(loginStarting, false)
  } catch (error) {
    if (round !== loginRound) return
    set(loginStarting, false)
    set(loginNotice, describeError(error))
  }
}

async function cancelLogin(): Promise<void> {
  try {
    await plugin.request('qoder.login.cancel', {}, { timeoutMs: 5000 })
  } catch (error) {
    set(loginNotice, describeError(error))
  }
}

async function openLoginPage(url: string): Promise<void> {
  const fallback = '请复制上方链接，手动在浏览器中打开。'
  try {
    const result = await shell.openExternal(url)
    if (result.opened) return
    set(loginNotice, result.reason === 'cancelled' ? `已取消打开浏览器。${fallback}` : `无法打开浏览器。${fallback}`)
  } catch (error) {
    set(loginNotice, `无法打开浏览器：${describeError(error)}。${fallback}`)
  }
}

/** Runs once before the first render; what it pushes to `subscriptions` ends with the panel. */
export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('qoder.updated', (payload) => set(account, payload.snapshot)))
  ctx.subscriptions.push(plugin.on('qoder.login.finished', (result) => {
    loginRound += 1
    set(loginStarting, false)
    set(loginUrl, null)
    set(loginNotice, result.ok ? null : result.message)
    if (result.ok) void refreshAll()
  }))
  void requestAccount(false)
  void requestModels(false)
}

/** The badge beside the heading. */
function stateBadge(snapshot: QoderSnapshot): { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' } {
  if (snapshot.cli === null) return { label: '未安装 CLI', tone: 'neutral' }
  if (!snapshot.signedIn) return { label: '未登录', tone: 'warning' }
  if (snapshot.account?.subscriptionType !== undefined) {
    return { label: snapshot.account.subscriptionType, tone: 'success' }
  }
  return { label: '已登录', tone: 'success' }
}

export default function Panel() {
  const snapshot = read(account)
  const modelState = read(models)
  const busy = read(loading)
  const refreshingNow = read(refreshing)
  const modelBusy = read(modelsLoading)
  const failure = read(requestError)
  const url = read(loginUrl)
  const startingLogin = read(loginStarting)
  const notice = read(loginNotice)
  const showSignOut = read(signOutHelp)

  const badge = snapshot === null ? null : stateBadge(snapshot)
  const modelRows = (modelState?.models ?? []).map((model) => ({
    key: model.id,
    cells: {
      name: model.name,
      id: model.id,
      price: model.priceFactor === undefined ? '—' : `${model.priceFactor}x`
    }
  }))

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading level={2}>Qoder 国际版</Heading>
        <Row gap="xs" align="center">
          {badge === null ? null : <Badge tone={badge.tone}>{badge.label}</Badge>}
          <Button
            size="sm"
            variant="ghost"
            icon="refresh"
            disabled={refreshingNow || busy}
            onPress={() => void refreshAll()}
          >
            刷新
          </Button>
        </Row>
      </Row>

      {failure === null ? null : (
        <Callout tone="danger" title="读取失败" icon="warning">
          {failure}
        </Callout>
      )}

      {busy && snapshot === null ? <Spinner label="正在读取 Qoder 国际版账户…" /> : null}

      {snapshot !== null && snapshot.cli === null ? (
        <EmptyState
          title="未检测到 qodercli"
          description="安装 Qoder 国际版 CLI 后，在这里登录即可显示账户、配额与可用模型。"
          icon="terminal"
        >
          <Stack gap="sm">
            <Code block>npm install -g @qoder-ai/qodercli</Code>
            <Text muted size="xs">
              安装后回到这里点「刷新」，再用「登录」按钮完成浏览器授权。
              若 CLI 装在自定义位置，可在 设置 → 插件 里填写 qodercli 路径。
            </Text>
          </Stack>
        </EmptyState>
      ) : null}

      {snapshot !== null && snapshot.cli !== null ? (
        <>
          {snapshot.error !== undefined ? (
            <Callout tone="warning" title="账户读取失败" icon="warning">
              {snapshot.error}
            </Callout>
          ) : null}

          {!snapshot.signedIn ? (
            <Card title="登录 Qoder 国际版" description="通过 qodercli 的浏览器授权登录，登录后这里显示账户、配额与模型。">
              <Stack gap="sm">
                {url === null ? (
                  <Row gap="sm" align="center">
                    <Button tone="accent" icon="globe" disabled={startingLogin} onPress={() => void startLogin()}>
                      {startingLogin ? '正在启动登录…' : '登录'}
                    </Button>
                  </Row>
                ) : (
                  <Stack gap="xs">
                    <Text size="sm">浏览器没有自动打开时，请手动打开：</Text>
                    <Code block>{url}</Code>
                    <Text muted size="xs">正在等待浏览器授权；授权完成后这里会自动更新。</Text>
                    <Row gap="sm">
                      <Button icon="globe" onPress={() => void openLoginPage(url)}>打开登录页</Button>
                      <Button variant="ghost" onPress={() => void cancelLogin()}>取消</Button>
                    </Row>
                  </Stack>
                )}
                {notice === null ? null : <Callout tone="warning">{notice}</Callout>}
              </Stack>
            </Card>
          ) : null}

          {snapshot.account !== undefined ? (
            <Card title="账户">
              <Stack gap="sm">
                <KeyValue
                  items={[
                    ...snapshot.account.email === undefined ? [] : [{ label: '邮箱', value: snapshot.account.email }],
                    ...snapshot.account.name === undefined ? [] : [{ label: '姓名', value: snapshot.account.name }],
                    ...snapshot.account.subscriptionType === undefined
                      ? []
                      : [{ label: '订阅', value: snapshot.account.subscriptionType }],
                    ...snapshot.account.organizationName === undefined
                      ? []
                      : [{ label: '组织', value: snapshot.account.organizationName }],
                    ...snapshot.account.userId === undefined
                      ? []
                      : [{ label: '账户 ID', value: snapshot.account.userId, code: true }]
                  ]}
                />
                <Row gap="sm" align="center">
                  <Button size="sm" variant="ghost" icon="terminal" onPress={() => set(signOutHelp, true)}>
                    退出登录
                  </Button>
                </Row>
                {showSignOut ? (
                  <Callout tone="warning" title="如何退出登录" icon="terminal">
                    <Stack gap="sm">
                      <Text>
                        在终端运行 qodercli，进入会话后输入 <Code>/logout</Code> 并回车。
                        退出后本面板和 Orca 聊天里的 Qoder 模型都会不可用，直到重新登录。
                      </Text>
                      <Row gap="sm">
                        <Button size="sm" onPress={() => { set(signOutHelp, false); void refreshAll(true) }}>
                          我已退出，刷新状态
                        </Button>
                        <Button size="sm" variant="ghost" onPress={() => set(signOutHelp, false)}>关闭</Button>
                      </Row>
                    </Stack>
                  </Callout>
                ) : null}
              </Stack>
            </Card>
          ) : null}

          {snapshot.quotas.length > 0 ? (
            <Card title="配额" description="来自 qodercli 的账户额度读数。">
              <Stack gap="md">
                {snapshot.quotas.map((window) => (
                  <Stack gap="xs" key={window.id}>
                    <Row justify="between" align="center">
                      <Text weight="medium">{quotaLabel(window)}</Text>
                      <Text muted size="sm">{quotaFigures(window)}</Text>
                    </Row>
                    {window.remainingPercent === undefined
                      ? null
                      : <Progress label={quotaLabel(window)} labelHidden value={window.remainingPercent} />}
                    {window.resetsAt === undefined
                      ? null
                      : (
                        <Text muted size="xs">
                          重置于 <RelativeTime at={window.resetsAt * 1000} format="long" />
                        </Text>
                      )}
                  </Stack>
                ))}
              </Stack>
            </Card>
          ) : null}

          <Card title="可用模型" description="当前订阅在 Qoder CLI 中可用的官方模型。">
            {modelBusy && modelState === null ? <Spinner label="正在读取模型目录…" /> : null}
            {modelState?.error !== undefined ? (
              <Callout tone="warning" title="模型目录读取失败" icon="warning">
                {modelState.error}
              </Callout>
            ) : null}
            {modelState !== null ? (
              <Table
                label="Qoder 模型"
                columns={[
                  { key: 'name', label: '模型', minWidth: 'sm' },
                  { key: 'id', label: 'ID', minWidth: 'sm' },
                  { key: 'price', label: '倍率', align: 'end', width: 'xs' }
                ]}
                rows={modelRows}
                emptyText="当前账户没有返回可用模型"
              />
            ) : null}
          </Card>

          <Text muted size="xs">
            CLI：<Code>{snapshot.cli.path}</Code>
            {snapshot.cli.version === undefined ? '' : `（${snapshot.cli.version}）`}
            {' · '}更新于 <RelativeTime at={snapshot.at} format="short" />
          </Text>
        </>
      ) : null}
    </Stack>
  )
}
