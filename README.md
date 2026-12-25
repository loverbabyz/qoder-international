# Qoder 国际版（Orca 插件）

把 DSH 插件 **dsh-agent-sdk-bridge**（v1.3.7，作者 k1-h2）的 Qoder 国际版账户能力移植到 Orca：
在右侧边栏增加「Qoder 国际版」面板，在状态栏显示剩余额度，并通过插件设置选择 qodercli 路径与刷新间隔。
本插件也提供一个用户级适配器，让 Qoder 模型出现在 Orca 聊天的模型切换框中。

Orca 的原生「AI 提供商账户 → AI 账户」页只硬编码了 Claude / Codex 等内置提供商，插件贡献点里没有
account provider 类型。因此本插件以**独立的侧边栏面板 + 状态栏项**提供账户/配额体验，不改动 Orca 本体。

## 功能

- **账户**：邮箱、姓名、订阅类型（如 Enterprise）、组织名称、账户 ID。
- **配额**：套餐额度（plan）、加量包（addon）、组织资源包（org）的剩余/总量/百分比与重置时间。
- **模型目录**：当前订阅可用的官方模型（自动过滤 BYOK / custom 模型），含倍率（priceFactor）。
- **状态栏**：「Qoder 75%」这类文本，按剩余百分比变色；点击等同「Qoder 国际版：刷新账户与配额」命令。
- **后台刷新**：worker 常驻（`main` + `statusBarItems`），按设置中的间隔轮询并更新状态栏/面板。
- **CLI 路径**：默认自动探测，也可在「设置 → 插件 → Qoder 国际版」中显式指定。
- **登录**：未登录时面板显示「登录」按钮，由 worker 启动 `qodercli login` 并显示授权链接（可一键在浏览器打开、可取消）；登录成功后自动刷新账户、配额与模型。
- **聊天模型切换框**：通过 `qoderclicn` 适配器，Orca 聊天中可使用 Qoder 的 16 个模型（见下）。

## 环境要求

- Orca `>= 1.4.248`（在 Orca 1.4.320 与 1.4.321、macOS arm64 上验证）。
- 已安装 Qoder 国际版 CLI：未登录时可直接在面板点「登录」完成浏览器授权（等价于终端运行 `qodercli login`），登录态保存在 `~/.qoder`。
- 插件是 `trusted-worker`，需要用户在 Orca 中批准指纹；它会在独立 Node 进程中运行。
- 运行时依赖已随插件 vendored，无需 `npm install`。本机 qodercli 是原生二进制时不需要 Node；
  如果探测器找到的是 `.js` 脚本入口，则需要 PATH 中有 `node`。

## 安装到其它设备

### 从 GitHub 安装（推荐）

```sh
ORCA=/Applications/Orca.app/Contents/Resources/bin/orca
"$ORCA" plugin install loverbabyz/qoder-international --json
```

Orca 会安装最新的 `vX.Y.Z` 版本标签（当前为 `v0.3.0`；没有标签时取默认分支），并固定到具体提交。
插件包含 `trusted-worker`，第一次会返回 `approval_required` 和一个 `approveFlag`。确认权限后，带上该指纹再执行一次：

```sh
"$ORCA" plugin install loverbabyz/qoder-international --json --approve <fingerprint>
```

确认安装后，从 `plugin list` 找到插件 key（Git 安装通常为 `loverbabyz.qoder-international`），再打开面板：

```sh
"$ORCA" plugin list --json
"$ORCA" plugin open <pluginKey> --panel qoder-international
```

### 从文件夹或 zip 安装

1. 将 `qoder-international/` 目录（或解压 `qoder-international-0.3.0.zip` 得到的目录）复制到 Orca 可读取的位置。
   在 macOS 上可放在 `~/Developer/` 等目录；若放在 `~/Documents`、`~/Desktop`、`~/Downloads`，
   需先在系统设置 → 隐私与安全性 → 文件与文件夹中给 Orca 开启相应访问权限。
2. 用 Orca CLI 从目录安装：

   ```sh
   "$ORCA" plugin install /path/to/qoder-international --json
   "$ORCA" plugin install /path/to/qoder-international --json --approve <fingerprint>
   ```

   文件夹安装的插件 key 通常为 `local.qoder-international`。

### 启用聊天模型切换（可选）

适配器需要写入 `~/.local/bin/qoderclicn`。Git 安装不会保留便于访问的脚本目录，可以克隆仓库或用 Release 中的 zip：

```sh
git clone https://github.com/loverbabyz/qoder-international.git
./qoder-international/scripts/enable-qoder-model-switcher.sh
"$ORCA" agent installed --json    # 应出现 qoder-cn / Qoder CLI China
```

在 Orca 中新建聊天并选择 **Qoder CLI China**，输入框的「模型」选择器即显示 Qoder 模型。
停用适配器：`./qoder-international/scripts/disable-qoder-model-switcher.sh`。

### 卸载

先运行停用脚本移除聊天适配器（如已启用），再卸载插件：

```sh
"$ORCA" plugin uninstall <pluginKey>
```

插件 key 以 `plugin list --json` 的输出为准。

## 配置在哪里

| 事项 | 位置 |
| --- | --- |
| 登录 / 切换 Qoder 账号 | 面板「登录」按钮（启动 `qodercli login`，在浏览器完成授权）；也可在终端运行 `qodercli login`，登录态保存在 `~/.qoder` |
| 退出登录 | 终端运行 `qodercli`，在会话中输入 `/logout`；面板「退出登录」按钮只显示这一指引（CLI 没有独立的退出命令） |
| 账户与配额查看 | 右侧边栏的仪表盘图标 **Qoder 国际版**（插件面板） |
| qodercli 路径、刷新间隔 | Orca **设置 → 插件 → Qoder 国际版** |
| 在聊天中使用 Qoder 模型 | Orca **设置 → 智能体 → Qoder CLI China**（由 `qoderclicn` 适配器提供） |

原生 **设置 → AI 提供商账户 → AI 账户** 不会出现 Qoder。该页的来源写死在 Orca 本地账户接口中，
插件无法向它添加条目。需要修改 Orca 宿主/渲染层代码才能做到，这不属于插件 API 能力范围，也会随 Orca 升级失效。

## 聊天模型切换框的工作原理

Orca 1.4.320 的原生聊天（ACP）只给 `qoder-cn` 智能体做了接入，国际版 `qoder` 只有终端入口；
插件贡献点也没有模型提供商扩展位。本插件提供用户级适配器 `~/.local/bin/qoderclicn`，转发到已登录的
国际版 `qodercli`：

```text
Orca 聊天 → qoder-cn 智能体 → qoderclicn 适配器 → qodercli 国际版（--acp）
qodercli 国际版 → ACP models.availableModels → Orca 模型切换框
```

已验证的行为（Orca 1.4.320、qodercli 1.1.100）：

- `qodercli --acp` 可启动，ACP `session/new` 返回 16 个模型（`auto`、`fast`、`qmodel_latest` 等真实 ID）。
- Orca 中新建 qoder-cn 聊天后，输入框模型选择器显示 **Auto (default), Qoder CLI 中国版**。
- 向该聊天发送「只回复 OK，不要调用任何工具。」收到回复 `OK`。

注意：

- 界面名称显示为 **Qoder CLI China / Qoder CLI 中国版**；实际使用的是国际版 qodercli、账号、额度与模型。
  国际版 `Qoder CLI` 智能体本身仍是终端模式，不能提供聊天的模型切换框。
- 该适配器依赖 Orca 对 qoder-cn 的 ACP 接入方式；Orca 升级后若行为变化，重新运行启用脚本验证即可。
- 如果以后安装了真正的 `qoderclicn`，会与适配器冲突；先运行停用脚本。

## 移植自 bridge 的部分

| bridge 模块 | 本插件文件 | 说明 |
| --- | --- | --- |
| `cli.ts` | `src/cli.ts` | CLI 探测、`QODERCLI_PATH` 清理、退出码 42 等报错改写；新增 `~/.local/bin/qodercli` 与 `~/.qoder/bin/qodercli/` 版本化二进制的探测 |
| `sdk.ts` | `src/sdk.ts` | 单例 SDK 加载、守护进程配置冻结 / `shutdownDaemon()` 重置、冲突重试 |
| `usage.ts` | `src/usage.ts` | `getUsageInfo()` / `accountInfo()` 读取，60s 缓存、20s 超时、空结果时重置守护进程重试 |
| `models.ts` | `src/models.ts` | `getAvailableModels()` 读取，先 `accountInfo()` 再带 uid 查询，`cache`/`live` 回退，5 分钟缓存 |
| `quota.ts` | `src/quota.ts` | 三种配额桶归一化、百分比计算、模型摘要映射 |
| — | `src/service.ts`, `src/worker.ts` | Orca 侧胶水：请求处理、命令、状态栏、设置变更、轮询 |
| bridge 的 LLM 适配器/会话层 | 未移植 | Orca 原生可启动 qoder / qoder-cn 终端智能体；聊天模型切换框改用 qoder-cn ACP 接入（见上） |

## 依赖与打包

`node_modules/` 内随插件 vendored 了运行时所需的最小依赖集合（约 14 MB，1695 个文件）：

- `@qoder-ai/qoder-agent-sdk`（去掉 59 MB 的 `dist/_worker`，显式传入 CLI 后走子进程传输）
- `@modelcontextprotocol/sdk`（仅 `dist/esm`）及运行时依赖
- `zod`、`zod-to-json-schema`、`ajv`、`ajv-formats`、`fast-deep-equal`、`fast-uri`、`json-schema-traverse`、`require-from-string`
- `.d.ts` 类型声明和 `@types/node`、`undici-types` 等仅用于本地 `tsc` 类型检查

这样在其它设备上无需额外 `npm install`。若 Orca 的插件安装大小或文件数限制拒绝该包，可在本地删去
`node_modules/@types`、`node_modules/undici-types`、`node_modules/json-schema-typed` 及各包的 `.d.ts` 后再安装
（仅影响类型检查，不影响运行）。

## 开发与验证

```sh
ORCA=/Applications/Orca.app/Contents/Resources/bin/orca
$ORCA plugin validate .          # manifest / 贡献点校验
$ORCA plugin test .              # 17 个单元与面板测试
$ORCA plugin check .             # 面板场景渲染
$ORCA plugin types .             # 生成 .orca/types 供 tsc 使用
$ORCA plugin shot <pluginKey> --panel qoder-international
```

`tsc -p .` 需要 Node 类型与 `@types/node`；本仓库已带。

`orca plugin check` 要在 PATH 放一个 Node 22 再跑（例如 `nvm use 22`）。在 Node 26.7.0 或 PATH 无 node（回退到 Orca 内置 Node）时，
面板子进程会以 `exited with code null` 退出且没有文件行号；同一份面板代码在 Node 22.22.1 下三个场景全部通过，真实 Orca 窗口也渲染正常。

开发模式（`plugin dev load`）从本仓库目录冷加载 Qoder SDK 很慢：重载后的第一个面板请求可能超过 60 秒而超时，稳定后同一请求约 5 秒。
SDK 本身只有 714 KB，Bun 首次导入约 4.5 秒，延迟来自本机对该目录的冷读取，不是请求逻辑；正式插件从安装目录加载，日常轮询没有出现该延迟。

已验证的结果（2026-12-25 在 Orca 1.4.321 复验；标注 12-24 的行沿用上次结果）：

| 检查 | 结果 |
| --- | --- |
| `orca plugin validate` | 通过 |
| `orca plugin test` | 17 个测试通过 |
| `orca plugin check` | Node 22 下已登录 / 未装 CLI / 未登录 3 个场景无问题 |
| 面板内登录 | 开发插件中点「登录」→ 浏览器授权 → 面板自动显示账户、组织资源包与模型，无需打开终端 |
| 账户变更后刷新 | 「我已退出，刷新状态」先停掉 SDK 守护进程再重读；已登录状态下实测约 5 秒。真实退出登录后的刷新未实测（会让账号登出） |
| 真实 Orca 窗口 | 12-24：`orca plugin shot loverbabyz.qoder-international --panel qoder-international` 无错误，显示账户、组织资源包与模型列表 |
| `tsc -p .` | 12-24：无类型错误 |
| 真实 qodercli 冒烟 | qodercli 1.2.5；账户与组织资源包 654 / 8000 credits；16 个官方模型 |
| qoder-cn 原生聊天 | 12-24：ACP 会话创建成功；模型切换框显示 Auto (default), Qoder CLI 中国版；回复 OK |

## 已知边界

- 第一版只覆盖 **Qoder 国际版**；国内版、CodeBuddy、MiniMax Code 未移植。
- **退出登录**没有按钮可直接执行：CLI 没有独立的退出命令，只能在 `qodercli` 会话中输入 `/logout`；面板「退出登录」按钮显示这一指引，退出后点「我已退出，刷新状态」即可回到登录入口。登录可在面板内完成。
- 未接入 Orca 原生「AI 提供商账户 → AI 账户」页（无插件扩展点）。
- bridge 的「一键配置」安装脚本未移植。
- 聊天模型切换框依赖 qoder-cn 智能体及 `qoderclicn` 适配器；适配器脚本为 POSIX shell（macOS/Linux）。
- 状态栏已在真实窗口显示；长时间后台轮询未持续观察。

## 许可与致谢

本插件是 **dsh-agent-sdk-bridge**（k1-h2，v1.3.7，MIT）的衍生移植；后者又衍生自
[JiamingZang/dsh-llm-qodersdk](https://github.com/JiamingZang/dsh-llm-qodersdk)（MIT）。
上游 MIT 许可原文保留在 `LICENSE` 与 `LICENSE.original`，出处与改动说明见 `NOTICE.md`。
`node_modules/` 中的第三方包各自带有自己的 LICENSE。

Qoder、Qoder CN、DeepSeek、DeepSeek Harness 等名称与商标归各自权利人所有，此处仅作兼容性描述。
本项目是非官方社区适配器，与 Qoder、DeepSeek 官方无关；使用风险自负。
