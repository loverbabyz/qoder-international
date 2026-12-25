/**
 * Sign-in through the CLI's own `login` command.
 *
 * `qodercli login` prints an authorization link, waits for the browser and
 * exits 0 once the account is signed in; the SDK offers no sign-in of its own.
 * The link is read as it arrives so the panel can offer it while the browser
 * is still waiting. There is no such command for signing out: the CLI only
 * offers `/logout` inside an interactive session, so the panel describes that
 * instead of driving it.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { cliChildEnv, type QoderCli } from './cli'
import type { LoginResult } from './protocol'

/** How long the CLI may take to print its authorization link. */
export const LINK_TIMEOUT_MS = 20_000
/** How long the browser may take to finish the sign-in. */
export const LOGIN_TIMEOUT_MS = 10 * 60_000
/** Output kept for the final message; the link arrives well within it. */
const MAX_OUTPUT_CHARS = 8_192

type StopReason = 'cancelled' | 'timed out' | 'no link'

/** One sign-in attempt. */
export interface LoginAttempt {
  /** The authorization link once the CLI printed it; null when it ended first. */
  link: Promise<string | null>
  /** How the attempt ended. */
  done: Promise<LoginResult>
}

/** The result of an attempt the plugin stopped itself. */
function stopped(reason: StopReason): LoginResult {
  if (reason === 'cancelled') return { ok: false, message: '已取消登录。' }
  if (reason === 'timed out') return { ok: false, message: '等待浏览器授权超时，请重新登录。' }
  return { ok: false, message: 'qodercli 没有返回登录链接。' }
}

/** The result of a CLI that exited on its own, read from what it printed. */
function exited(code: number | null, signal: NodeJS.Signals | null, output: string): LoginResult {
  if (code === 0) {
    const already = /Already logged in as ([^\n]*)\./.exec(output)
    if (already !== null) return { ok: true, message: `已登录：${already[1]}` }
    const welcome = /Login successful! Welcome, ([^\n]*)/.exec(output)
    const who = welcome?.[1].replace(/\.$/, '')
    return who === undefined ? { ok: true, message: '登录成功。' } : { ok: true, message: `登录成功：${who}` }
  }
  const failure = /Login failed:\s*([^\n]*)/.exec(output)
  if (failure !== null) return { ok: false, message: `登录失败：${failure[1]}` }
  const how = code === null ? `被信号 ${String(signal)} 终止` : `退出码 ${code}`
  return { ok: false, message: `登录失败（qodercli ${how}）。` }
}

/** Runs one `qodercli login` at a time. */
export class QoderLogin {
  private attempt: LoginAttempt | undefined
  private running: { child: ChildProcess; abort: (reason: StopReason) => void } | undefined

  /** Start the CLI, or return the attempt already in progress. */
  start(cli: QoderCli): LoginAttempt {
    return this.attempt ?? this.launch(cli)
  }

  /** End the attempt in progress; false when none is running. */
  cancel(): boolean {
    if (this.running === undefined) return false
    this.running.abort('cancelled')
    return true
  }

  private launch(cli: QoderCli): LoginAttempt {
    const env = cliChildEnv()
    // A script-style CLI finds its interpreter the way the SDK's child does.
    if (cli.nodeDir !== undefined) env.PATH = `${cli.nodeDir}${path.delimiter}${env.PATH ?? ''}`
    const child = spawn(cli.path, ['login'], { stdio: ['ignore', 'pipe', 'pipe'], env })
    let output = ''
    let url: string | null = null
    let linkTimer: ReturnType<typeof setTimeout> | undefined
    let loginTimer: ReturnType<typeof setTimeout> | undefined
    let giveLink: (url: string | null) => void = () => {}
    let finish: (result: LoginResult) => void = () => {}
    const link = new Promise<string | null>((resolve) => { giveLink = resolve })
    const done = new Promise<LoginResult>((resolve) => { finish = resolve })
    const abort = (reason: StopReason): void => {
      clearTimeout(linkTimer)
      clearTimeout(loginTimer)
      child.kill()
      giveLink(url)
      finish(stopped(reason))
    }
    const read = (chunk: Buffer): void => {
      output = (output + chunk.toString('utf8')).slice(-MAX_OUTPUT_CHARS)
      if (url !== null) return
      const match = /https:\/\/[^\s"'<>]+/.exec(output)
      if (match === null) return
      url = match[0]
      giveLink(url)
    }
    child.stdout?.on('data', read)
    child.stderr?.on('data', read)
    linkTimer = setTimeout(() => { if (url === null) abort('no link') }, LINK_TIMEOUT_MS)
    loginTimer = setTimeout(() => abort('timed out'), LOGIN_TIMEOUT_MS)
    child.once('error', (error) => {
      clearTimeout(linkTimer)
      clearTimeout(loginTimer)
      giveLink(null)
      finish({ ok: false, message: `无法启动 qodercli：${error.message}` })
    })
    child.once('close', (code, signal) => {
      clearTimeout(linkTimer)
      clearTimeout(loginTimer)
      giveLink(url)
      finish(exited(code, signal, output))
    })
    const attempt = { link, done }
    this.attempt = attempt
    this.running = { child, abort }
    const clear = (): void => {
      if (this.attempt === attempt) this.attempt = undefined
      this.running = undefined
    }
    void done.then(clear, clear)
    return attempt
  }
}
