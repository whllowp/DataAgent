# @local/dataagent-pi

DataAgent 的 **Pi 插件**——对应 DSH 里的 `@local/dataagent-dsh` 插件（`dsh-plugin/`）。它把 DataAgent 云边一体化 SQL 平台的整套工具以 MCP 方式接入 [Pi](https://github.com/earendil-works/pi)，并复刻 DSH 插件的端云观测体验（根因定位、状态栏、ASCII 小析宠物）。

## 做什么

1. **MCP 工具面**：注册 MCP stdio 服务 `dataagent`，把 `mcp-server/server.js` 的 77 个工具接入 Pi（NL2SQL、SQL 执行/优化/改写、知识库、语义层/本体、血缘、RSI 演进、查询治理、受控自进化治理、数据导出、决策模型等）。
2. **端云观测**：会话启动后每 20s 探测 `health / ops / audit / rsi`，按 DSH `observability.js` 同一套规则做 RCA，把状态写进 footer（`DA 正常 42ms`），异常时发一条通知。
3. **原生工具**（不依赖 MCP 连接也能用）：`dataagent_health`、`dataagent_diagnose`、`dataagent_audit_overview`、`dataagent_rsi_overview`。
4. **命令**：`/dataagent health|diag [--json]|studio|tools|pet [on|off]|help`。
5. **Ignis 小析**：`/dataagent pet on` 在编辑器上方渲染 ASCII 火龙，状态用 `[青]/[黄]/[红]` 标记。

## 安装

```bash
# 一次性加载（不写入 settings）
pi -e ./pi-plugin

# 持久安装（本地路径，不拷贝，直接按原路径加载）
pi install ./pi-plugin
```

安装后启动 `pi`：MCP 服务在会话启动时自动连接（`/mcp` 查看连接状态），footer 出现 `DA …` 状态；输入 `/dataagent help` 查看命令。

## 命令

```text
/dataagent health            云端健康 + RCA（默认）
/dataagent diag [--json]     端云完整诊断；--json 输出可复制 JSON
/dataagent studio            在浏览器打开 DataAgent SQL Studio
/dataagent tools             查看 MCP 注册 / 工具数与 server.js 路径
/dataagent pet [on|off]      Ignis 小析 ASCII 龙（footer 上方）
/dataagent help              帮助
```

CLI flag：

- `--dataagent-poll`（默认开）footer 状态轮询；`--dataagent-pet`（默认关）启动即显示宠物。
- 轮询只在 TUI 模式启用；`pi -p` 等非交互模式仅用工具，不轮询。

## 配置

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DATAAGENT_MCP_SERVER` | `../mcp-server/server.js`（相对插件位置解析） | MCP server 脚本绝对路径 |
| `DATAAGENT_URL` | `http://127.0.0.1:8080` | DataAgent 云端 base URL |
| `DATAAGENT_TOKEN` | `dataagent-dev-token` | `X-API-Key` 令牌（对应后端 `dataagent.security.api-token`） |
| `DATAAGENT_USER` | `pi-agent` | `X-User-Id` |
| `DATAAGENT_MCP_EXPOSURE` | `codemode` | `codemode \| deferred \| direct \| hidden` |
| `DATAAGENT_POLL_MS` | `20000`（最小 5000） | 状态轮询间隔 |

> 默认的 MCP server 路径通过 `import.meta.url` 相对解析为 `dataagent/pi-plugin/../../mcp-server/server.js`，即插件与 `mcp-server/` 同属 DataAgent 仓库时开箱即用；若单独拷贝插件，请设 `DATAAGENT_MCP_SERVER` 指向绝对路径。

### 工具暴露（exposure）

默认 `codemode`（对齐 pi-mcp 对通用 MCP 服务的建议）：工具可被 codemode 脚本调用、可经 `tool_search` 发现，但不会把 77 个全部直接声明给模型。

- 让模型直接看到：启动前设 `DATAAGENT_MCP_EXPOSURE=direct`（工具名即 `mcp__dataagent__*`）。
- 也可在 `extensions/index.ts` 里用 `toolExposure` 只直出少量高频工具（`execute_sql` / `sql_optimize` / `search_knowledge`），其余走 codemode。

## 与 DSH 插件的对应

| DSH（`dsh-plugin/`） | Pi（`pi-plugin/`） |
|---|---|
| `cordis.patch.yml` 注入 `dataagent-mcp` MCP stdio client | `pi.registerMcpServer("dataagent", …)` |
| `DATAAGENT_URL` / `DATAAGENT_TOKEN` 环境变量 | 同名环境变量，另加 `DATAAGENT_USER` |
| SQL Studio 浏览器面板（`client.js`） | `/dataagent studio` 打开同一 URL（Pi 无内嵌浏览器） |
| 小析宠物（PNG + 气泡 + 拖拽） | `/dataagent pet on` ASCII 龙 + 状态文字（终端受限） |
| 端云观测：20s 轮询、health/ops/audit/rsi、RCA | 同一套轮询与规则（`extensions/rca.ts`），状态写 footer |
| 本地边缘事件捕获（fetch 拦截、window 错误） | 捕获 `dataagent_*` / `mcp__dataagent__*` 工具调用失败与耗时 |
| 复制诊断 JSON | `/dataagent diag --json`（写入会话，可复制） |

RCA 规则与 DSH 一致，按优先级：`CLOUD_UNREACHABLE` → `CLOUD_LATENCY`（health > 1500ms）→ `AUTH_OR_ACL`（401/403）→ `CLOUD_PARTIAL` → `DATASOURCE_FAILURE`（failedQueries > 0）→ `SQL_GUARD_BLOCK`（blocked24h > 0）→ `PI_CLIENT_ERROR` → `HEALTHY`。只发送探测元数据与 Pi 端计数，不发送 SQL 正文，不回显 Token 值。

## 验证

```bash
# 1) MCP server 端到端：stdio 握手 + 77 tools + tools/call 实查（数据源/执行 SQL/10 轮优化）
node verify-mcp.mjs

# 2) 插件全链路（不需要 LLM）：用 pi 自带 jiti 加载真实扩展，34 项断言
node verify-pi.mjs
```

`verify-pi.mjs` 覆盖：MCP 注册形状、4 个原生工具与 JSON-Schema、命令/flag/补全、真实 8080 后端探测、不可达/401/延迟/失败查询/拦截各 RCA 分支、宠物开关、tools 命令、边缘失败计数、session 生命周期。

真实 Pi 会话（已实测）：

```bash
pi --no-session --thinking off --tools dataagent_health -p \
  "Call the dataagent_health tool exactly once. Then reply with only the value of code= from its output."
# → HEALTHY
```

## 依赖

仅 `peerDependencies` 声明宿主提供的 `@earendil-works/pi-coding-agent`（`"*"` 范围，不打包），运行时由 Pi 提供；无其他运行时依赖（HTTP 用内置 `fetch`，TS 由 Pi 的 jiti 加载）。

## 限制

- Pi 是终端 UI：没有 DSH 的浏览器侧 `client.js` 面板、可拖拽 PNG 宠物和浏览器 fetch 拦截；对应能力以命令、footer、ASCII 宠物和 Pi 工具事件近似替代。
- `/dataagent` 命令在 `pi -p`（print）模式下无 UI 输出；非交互场景请直接让模型调用 `dataagent_*` 工具。
- `direct` 暴露会把 77 个 MCP 工具全部声明给模型，注意上下文成本。
