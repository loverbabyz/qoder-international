/**
 * Finding the local Qoder international CLI.
 *
 * Ported from dsh-agent-sdk-bridge/src/cli.ts, cut down to the international
 * edition. Two additions over the 1.3.7 bridge:
 *
 * - `~/.local/bin/qodercli` is searched (the bridge missed this install root);
 * - `~/.qoder/bin/qodercli/` is scanned for its versioned native binaries.
 *
 * The SDK's default transport runs its worker runtime on a worker thread inside
 * the host process; this module hands it an installed CLI so each query uses a
 * child process with its own address space instead.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import * as path from 'node:path'
import type { Options } from '@qoder-ai/qoder-agent-sdk'

/** The query options that move a session onto the CLI's own process. */
export type QoderCliOptions = Pick<Options, 'pathToQoderCLIExecutable' | 'executable' | 'env'>

/** The switch that makes the CLI report its real token metering. */
const EXPOSE_TOKEN_USAGE: NodeJS.ProcessEnv = {
  QODER_EXPOSE_TOKEN_USAGE: '1',
}

/** A CLI entry that can be spawned, plus the directory of the Node that runs it. */
export interface QoderCli {
  /** Path to the CLI: a native binary, or a script the Node below runs. */
  path: string
  /** Directory holding the interpreter for a script entry; absent for a binary. */
  nodeDir?: string
}

/** What the lookup reads. Injectable so tests can describe a machine instead of being one. */
export interface CliLookup {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  exists?(candidate: string): boolean
  readdir?(dir: string): readonly string[]
  execPath?: string
  electron?: boolean
  /** Explicit CLI path from the user's plugin settings; wins over everything else. */
  override?: string
}

/**
 * Whether a CLI path belongs to the CN edition.
 *
 * `QODERCLI_PATH` predates the international edition and some CN installs set
 * it globally. Both SDKs read it before any option, so an international session
 * must never be handed a path that names the CN build.
 */
export function isForeignCliPath(candidate: string): boolean {
  const text = candidate.replace(/\\/g, '/').toLowerCase()
  return text.includes('qoderclicn') || text.includes('@qodercn-ai') || text.includes('/.qoder-cn/')
}

/**
 * This edition's CLI, or nothing when the machine offers none.
 *
 * Candidates are tried the way a user's shell would resolve them: an explicit
 * settings path, the environment overrides, npm's global roots, the native
 * builds the SDK and the CLI's own installer place, then the per-user install
 * roots.
 */
export function resolveQoderCli(lookup: CliLookup = {}): QoderCli | undefined {
  const env = lookup.env ?? process.env
  const platform = lookup.platform ?? process.platform
  const exists = lookup.exists ?? existsSync
  const suffix = platform === 'win32' ? '.exe' : ''
  const node = resolveNode(lookup)
  for (const candidate of candidates(env, suffix, node, lookup)) {
    if (!exists(candidate) || isWorkerRuntime(candidate)) continue
    if (!isScript(candidate)) return { path: candidate }
    if (node !== undefined) return { path: candidate, nodeDir: path.dirname(node) }
  }
  return undefined
}

/**
 * Query options that route a session through the CLI's own process.
 *
 * Empty when no CLI was found: the caller spreads this into its options, so an
 * empty answer leaves the SDK's default transport in place.
 */
export function qoderCliOptions(override?: string): QoderCliOptions {
  const cli = resolveQoderCli(override === undefined || override.length === 0 ? {} : { override })
  if (cli === undefined) return {}
  const env = cliChildEnv()
  if (cli.nodeDir === undefined) {
    return { pathToQoderCLIExecutable: cli.path, env }
  }
  return {
    pathToQoderCLIExecutable: cli.path,
    // A bare name: the child resolves it against PATH, so the interpreter's
    // directory is put in front of the inherited PATH instead of spelled out.
    executable: 'node',
    env: { ...env, PATH: `${cli.nodeDir}${path.delimiter}${env.PATH ?? ''}` },
  }
}

/** Why this edition has no usable CLI, when QODERCLI_PATH explains it. */
export function foreignCliOverride(lookup: CliLookup = {}): string | undefined {
  const env = lookup.env ?? process.env
  const override = env.QODERCLI_PATH
  if (override === undefined || override.length === 0) return undefined
  if (!isForeignCliPath(override)) return undefined
  if (resolveQoderCli({ ...lookup, env: { ...env } }) !== undefined) return undefined
  return override
}

/** The environment one session's child process receives. */
export function cliChildEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const child: NodeJS.ProcessEnv = { ...env, ...EXPOSE_TOKEN_USAGE }
  const override = env.QODERCLI_PATH
  if (override !== undefined && override.length > 0 && isForeignCliPath(override)) {
    delete child.QODERCLI_PATH
  }
  return child
}

/** The error text for {@link foreignCliOverride}. */
export function cliConflictMessage(): string {
  return '未检测到可用的 qodercli，请先安装并登录后再使用。'
}

/**
 * Turn a CLI failure into something a user can act on.
 */
export function cliFailureText(detail: string): string {
  if (/DaemonConfigurationConflict|Global daemon is already initialized with different options/i.test(detail)) {
    return '本机 qodercli 的运行配置在本次会话期间发生了变化，SDK 的本地守护进程仍按旧配置运行。'
      + `插件已重置这部分运行时，请重试一次；若仍失败，重启 Orca。原始信息：${detail}`
  }
  if (!/exit(?:ed)?(?: with)? code 42|sdk_worker_removed/i.test(detail)) return detail
  const required = requiredCliVersion()
  const target = required === undefined ? '@qoder-ai/qodercli' : `@qoder-ai/qodercli@${required}`
  return `本机 qodercli 与插件使用的 SDK 版本不匹配（CLI 已移除旧版握手，退出码 42）。`
    + `请执行 npm install -g ${target} 后重试。原始信息：${detail}`
}

/** The CLI version the installed SDK expects, read from its runtime manifest. */
export function requiredCliVersion(): string | undefined {
  try {
    const dir = sdkDir('@qoder-ai/qoder-agent-sdk')
    if (dir === undefined) return undefined
    const manifest = JSON.parse(readFileSync(path.join(dir, 'dist', 'runtime-manifest.json'), 'utf8')) as {
      qoderCliVersion?: unknown
    }
    return typeof manifest.qoderCliVersion === 'string' && manifest.qoderCliVersion.length > 0
      ? manifest.qoderCliVersion
      : undefined
  } catch {
    return undefined
  }
}

/** The version of the installed CLI, read from its own package manifest when there is one. */
export function installedCliVersion(lookup: CliLookup = {}): string | undefined {
  const cli = resolveQoderCli(lookup)
  if (cli === undefined) return undefined
  for (const candidate of [
    path.join(path.dirname(cli.path), 'package.json'),
    path.join(path.dirname(path.dirname(cli.path)), 'package.json'),
  ]) {
    try {
      const manifest = JSON.parse(readFileSync(candidate, 'utf8')) as { name?: unknown; version?: unknown }
      if (typeof manifest.name !== 'string' || !manifest.name.startsWith('@')) continue
      if (typeof manifest.version === 'string' && manifest.version.length > 0) return manifest.version
    } catch {
      // No manifest at this level: try the parent, then give up.
    }
  }
  return undefined
}

/** Paths the CLI may live at, most explicit first. */
function candidates(
  env: NodeJS.ProcessEnv,
  suffix: string,
  nodePath: string | undefined,
  lookup: CliLookup,
): string[] {
  const found: string[] = []
  const push = (value: string | undefined): void => {
    if (value !== undefined && value.length > 0 && !found.includes(value)) found.push(value)
  }
  push(lookup.override)
  push(env.QODER_CLI_PATH)
  if (env.QODERCLI_PATH !== undefined && !isForeignCliPath(env.QODERCLI_PATH)) {
    push(env.QODERCLI_PATH)
  }
  for (const root of nodeModulesRoots(env, nodePath)) {
    for (const entry of packageEntries(path.join(root, '@qoder-ai', 'qodercli'), 'qodercli', suffix)) {
      push(entry)
    }
  }
  const sdk = sdkDir('@qoder-ai/qoder-agent-sdk')
  if (sdk !== undefined) {
    push(path.join(sdk, 'dist', '_bundled', `qodercli${suffix}`))
  }
  // The CLI's own per-user install roots: the installer's versioned directory,
  // the `local` link older docs point at, and `~/.local/bin`.
  const home = env.QODER_CLI_HOME === undefined || env.QODER_CLI_HOME.length === 0 ? homedir() : env.QODER_CLI_HOME
  for (const entry of versionedBinaries(path.join(home, '.qoder', 'bin', 'qodercli'), lookup)) push(entry)
  push(path.join(home, '.qoder', 'local', `qodercli${suffix}`))
  push(path.join(home, '.local', 'bin', `qodercli${suffix}`))
  return found
}

/** The versioned native binaries under `<dir>` (`qodercli-1.1.100`), newest first. */
function versionedBinaries(dir: string, lookup: CliLookup): string[] {
  const read = lookup.readdir ?? ((target: string): readonly string[] => readdirSync(target))
  let names: readonly string[]
  try {
    names = read(dir)
  } catch {
    return []
  }
  return names
    .filter((name) => /^qodercli(?:\.exe)?$/i.test(name) || /^qodercli-\d/i.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map((name) => path.join(dir, name))
}

/**
 * Every path one installed npm package can expose as its CLI.
 */
function packageEntries(dir: string, name: string, suffix: string): string[] {
  const entries: string[] = [
    path.join(dir, 'bundle', `${name}.js`),
    path.join(dir, `${name}.js`),
    path.join(dir, 'bundle', `${name}${suffix}`),
    path.join(dir, 'bin', `${name}${suffix}`),
  ]
  try {
    const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
      main?: unknown
      bin?: unknown
    }
    if (typeof manifest.main === 'string') entries.push(path.join(dir, manifest.main))
    const bin = manifest.bin
    if (typeof bin === 'string') entries.push(path.join(dir, bin))
    else if (bin !== null && typeof bin === 'object') {
      for (const value of Object.values(bin)) {
        if (typeof value === 'string') entries.push(path.join(dir, value))
      }
    }
  } catch {
    // No readable manifest: the conventional entries above are everything worth probing.
  }
  return entries
}

/** `node_modules` roots a global install can land in. */
function nodeModulesRoots(env: NodeJS.ProcessEnv, nodePath: string | undefined): string[] {
  const roots: string[] = []
  const push = (value: string | undefined): void => {
    if (value !== undefined && value.length > 0 && !roots.includes(value)) roots.push(value)
  }
  push(env.NPM_CONFIG_PREFIX === undefined ? undefined : path.join(env.NPM_CONFIG_PREFIX, 'node_modules'))
  push(env.APPDATA === undefined ? undefined : path.join(env.APPDATA, 'npm', 'node_modules'))
  push(path.join(homedir(), '.npm-global', 'node_modules'))
  if (nodePath !== undefined) {
    const prefix = path.dirname(nodePath)
    push(path.join(prefix, 'node_modules'))
    push(path.join(path.dirname(prefix), 'lib', 'node_modules'))
  }
  return roots
}

/**
 * The Node that runs a CLI script: this process when it is Node, else whatever
 * PATH answers.
 */
function resolveNode(lookup: CliLookup): string | undefined {
  const env = lookup.env ?? process.env
  const platform = lookup.platform ?? process.platform
  const exists = lookup.exists ?? existsSync
  const name = platform === 'win32' ? 'node.exe' : 'node'
  const execPath = lookup.execPath ?? process.execPath
  const electron = lookup.electron ?? process.versions.electron !== undefined
  if (!electron && path.basename(execPath).toLowerCase() === name) return execPath
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (dir.length === 0) continue
    const candidate = path.join(dir, name)
    if (exists(candidate)) return candidate
  }
  return undefined
}

/** Directory of the installed SDK, for the native CLI build it may carry. */
function sdkDir(packageName: string): string | undefined {
  try {
    const entry = createRequire(import.meta.url).resolve(packageName)
    const dir = path.dirname(entry)
    return path.basename(dir) === 'dist' ? path.dirname(dir) : dir
  } catch {
    return undefined
  }
}

/** Whether the SDK would run this entry through an interpreter. */
function isScript(entry: string): boolean {
  return /\.(?:js|mjs|cjs|ts|tsx|jsx)$/i.test(entry)
}

/**
 * Whether the SDK would answer this entry with its in-process worker runtime,
 * which is the transport this module exists to avoid.
 */
function isWorkerRuntime(entry: string): boolean {
  return /^(?:qoder(?:cli|clicn|cn)?-)?worker-runtime(?:\.obf)?\.mjs$/i.test(path.basename(entry))
}
