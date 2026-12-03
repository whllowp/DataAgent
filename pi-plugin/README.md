# @local/dataagent-pi

DataAgent 的 **Pi 插件**——对应 DSH 里的 `@local/dataagent-dsh` 插件（`dsh-plugin/`）。它把 DataAgent 云边一体化 SQL 平台的整套工具以 MCP 方式接入 [Pi](https://github.com/earendil-works/pi)。

## 做什么

- 注册 MCP stdio 服务 `dataagent`，把 `mcp-server/server.js` 的 71 个工具暴露为 `mcp__dataagent__*`：NL2SQL、SQL 执行/优化/改写、知识库、语义层/本体、血缘、RSI 演进、查询治理（排队/杀会话/风险拦截）、数据导出、长期知识库累积、决策模型等。
- 注册 `/dataagent` 命令，检查 DataAgent 后端健康状态。

## 安装

在 Pi 仓库内（或任意目录），二选一：

```bash
# 一次性加载（不写入 settings）
pi -e ./pi-plugin

# 持久安装（本地路径，不拷贝，直接按原路径加载）
pi install ./pi-plugin
```

安装后启动 `pi`，服务在会话启动时自动连接；用 `/mcp` 查看 `dataagent` 的连接状态与工具数，用 `/dataagent` 查看后端健康。

## 配置

插件读取以下环境变量（都有合理默认值，可省略）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DATAAGENT_MCP_SERVER` | `../mcp-server/server.js`（相对插件位置解析） | MCP server 脚本绝对路径 |
| `DATAAGENT_URL` | `http://127.0.0.1:8080` | DataAgent 云端 base URL |
| `DATAAGENT_TOKEN` | `dataagent-dev-token` | `X-API-Key` 令牌（对应后端 `dataagent.security.api-token`） |
| `DATAAGENT_USER` | `pi-agent` | `X-User-Id` |

> 默认的 MCP server 路径通过 `import.meta.url` 相对解析为 `dataagent/pi-plugin/../../mcp-server/server.js`，即插件与 `mcp-server/` 同属 DataAgent 仓库时开箱即用；若单独拷贝插件，请设 `DATAAGENT_MCP_SERVER` 指向绝对路径。

## 工具暴露（exposure）

默认 `exposure: "codemode"`（对齐 mcp.md 对通用 MCP 服务的建议）：工具可被 codemode 脚本调用，也可经 `tool_search` 发现，但不会 71 个全部直接声明给模型。

如需让模型直接看到（适合高频少量工具），在 `extensions/index.ts` 里改成：

```ts
exposure: "deferred",
toolExposure: {
	"execute_sql": "direct",
	"sql_optimize": "direct",
	"search_knowledge": "direct",
	"*": "codemode",
},
```

## 与 DSH 插件的对应

| DSH（dsh-plugin/） | Pi（pi-plugin/） |
|---|---|
| `cordis.patch.yml` 注入 `dataagent-mcp` MCP stdio client | `pi.registerMcpServer("dataagent", …)` |
| `DATAAGENT_URL` / `DATAAGENT_TOKEN` 环境变量 | 同名环境变量 |
| SQL Studio 浏览器面板 + 小析宠物（`client.js`） | `/dataagent` 命令 + Pi TUI（SQL Studio 为 Web UI，Pi 侧用 MCP 工具调用等价能力） |

## 依赖

仅 `peerDependencies` 声明宿主提供的 `@earendil-works/pi-coding-agent`（`"*"` 范围，不打包），运行时由 Pi 提供。
