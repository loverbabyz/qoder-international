# Notice / 致谢与出处

本插件以 [MIT](./LICENSE) 许可发布。

## 上游项目

本插件是 **dsh-agent-sdk-bridge**（作者 k1-h2，版本 1.3.7，MIT）的衍生移植，移除了 DSH 专有的 LLM 适配器部分，
改写到 Orca 的插件 API。dsh-agent-sdk-bridge 本身衍生自
[JiamingZang/dsh-llm-qodersdk](https://github.com/JiamingZang/dsh-llm-qodersdk)
（npm 包 `@jiamingzang/dsh-llm-qoder`，MIT）。

上游 MIT 许可原文的逐字副本保留在 [`LICENSE.original`](./LICENSE.original)。
MIT 允许使用、复制、修改、合并、发布、分发和销售副本，条件是保留版权声明与许可声明。本仓库据此：

- 保留上游许可文本与版权声明；
- 在此基础上以 MIT 继续发布本衍生作品。

## 相对上游的主要改动

1. 改为 Orca 插件：`trusted-worker` worker、右侧边栏面板、状态栏配额项、设置与刷新命令。
2. 只保留 Qoder 国际版的账户、配额与模型目录逻辑，未移植 DSH 的 LLM 适配器与会话层。
3. 将运行所需的最小依赖集合 vendored 到 `node_modules/`，无需 `npm install`。
4. 新增 `qoderclicn` 适配器脚本，用 Orca 的 qoder-cn 原生聊天入口运行 Qoder 国际版 CLI。
5. 清理对 DSH 专有 API 的引用与个人路径，补齐可分发说明。

## 第三方依赖

`node_modules/` 中的包（包括 `@qoder-ai/qoder-agent-sdk`、`@modelcontextprotocol/sdk`、`zod`、`ajv` 等）
各自保留原包的 LICENSE 与版权声明，按其自身许可条款使用与分发。

## 商标与免责声明

Qoder、Qoder CN、DeepSeek、DeepSeek Harness 等名称与商标归各自权利人所有，此处仅作兼容性描述。
本项目是非官方社区适配器，与 Qoder、DeepSeek 官方无关联。

本插件通过官方 Agent SDK 复用本机 `qodercli` 的登录态，不逆向协议、不伪造客户端身份。
使用以订阅额度驱动第三方宿主是否符合你的 Qoder 服务条款，由使用者自行判断，风险自负。
