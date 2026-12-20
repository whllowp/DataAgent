# DataAgent — 端云协同的 SQL 工作台

> DataGrip / Navicat 的内存占用高，SQL 与排查经验只留在个人电脑上。  
> DataAgent 把「执行」放到云端，把「编辑器 + DSH 大模型」留在端侧，把「问题 → SQL → 计划 → 耗时 → 优化结论」沉淀成团队知识库。

![DataAgent Studio](docs/images/studio-overview.png)

## 它解决什么问题

| 现状 | DataAgent 的做法 |
| --- | --- |
| 每个同学本地装一个重型客户端，连接池、驱动、结果集都吃本机内存 | 端侧只是一个轻量 SQL 面板，真正的 JDBC 连接池和执行在云端 |
| SQL 只存在本地文件/历史里，团队无法复用 | 每次执行自动记录 SQL、耗时、行数、执行计划、错误；可一键沉淀为知识条目 |
| 优化靠个人经验，结论散落在聊天记录 | 静态规则 + 真实执行计划 + DSH 大模型 + 云端基准对比，最后写入知识库 |
| 数据库密码散落在个人电脑 | 密码只存云端，AES-GCM 加密；端侧只拿短期 API Token |
| 手工复制 SQL 到 AI 对话，AI 看不到真实计划 | DSH 通过 MCP 工具直接取计划、执行只读查询、跑对比、查知识库 |

## 四个核心能力

1. **云端 Java + Spring Boot**
   - 数据源注册、元数据浏览、只读 SQL 网关
   - 自动采集：SQL、耗时、取数耗时、行数、是否截断、执行计划、错误（Studio 运行默认带计划；云端慢查询自动补计划）
   - 历史检索、问题标注、解决后自动生成知识条目
   - **SQL 资产缓存**：按指纹聚合开发历史 SQL、业务问题、执行次数、平均耗时、最近计划、关联知识
   - **语义层**：实体、指标、术语、同义词、物理表、业务定义，以及知识/资产关联
   - **Ontology 关系**：实体间 join 条件、基数与去重提示，避免 Agent 猜 JOIN
   - **Verified Query**：人工审核的 Q→SQL 目录，支持只读验证、回归和 few-shot 检索
   - **长期记忆**：跨会话保存用户偏好、业务决策、事实、SQL 模式和待确认问题；对话结束自动抽取候选，人工审核后入库，支持冲突提示与提升为知识库
   - **反馈闭环**：用户纠错一键沉淀为长期记忆 + DRAFT Verified Query
   - **受控自进化治理**：用户纠错与显式复用热度只生成待审提案；只读 SQL 预检、绑定校验、字段级补丁、人工全量/部分采纳、内容冲突保护与追加式回滚修订，让草稿安全晋级为已验证查询
   - **审计与治理**：SQL 执行/拦截、数据源变更、记忆审核、反馈等不可变审计事件
   - **查询缓存与并发保护**：短 TTL 结果缓存、全局/数据源级并发上限、429 背压
   - **表级/字段级血缘**：SQL 资产、Verified Query、语义实体与物理表/字段的影响分析
   - **ETL / DolphinScheduler 血缘**：ETL 任务、任务依赖、workflow 依赖、调度 cron、关键路径与端到端表级分析
   - **字段级 ETL 映射**：INSERT...SELECT 源字段→目标字段、表达式、通配，自动读取目标表 schema 映射真实列并维护 `lineage_field_edge`
   - **DolphinScheduler REST 拉取**：从 DS process definition/view/schedule REST API 拉取并复用导入/重建流程
   - **OpenLineage / Marquez**：兼容 `POST /api/v1/lineage` 采集 RunEvent、columnLineage，提供 namespace/job/run 查询
   - **运行实例血缘**：按 runId 返回 inputs/outputs、tableEdges、fieldEdges
   - **RSI 自我演进**：基于 Dream-RSI / Harmony Harness 的 harness genome、replay objective、Tchebycheff 选择与 Pareto，默认十代
   - **记忆分层与 dreaming**：transcripts → notes → wiki/representations → 受限注入上下文；离线合并、纠正、salience 与 wiki 索引
   - **Auto-Ontology 语义层**：metadata 编译 terms/字段映射/SQL attributes/joins，答案可回答性、join path、认证与 provenance
   - **血缘分析层**：表级/字段级影响面同时返回 semantic terms、字段映射和 SQL attributes
   - **DSH 端云可观测 + 桌面小宠物**：本地边缘错误/API 采集、云端 health/查询/审计/RSI 合并、根因规则、浮动小析和诊断复制

![RSI 十代演进](docs/images/rsi-evolution.png)
   - **API Key 分权与租户隔离**：READ / EXECUTE / ADMIN，数据源 ACL，租户级数据源隔离
   - **PII 分类与脱敏**：邮箱/手机/身份证/银行卡/姓名/地址自动识别并在结果集脱敏
   - **韧性**：数据源熔断、瞬时错误重试一次、慢查询自动限流
   - **Redis 可选**：集群级缓存与并发配额；未启用时回退本地实现
   - **审计导出**：JSONL 文件、SIEM webhook、对象存储；保留策略自动清理
   - **OpenAPI + CI**：`/v3/api-docs` 契约测试，GitHub Actions 后端测试 + Studio 构建
   - **向量召回**：语义层/记忆/已验证查询使用本地 hashed embedding + cosine 排序，替代纯关键词
   - **定期互通**：语义层与知识库、SQL 资产定时同步，也可手动触发
   - **运维可观测**：查询耗时/失败/慢查询、连接池、JVM、语义同步与 SRE 基准状态；Prometheus 指标 `/actuator/prometheus`
   - **SRE 基准数据集**：只读基准 SQL 用例，支持手动/定时执行，结果进入 SQL 资产并参与语义关联
   - 优化分析：SQL 反模式规则 + 计划洞察 + DSH Prompt 生成
   - 基准对比：原 SQL vs 候选 SQL，记录计划和耗时实验

2. **端侧 DSH 改造**
   - DSH Web UI 侧边栏新增 **DataAgent SQL** 面板
   - 对象浏览器：schema / 表 / 列 / 主键 / 索引
   - 多查询页签、SQL 编辑器、Ctrl+Enter 运行、执行计划、结果表格、CSV 导出
   - 历史、知识库、SQL 资产、语义层与设计助手
   - 优化结论沉淀表单；SQL 资产手工缓存
   - 同一个 React 组件也构建为独立页面：`http://127.0.0.1:8080/studio/`

3. **DSH 大模型 + MCP 工具**
   - **77 个 `dataagent_*` MCP 工具**：列数据源、看表结构、只读执行、取计划、分析、对比、搜知识库、保存知识、标记解决、查历史、看统计，以及 SQL 资产、语义上下文、设计助手、语义沉淀、手动同步、运维概览、SRE 基准、已验证查询、长期记忆、候选审核、反馈闭环、审计、血缘、PII、ETL/DolphinScheduler、OpenLineage、Run 血缘、RSI、记忆 dreaming/context/wiki、ontology 编译/可回答性/join/impact、高危 SQL 评分/改写/十轮优化、会话查看/终止/队列、数据导出/导出列表/导出下载、知识库累积、决策模型判定/状态，以及受控自进化的概览/指标/分页检索/详情/只读预检/人工决策
   - 面板生成包含 SQL、真实计划、静态发现和约束的 Prompt
   - 模型可继续调用工具验证，而不是凭空给建议
   - 验证后的结论可回写知识库与语义层

![AI 优化与执行计划](docs/images/studio-optimize.png)

![语义层与新特性设计助手](docs/images/semantic-layer.png)
![受控自进化治理面板](docs/images/self-evolution-governance.png)

![运维可观测与 SRE 基准](docs/images/ops-overview.png)

## 架构

```mermaid
flowchart LR
  subgraph Edge["端侧：DSH"]
    UI["DataAgent SQL 面板<br/>React + DSH Slot"]
    LLM["DSH 大模型"]
    MCP["DataAgent MCP 工具<br/>stdio JSON-RPC"]
  end

  subgraph Cloud["云上：Spring Boot"]
    API["REST API / 鉴权 / CORS"]
    META["元数据服务"]
    GW["只读 SQL 网关<br/>HikariCP + timeout + maxRows"]
    PLAN["执行计划采集与解析"]
    HIST[("执行历史")]
    ASSET[("SQL 资产缓存")]
    KB[("团队知识库")]
    SEM[("语义层")]
    SYNC["定期互通"]
    OPT["优化规则 + Prompt + 基准对比"]
  end

  DB[("业务数据库<br/>PostgreSQL / openGauss / MySQL / H2")]

  UI -->|HTTPS + API Token| API
  LLM --> MCP
  MCP -->|REST| API
  API --> META
  API --> GW
  API --> HIST
  API --> ASSET
  API --> KB
  API --> SEM
  API --> OPT
  GW --> DB
  GW --> PLAN
  PLAN --> HIST
  HIST --> ASSET
  HIST -->|"标记解决"| KB
  ASSET --> SYNC
  KB --> SYNC
  SEM --> SYNC
```

更完整的设计见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)，语义层见 [docs/SEMANTIC.md](docs/SEMANTIC.md)，Ontology 编译/可回答性见 [docs/ONTOLOGY.md](docs/ONTOLOGY.md)，长期记忆见 [docs/MEMORY.md](docs/MEMORY.md)，记忆分层/dreaming 见 [docs/MEMORY-HIERARCHY.md](docs/MEMORY-HIERARCHY.md)，治理/缓存/血缘见 [docs/GOVERNANCE.md](docs/GOVERNANCE.md)，ETL/DolphinScheduler 见 [docs/ETL-LINEAGE.md](docs/ETL-LINEAGE.md)，安全/租户/PII 见 [docs/SECURITY.md](docs/SECURITY.md)，韧性/Redis 见 [docs/RESILIENCE.md](docs/RESILIENCE.md)，RSI 见 [docs/RSI.md](docs/RSI.md)，受控自进化治理见 [docs/SELF-EVOLUTION.md](docs/SELF-EVOLUTION.md)，DSH 端云可观测/小宠物见 [docs/DSH-OBSERVABILITY.md](docs/DSH-OBSERVABILITY.md)，业界对标见 [docs/INDUSTRY-BENCHMARK.md](docs/INDUSTRY-BENCHMARK.md)，接口见 [docs/API.md](docs/API.md)，DSH 集成见 [docs/DSH-INTEGRATION.md](docs/DSH-INTEGRATION.md)。

> **语义层演示口径**：内置 GMV、客单价、订单量、有效订单、渠道、大促等定义是示例，`owner=demo`、`status=DRAFT`；正式使用前请由业务/数据负责人替换并改为 `ACTIVE`。

## 快速开始（本地 H2 演示库）

### 0. 环境

- Java 21 + Maven 3.9+
- Node.js 18+ / npm
- 端口 `8080` 可用

### 1. 构建前端（同时生成 DSH 面板 bundle）

> 构建产物 `backend/src/main/resources/static/studio/`、`dsh-plugin/client.js` 和 `backend/target/` 不提交到 Git；首次使用必须先执行本步骤。

```powershell
cd studio
npm install
npm run build
```

### 2. 启动云端

```powershell
cd ..\backend
mvn spring-boot:run
```

或：

```powershell
mvn -DskipTests package
java -jar target/dataagent-cloud-0.1.0.jar
```

### 3. 打开工作台

- Studio：<http://127.0.0.1:8080/studio/>（`/` 也会跳转）
- API 文档：<http://127.0.0.1:8080/swagger-ui.html>
- 健康检查：<http://127.0.0.1:8080/api/health>

默认 API Token：`dataagent-dev-token`（生产必须替换）。  
首次启动会自动创建 H2 演示库：2,000 客户、80 商品、20,000 订单，并预置 2 条知识条目。

### 4. 在 DSH 中安装面板

1. 先确认云端已启动。
2. 打开 DSH 的 **Plugins / 插件** 页面。
3. **Add plugin / 添加插件** → 选择本地目录：`E:\DataAgent\dataagent\dsh-plugin`
4. 启用 `DataAgent SQL` bundle。刷新页面后，左侧栏出现 **DataAgent SQL**。
5. bundle 同时会挂载 `dataagent-mcp`，在对话里可直接使用 `dataagent_*` 工具。

注意：`dsh-plugin/cordis.patch.yml` 里的 MCP 脚本路径是绝对路径。如果仓库移动，请同步修改：

```yaml
args:
  - E:/DataAgent/dataagent/mcp-server/server.js
```

### 5. 验证

```powershell
# 健康
curl http://127.0.0.1:8080/api/health

# 列数据源
curl -H "X-API-Key: dataagent-dev-token" http://127.0.0.1:8080/api/datasources

# 执行只读查询
curl -X POST http://127.0.0.1:8080/api/sql/execute `
  -H "X-API-Key: dataagent-dev-token" `
  -H "Content-Type: application/json" `
  -d '{"datasourceId":"<id>","sql":"SELECT * FROM customers LIMIT 5","maxRows":5}'
```

或运行 `.\scripts\smoke.ps1`。

## 项目结构

```text
dataagent/
├─ backend/                  Spring Boot 云服务
│  ├─ src/main/java/com/dataagent/
│  │  ├─ bootstrap/          演示数据
│  │  ├─ config/             CORS、属性
│  │  ├─ domain/             实体 + 方言
│  │  ├─ repository/         JPA
│  │  ├─ security/           API Token、AES-GCM
│  │  ├─ service/            数据源、执行、历史、知识库、SQL 资产、语义层、同步、优化
│  │  ├─ sql/                SQL 守卫、计划解析、规则分析
│  │  └─ web/                REST 控制器 + DTO
│  └─ src/main/resources/
│     ├─ db/migration/       Flyway（V1 执行/知识、V2 资产+语义层、V3 DRAFT、V4 SRE、V5 Ontology+Verified、V6 Memory、V7 候选+反馈、V8 审计、V9 API Key+租户、V10 ETL 血缘、V11 字段边+OpenLineage、V12 RSI、V13 记忆分层/Ontology）
│     ├─ static/studio/      构建生成，不入库
│     └─ application.yml
├─ studio/                   React + esbuild 源码（独立页 + DSH Client）
├─ dsh-plugin/               DSH bundle（client.js 构建生成；patch/icon/locale 入库）
├─ mcp-server/              零依赖 MCP stdio 工具桥（77 个工具）
├─ docs/                     架构、API、语义层、DSH 集成
├─ scripts/                  构建、运行、冒烟
├─ docker-compose.yml
└─ README.md
```

## 配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `SERVER_PORT` | `8080` | 云服务端口 |
| `DATAAGENT_API_TOKEN` | `dataagent-dev-token` | REST API Token，生产必须改 |
| `DATAAGENT_SECRET_KEY` | `dataagent-dev-secret-change-me` | 数据源密码 AES-GCM 密钥，生产必须改且持久化 |
| `DATAAGENT_CORS_ORIGINS` | 本地 49224/5173、DSH 61025、`dsh-app://*` | 允许的端侧来源 |
| `DATAAGENT_DEMO_ENABLED` | `true` | 是否创建 H2 演示库 |
| `DATAAGENT_EVOLUTION_USAGE_PROMOTION_THRESHOLD` | `3` | 非 VERIFIED 查询的显式复用次数达到该值时生成/强化待审晋级提案（最小 1，不会自动晋级） |
| `METADATA_DB_URL` | H2 file `./data/dataagent` | 元数据库；生产用 PostgreSQL |
| `METADATA_DB_USER` / `METADATA_DB_PASSWORD` | `sa` / 空 | 元数据库账号 |
| `DATAAGENT_USER` | `dsh-agent` | MCP 工具调用时写入历史的用户标识 |
| `DATAAGENT_URL` / `DATAAGENT_TOKEN` | `http://127.0.0.1:8080` / dev token | MCP 服务连接云端 |
| `DATAAGENT_SEMANTIC_SYNC_ENABLED` | `true` | 是否启用语义层 ↔ 知识库定期同步 |
| `DATAAGENT_SEMANTIC_SYNC_INTERVAL_MS` | `1800000` | 同步间隔，默认 30 分钟 |
| `DATAAGENT_SEMANTIC_SYNC_INITIAL_DELAY_MS` | `120000` | 启动后首次同步延迟 |
| `DATAAGENT_BENCHMARK_SYNC_ENABLED` | `true` | 是否定时运行 ACTIVE 的 SRE 基准用例 |
| `DATAAGENT_BENCHMARK_SYNC_INTERVAL_MS` | `3600000` | 基准执行间隔，默认 1 小时 |
| `DATAAGENT_BENCHMARK_SYNC_INITIAL_DELAY_MS` | `300000` | 启动后首次基准执行延迟 |

生产切换 PostgreSQL：

```powershell
$env:SPRING_PROFILES_ACTIVE="postgres"
$env:METADATA_DB_URL="jdbc:postgresql://localhost:5432/dataagent"
$env:METADATA_DB_USER="dataagent"
$env:METADATA_DB_PASSWORD="..."
$env:DATAAGENT_API_TOKEN="<long-random-token>"
$env:DATAAGENT_SECRET_KEY="<32-byte-random-secret>"
java -jar backend/target/dataagent-cloud-0.1.0.jar
```

或直接 `docker compose up --build`（见 `docker-compose.yml`，演示库默认关闭）。

## 安全边界（必读）
- **默认只读**：只允许 `SELECT / WITH / VALUES / SHOW / DESCRIBE`，拒绝多语句、DDL/DML、`SELECT ... INTO`、`EXPLAIN ANALYZE`、`pg_sleep` 等。  
  这不是完整的 SQL 解析器，生产应再加数据库只读账号、网络白名单和审计。
- **密码不落端侧**：端侧只持有 API Token；数据源密码用 AES-GCM 加密后存入云端元数据库。
- **限制结果**：`maxRows` 默认 500（硬上限 5000），查询超时默认 15s（硬上限 60s），避免把云端内存打满。
- **共享 Token 不是 RBAC**：当前 MVP 是单 Token + `X-User-Id` 审计字段。生产应接入 OIDC/SSO、按数据源授权、短期 Token。
- **知识库可能含敏感 SQL**：上线前要做脱敏、访问控制与保留策略。
- **DSH 插件拥有本机 Node 执行能力**：MCP 服务是本地进程，只信任本仓库脚本；不要把第三方 patch 直接装进生产 profile。

## 开发与测试

```powershell
# 后端单元 + 集成测试（105 个）
cd backend
mvn test

# 前端构建
cd ..\studio
npm run build

# 重新部署：先构建前端，再打包后端（可选 -RunTests）
.\scripts\redeploy.ps1 -RunTests

# 启动（会自动检查 UI 构建是否缺失或过期）
.\scripts\run.ps1

# 仅查看构建产物
backend/src/main/resources/static/studio/app.js
dsh-plugin/client.js
```

测试覆盖：SQL 守卫、静态规则、计划解析（PostgreSQL/MySQL/H2）、真实 H2 查询、执行计划、知识沉淀、SQL 资产缓存、语义上下文/设计、Ontology 关系、Verified Query 验证、长期记忆强化/提升知识、对话候选抽取/审核、冲突检测、纠错反馈闭环、记忆 dreaming/wiki/注入上下文、记忆检索评测/矛盾检测/压缩、ontology 编译/可回答性/血缘映射、查询结果缓存、审计、表级/字段级血缘、ETL/DolphinScheduler 导入与 REST 拉取、目标 schema 字段映射、OpenLineage job/run、RSI 十代演进、PII 脱敏、API Key 角色/ACL/租户、审计导出、OpenAPI 契约、定期同步幂等、运维概览、SRE 基准执行、受控自进化治理（服务端归因、字段级补丁、全量/部分采纳、预检新鲜度与漂移、追加式预检账本、乐观并发、幂等反馈与晋升冷却、回滚与租户隔离）、API Token。

定期同步可用临时端口验证，不需要等 30 分钟：

```powershell
.\scripts\verify-semantic-scheduler.ps1
.\scripts\verify-benchmark-scheduler.ps1
```

前者验证语义同步 `SCHEDULED` 记录；后者用临时实例验证 SRE 基准用例按调度执行并更新 `lastRunAt`。

## Ten-round evolution: memory + ontology + lineage

This build adds an inspectable ten-round evolution over the existing memory and
Auto-Ontology layers:

- memory index bounded by token budget, transcript search, citation audit/repair,
  and citation verification inside dreaming;
- observed JOIN mining from SQL assets / verified queries, bridge-table
  candidates, metadata drift, answerability v2, and semantic lineage paths;
- lineage impact now includes `semanticJoins`, `semanticConfidence`, and
  `semanticGaps`;
- the DataAgent desktop pet now uses the Ignis dragon image from the supplied
  reference (transparent PNG, embedded as a data URI).

```http
GET  /api/evolution/memory/rounds?count=10
GET  /api/evolution/memory/accuracy?probes=10
GET  /api/evolution/semantic/rounds?count=10
GET  /api/evolution/memory/index?budget=1600
GET  /api/evolution/semantic/bridges
GET  /api/evolution/semantic/drift?datasourceId=<id>
GET  /api/evolution/semantic/answerable-v2?q=CUSTOMERS
GET  /api/evolution/semantic/lineage?table=CUSTOMERS
```

Local verification:

```text
memory:   rounds=10 before=60 after=100
ontology: rounds=10 before=0 after=100
drift:    tables=3 columns=17 mapped=17 missing=0 orphan=0
lineage:  semanticJoins=3 confidence=0.783 gaps=2
```

See [docs/EVOLUTION-10.md](docs/EVOLUTION-10.md) for the round-by-round tables
and boundaries.

## 受控自进化：反馈与复用驱动的提案治理

参考 QwenPaw-Data 的「反馈 → 字段级补丁 → 审核/部分采纳 → 回滚」与 auto-ontology 的「候选与认证分离」，本仓库为业务资产新增了一条**可审计、可回滚、默认不自动生效**的演进通道：

- 用户纠错在同一事务生成 DRAFT Verified Query 与 `CORRECTION_CERTIFY` 提案；显式 `use` 达到阈值才产生 `USAGE_PROMOTION` 候选（驳回/回滚后需冷却期的新复用）。可选 `submissionKey` 让重放幂等。
- 只读预检执行目标 SQL、绑定完整目标快照与 SQL/数据源哈希；目标改动后旧通过结论立即失效，基线漂移直接显式失败。每次预检都追加一条不可修改的尝试记录，失败也有据可查。
- Studio 与 MCP 共用同一治理 API：服务端分页/搜索/指标、字段级前后对照、全量/部分采纳、必填原因的驳回、保留原批准记录的追加式回滚；决策归因取认证主体，`expectedLockVersion` 与字段前置条件防止覆盖并发操作。
- `VERIFIED` 才进入 Agent few-shot 上下文。预检只证明可执行与基线适用，不等于业务口径正确；本次不修改 SQL 正文，也不声称答案准确率提升。

![治理面板与预检历史](docs/images/self-evolution-governance.png)

```http
GET  /api/evolution/overview
GET  /api/evolution/metrics
GET  /api/evolution/proposals/page?status=PENDING&kind=&q=&page=0&size=20
POST /api/evolution/proposals/{id}/validate
POST /api/evolution/proposals/{id}/accept | reject | rollback
```

接口契约见 [docs/API.md](docs/API.md#23-受控自进化治理)，机制、Studio 使用与验证证据见 [docs/SELF-EVOLUTION.md](docs/SELF-EVOLUTION.md)，十轮优化记录见 [docs/SELF-EVOLUTION-10.md](docs/SELF-EVOLUTION-10.md)。

## Performance: 40% target

The memory/ontology read path was optimized over ten rounds and measured on the
local demo:

```text
four-endpoint aggregate median: 149.7ms -> 18.7ms (87.5% reduction)
original perf commit:          149.7ms -> 75.4ms (49.6% reduction)
performance lab: 10 rounds; memory cold->warm 98.4%, ontology 96.9%
```

Key changes: embedding LRU cache, cached ontology graph, batch shortest paths,
TTL result caches, composite join accumulation and ranked semantic paths.
See [docs/PERFORMANCE-10.md](docs/PERFORMANCE-10.md) for the benchmark table and
boundaries.

## Accuracy: 80% target

`GET /api/evolution/memory/accuracy?probes=10` measures the same tenant notes
against a static salience baseline and a query-aware hybrid retriever:

```text
probes:             8
salience hit@1:     12.5%
hybrid hit@1:       100.0%
relative gain:      +700.0% (10 rounds)
```

The ten policy rounds move through keyword, embedding and hybrid retrieval,
then hold hit@1 while citation, contradiction, compression and context-budget
guardrails are added. The local fixture is small, so this is a regression
measurement, not a claim about every tenant. See
[docs/ACCURACY-10.md](docs/ACCURACY-10.md) for the per-round table and limits.

## Knowledge extraction: 50% target

`GET /api/evolution/extraction-lab?rounds=10` replays a labeled 12-SQL /
125-fact corpus through ten cumulative extraction policies:

```text
baseline micro-F1:  55.0%
retained policy:    98.4%
relative gain:      +78.9% (+43.4pp)
extractor latency:  6.2ms cold -> 3.2ms warm (48.8% reduction)
```

The extractor now proposes titles, tags, dialect, tables, columns, joins and
metric arguments from SQL, temperature 0 and with no LLM dependency. The
accumulation path uses those facts when promoting a frequent query into the
knowledge base. See
[docs/EXTRACTION-10.md](docs/EXTRACTION-10.md) for the ten-round table,
reproduction command and boundaries.

## Roadmap

| 阶段 | 内容 |
| --- | --- |
| MVP（当前） | 只读网关、历史、计划、规则优化、知识库、DSH 面板、MCP、SQL 资产缓存、语义层、定期同步、运维可观测、SRE 基准 |
| 下一步 | 数据源级 RBAC、OIDC、SQL 结果脱敏、查询取消、SSE 流式结果 |
| 知识库 2.0 | pgvector 语义检索、LLM 自动摘要/去重、按团队/业务域分层，替换关键词匹配 |
| 语义层 2.0 | 指标版本化、指标影响分析、人工审核 AUTO 关联、与 openLine 字段级血缘结合 |
| 运维 2.0 | 接入 Prometheus/日志/追踪、真实 SLO 数据源、基准趋势与告警闭环 |
| 血缘增强 | 复用同工作区 `openLine` 的字段级血缘：把表/列影响面加入优化上下文，展示“改这条 SQL 会影响哪些下游字段” |
| 客户端增强 | 虚拟化结果网格、多结果集、事务/写入审批、ER 图、DDL 导出 |
| 生产化 | K8s、连接池隔离、限流、审计、Prometheus/Grafana、灰度 |

## License

MIT。内置演示数据为随机生成，不含真实业务信息。
