# 受控自进化：反馈与复用驱动的提案治理

> 一句话：系统可以自己**发现改进信号、生成字段级补丁、做只读预检**，但不能自己把未经验证的 SQL 晋升为团队知识。每次生效都要经过管理员决策，每次变更都可追溯、可回滚，每一次预检（包括失败）都留下不可改写的证据。

![自进化治理面板](images/self-evolution-governance.png)

## 1. 为什么做，以及参考了什么

DataAgent 已有两类「会积累」的能力，但此前缺一条受治理的升级通道：

- `POST /api/feedback` 会把用户纠错沉淀为长期记忆，并生成一条 **DRAFT** Verified Query；之后没有从草稿走向团队已验证查询的审批流程。
- Verified Query 的 `useCount` 会被累计，但热度只停留在计数上，不能驱动任何受控改进。
- 原有 RSI 进化的是 harness 配置；它与业务资产（验证过的 Q→SQL、口径、备注）的演进是两条线。

两份参考项目的启发与本次落地对应如下：

| 参考设计 | 启发 | DataAgent 的落地 |
| --- | --- | --- |
| QwenPaw-Data 的反馈驱动 skill evolution | 运行反馈是改进信号；先生成字段级补丁提案，再审核、部分采纳、回滚，并保留来源与版本历史 | `evolution_proposal` + `evolution_revision`；`CORRECTION_CERTIFY` 提案携带 hunk（字段、变更前、变更后、原因）；支持全量/部分采纳、追加式修订和回滚 |
| auto-ontology 的候选与认证分离 | 编译/推断出来的候选不能直接当作已认证知识；人工确认后才进入共享上下文 | 新纠正仍是 DRAFT；只有管理员批准的补丁才把目标置为 VERIFIED；`context` 仅返回 VERIFIED 查询，回滚恢复原状态 |

这是借鉴上述**治理模式**后为 DataAgent 的业务资产重新做的实现，不是复制参考项目代码，也没有把 SQL 正确性判断交给另一个 LLM。十轮优化的假设、改动与验证见 [SELF-EVOLUTION-10.md](SELF-EVOLUTION-10.md)。

## 2. 闭环

```mermaid
flowchart LR
  FB["用户纠错反馈\nPOST /api/feedback"] --> DRAFT["创建 DRAFT Verified Query\n与 PENDING 提案"]
  USE["显式复用\nPOST /api/verified-queries/{id}/use"] --> COUNT{"非 VERIFIED 且\n达到晋级条件?"}
  DRAFT --> P1["CORRECTION_CERTIFY\n字段级 hunk"]
  COUNT -- 是 --> P2["USAGE_PROMOTION\n字段级 hunk"]
  P1 --> V["只读预检 validate\n执行 SQL + 检查基线\n追加一条验证尝试记录"]
  P2 --> V
  V --> D{"管理员决策\n归因取认证主体"}
  D -- "采纳全部 hunk" --> A["ACCEPTED\n目标更新为 VERIFIED"]
  D -- "采纳部分 hunk" --> PA["PARTIAL\n只应用所选字段"]
  D -- "填写原因驳回" --> R["REJECTED\n目标不变，不产生修订"]
  A --> RB["回滚：追加 ROLLBACK 修订\n恢复采纳前字段值"]
  PA --> RB
  RB --> RR["ROLLED_BACK"]
```

提案只是信号与建议，不是自动写入。`validate` 只读执行目标 SQL；`accept` 才会写 Verified Query，并同时写一条 APPLY 修订；`rollback` 不删除历史，而是再追加一条 ROLLBACK 修订。概览与指标由持久化提案实时聚合，始终是当前租户的只读视图。

## 3. 两类改进信号

### 3.1 用户纠错：`CORRECTION_CERTIFY`

`FeedbackService.submit` 在原有「记忆 + 反馈记录 + DRAFT Verified Query」之外，同一事务内调用 `SelfEvolutionService.suggestFromFeedback`，响应新增 `evolutionProposalId`。

对一条 DRAFT 目标，典型提案有两个字段级补丁：

| hunk id | 字段 | 变更前 | 变更后 | 说明 |
| --- | --- | --- | --- | --- |
| `promote-status` | `status` | `DRAFT` | `VERIFIED` | 只有预检通过并被人工采纳才晋级 |
| `annotate-feedback` | `notes` | 原备注 | 原备注 + 反馈溯源块 | 写入 `[evolution feedback=<id>] 纠正口径: ...；备注: ...`，便于审计与复用 |

证据区记录信号来源、反馈 ID、会话 ID、评分、反馈人、纠正内容、触发时使用次数。提案 rationale 明确说明「仍是草稿，需预检和批准」，不会在反馈提交时直接修改目标的 `status` 或 `notes`。

**幂等接入**：请求可带可选 `submissionKey`（≤128 字符）。同一租户内，同一个键重放会返回原来的反馈、记忆、草稿与提案，不重复生成任何资产；同一 `submissionKey` 被用于不同内容时返回 `409 FEEDBACK_IDEMPOTENCY_CONFLICT`。未显式给键时，服务端按租户与规范化请求内容生成确定性的内容指纹键。响应中的 `replayed` 与递增的 `replayCount` 表明这是重放，重放也会写 `FEEDBACK_REPLAY` 审计事件。

### 3.2 反复选用：`USAGE_PROMOTION`

`POST /api/verified-queries/{id}/use` 每次显式成功复用会把 `useCount` 加一；达到阈值后才考虑晋级，且只针对非 `VERIFIED` 目标。热度是候选信号，不是正确性证明，所以仍要经过只读预检与人工批准。

- 默认阈值：`3`，可配置（见第 7 节）。
- 每次 `use` 在目标行的悲观写锁内完成加一与信号评估，不把列表浏览、向量检索命中或 `context` 读取当作「选用」。
- 达到阈值后只产生一个待审提案；同一待审提案的重复信号只增强原提案（增加 `occurrences`、更新证据和最近出现时间），不会刷出一堆重复提案。
- 已 ACCEPTED / PARTIAL 的同类晋级提案在目标仍非 VERIFIED 时是终态，不自动再生成。
- **冷却期**：提案被驳回或回滚后，不能凭历史热度立刻重新入队。系统在该提案上记录处置时的 `useCount`（`decisionUseCount`），之后必须再积累至少一个完整阈值的新显式复用（默认 3 次新 `use`）才会重新生成待审提案。证据带 `freshReuses`、`priorProposalId`、`priorResolution`。旧数据若没有处置计数，则从第一次观察到的当前计数开始，不猜测历史。

### 3.3 待审提案的聚合

待审提案按「种类 + 目标 + hunk 的 id/字段/前值/后值」的语义指纹聚合；说明文字、动态次数等解释信息不参与指纹。相同信号再次出现时强化原记录而不是重复入队。

## 4. 治理状态与字段补丁

### 4.1 提案状态

| status | 含义 |
| --- | --- |
| `PENDING` | 待审；唯一允许预检、采纳、驳回的状态 |
| `ACCEPTED` | 所有 hunk 已应用 |
| `PARTIAL` | 只应用了部分 hunk；未选字段保持原值 |
| `REJECTED` | 已填写原因驳回；目标未改变，不产生 APPLY/ROLLBACK 修订 |
| `ROLLED_BACK` | 最近一次已应用修订已回滚；目标字段恢复为应用前值 |

预检结论 `validationStatus` 独立记录：`NOT_VALIDATED` / `PASSED` / `FAILED`，并带 `validatedAt`、`validationMessage`。驳回不要求预检；采纳必须先得到 `PASSED`，且该通过结论对当前目标仍然**新鲜**。

面向审核者的 `validationFreshness` 不落库，由服务端每次读取时比较实时目标计算：

| state | 含义 |
| --- | --- |
| `NOT_VALIDATED` | 尚未预检 |
| `FAILED` | 最近一次预检未通过（SQL 执行失败，或补丁基线已漂移） |
| `CURRENT` | 最近一次 `PASSED` 的完整目标快照与绑定 SQL 仍匹配当前目标 |
| `STALE` | 曾经 `PASSED`，但预检后目标内容变化或绑定不可用；`changedFields` 列出变化字段 |
| `TARGET_MISSING` | 曾经 `PASSED`，但目标已不存在 |

`validationAttempts` 则保留**每一次**尝试的完整历史（见 5.1），与「最近结论」分开。

### 4.2 补丁（hunk）

```json
{
  "id": "promote-status",
  "field": "status",
  "before": "DRAFT",
  "after": "VERIFIED",
  "reason": "用户反馈提供了纠正后的 SQL；执行预检并人工批准后，才进入已验证查询上下文。"
}
```

当前受治理的目标类型为 `VERIFIED_QUERY`，可写字段仅 `status`、`notes`。不接受任意字段或任意 JSON Patch 路径。

## 5. 防线与证据

### 5.1 预检：只读执行，绑定完整目标快照，追加不可变记录

`POST /api/evolution/proposals/{id}/validate`：

- 仅 `PENDING` 可预检；在目标与提案的写锁下执行，避免与并发修改交错；
- 通过统一只读网关执行目标当前 SQL（`evolution-preflight`，最多返回 100 行，不采集计划）；
- 通过条件有两项：SQL 执行成功，且**所有** hunk 的 `before` 仍等于当前目标字段值（补丁基线仍适用）；
- SQL 失败、异常或基线已漂移都记 `FAILED`，不抛给调用方，也不修改目标。基线漂移时消息指明变化字段，并明确「不能应用到当前目标；请恢复基线内容或重新提交反馈」；
- 成功后记录 `rows`、`elapsedMs`、`PASSED` 与 `validatedAt`；同时保存目标规范内容快照的哈希 `validatedTargetHash` 与 SQL/数据源绑定哈希 `validatedSqlHash`。

**绑定范围**：规范快照包含 `id`、`question`、`sqlText`、`datasourceId`、`metricId`、`entityId`、`status`、`notes`、`owner`、`tags`、`expectedColumns`。任何语义内容或溯源字段变化（哪怕只改备注）都会让旧通过结论变为 `STALE`；仅 `useCount` 等遥测变化不会使预检失效。这不是「只哈希 SQL」——只改 notes 就足以让旧结论失效，且不需要等采纳时才暴露。

**新鲜度与漂移的处理**：新鲜度只比较真实内容，不信任客户端。若只改 SQL 或数据源，旧结论显示 `STALE`，重新预检可以修复；若人工编辑让 hunk 的 `before` 与当前值不一致，重新预检仍会 `FAILED`（不会出现「绿色通过、采纳才报冲突」的误导），必须恢复基线字段值，或驳回后重新提交反馈。基线漂移的显式失败见下方截图。

![预检失败与历史记录](images/self-evolution-validation-ledger.png)

**追加式预检账本**：每次调用 `validate`（无论 PASSED、SQL FAILED、基线漂移 FAILED 或异常 FAILED）都会在同一事务向 `evolution_validation_attempt` 追加一行，`attemptNumber` 从 1 递增。记录包含 outcome、actor、message、执行的 SQL 文本、`sqlHash`、`targetHash`、`changedFields`、`rowCount`、`elapsedMs`、`createdAt`。没有修改或删除尝试记录的接口；业务决策、驳回、回滚都不会改写历史。提案详情按 `attemptNumber` 升序返回 `validationAttempts`，Studio 最新在前展示，因此审核者可以看到「曾经绿过、但现在失败」以及同一补丁被预检了多少次。

预检通过只说明 SQL 在当前数据源上可执行且补丁基线可应用，不证明业务口径一定正确。业务正确性仍由反馈证据与人工审阅共同判断。

### 5.2 采纳：版本、内容前置条件与原子写入

`POST /api/evolution/proposals/{id}/accept` 可带 `hunkIds`、`note`、可选 `expectedLockVersion`：

- 仅 `PENDING` 可采纳；必须 `validationStatus=PASSED`，且 `validationFreshness.current=true`，否则 `409 EVOLUTION_NOT_VALIDATED` 或 `409 EVOLUTION_STALE_VALIDATION`；
- `expectedLockVersion` 来自审阅者看到的 `ProposalView.lockVersion`；若提案已被其他操作更新（包括别人重新预检推进了版本），返回 `409 EVOLUTION_VERSION_CONFLICT`，不执行任何写入；
- `hunkIds` 省略或为空表示全部采纳；包含未知 hunk 返回 `400`；
- 每个选中 hunk 的 `before` 是内容前置条件：目标字段当前值必须仍等于 `before`，否则返回 `409 EVOLUTION_CONFLICT`，整次决策不写入任何字段（CAS 语义）；所有校验发生在第一次写入之前；
- 应用选中字段后保存目标，并追加一条 `APPLY` 修订（编号从 1 递增），记录 actor、摘要、实际补丁、应用前后目标快照；
- 选中全部 hunk → `ACCEPTED`；选中一部分 → `PARTIAL`。全量/部分都由同一套服务与修订日志处理。

**归因来自认证主体**：`decidedBy`、修订的 `actor`、驳回/回滚操作者与预检尝试的 `actor` 都取自已认证的安全上下文，不读取请求体中的审阅者字段。旧客户端即使携带 `reviewer` 也不会改变归因；在本地开发 Token 下，该主体是 `demo`。生产可由 API Key 的 userId 确定。

### 5.3 驳回与回滚：不覆盖历史

`POST .../reject`：

- 仅 `PENDING`；说明去空白后必填，否则 `400`；支持 `expectedLockVersion` 乐观并发保护；
- 目标不变、无新修订；`REJECTED` 是终态；若是 `USAGE_PROMOTION`，记录处置时的使用次数作为冷却起点。

`POST .../rollback` 可带 `note`、可选 `expectedLockVersion`：

- 仅 `ACCEPTED` / `PARTIAL` 且最近一条修订是 `APPLY` 时允许，因此不能重复回滚；
- 只恢复上次实际应用的 hunk；逐字段检查当前值仍等于该 hunk 的 `after`，否则返回 `409 EVOLUTION_ROLLBACK_CONFLICT`，拒绝覆盖批准后的新编辑；
- 按应用的逆序写回 `before`，保存目标并追加 `ROLLBACK` 修订（保存回滚前后快照与操作者），提案置为 `ROLLED_BACK`；
- **批准记录不可变**：回滚不清空 `decidedBy`、`decidedAt`、`resolutionNote`，而是分别写 `rolledBackBy`、`rolledBackAt`、`rollbackNote`。审批历史与撤回历史各自保留；指标可以同时看到某天的批准与之后的回滚；
- 修订只追加不删除。完整历史是 `应用 #1` → `回滚 #2`（若未来存在多次生命周期，编号继续递增）。

所有 `accept`、`reject`、`rollback` 都锁定提案行；会改目标的操作同时锁定 Verified Query 行（悲观写锁），配合 `expectedLockVersion` 与字段前置条件，避免并发决策、覆盖较新编辑或丢失 `useCount` 更新。`use`、目标的编辑/校验等写路径也使用目标写锁串行化。

## 6. 审计、权限与可追溯

- **API 权限**：`GET /api/evolution/**` 可读；`POST .../proposals/*/validate` 需要 EXECUTE（ADMIN 亦可）；`accept` / `reject` / `rollback` 需要 ADMIN；其余 `/api/evolution/**` 的写接口（如修复引用、推断 join）需要 ADMIN。反馈提交权限沿用 `/api/feedback` 的原有规则。
- **租户隔离**：提案、修订、验证尝试均带 `tenant_id`，查询、统计与决策按当前认证上下文租户解析，不跨租户读取或修改；跨租户 ID 统一按不存在处理。
- **审计事件**：`EVOLUTION_PROPOSAL_CREATED`、`EVOLUTION_PROPOSAL_REINFORCED`、`EVOLUTION_VALIDATE`（SUCCESS/FAILED）、`EVOLUTION_ACCEPT`、`EVOLUTION_REJECT`、`EVOLUTION_ROLLBACK`，包含修订号、状态、hunk 列表或原因等摘要。反馈侧另有 `FEEDBACK_SUBMIT`、`FEEDBACK_REPLAY`。
- **验证上下文只收认证资产**：`VerifiedQueryService.context` 的实体/指标关联与向量召回均先筛选 `VERIFIED`，DRAFT、被回滚的查询不会作为 few-shot 注入 Agent 上下文。
- **MCP 同源治理**：本地 MCP 服务通过同一 HTTP API 暴露概览、指标、分页列表、详情、预检与决策工具；不绕过权限、不直连数据库、不在 MCP 进程另存状态。

## 7. 配置与持久化

```yaml
dataagent:
  evolution:
    usage-promotion-threshold: ${DATAAGENT_EVOLUTION_USAGE_PROMOTION_THRESHOLD:3}
```

环境变量 `DATAAGENT_EVOLUTION_USAGE_PROMOTION_THRESHOLD` 可调整显式复用晋级阈值；服务端至少取 1。冷却期也以同一阈值的「新复用次数」为单位。

Flyway 迁移逐步增加：

- `V17__governed_self_evolution.sql`：
  - `evolution_proposal`：租户、种类、目标、标题/理由、语义指纹、补丁与证据 JSON、审核与预检状态、校验绑定哈希、出现次数、决策人/时间/说明、锁版本；
  - `evolution_revision`：租户、提案、递增修订号（提案内唯一）、动作、actor、摘要、补丁 JSON、前后状态快照。
- `V18__verified_evolution_governance.sql`：
  - `evolution_proposal` 新增 `validated_target_hash`、`validated_target_state`、`decision_use_count`、`rolled_back_by`、`rolled_back_at`、`rollback_note`，以及按租户/种类/目标/状态/决策时间的索引；
  - `agent_feedback` 新增 `submission_key`（唯一索引）、`replay_count`、`evolution_proposal_id`、`domain`。
- `V19__evolution_validation_attempts.sql`：
  - `evolution_validation_attempt`：租户、提案、`attempt_number`、结果、actor、消息、SQL 文本与哈希、目标快照哈希、变化字段、行数、耗时、创建时间；唯一约束 `(proposal_id, attempt_number)` 与租户时间索引。

## 8. Studio 使用方式

在 Studio 工具栏点击「自进化」，打开「自进化治理 · 反馈驱动的受控演化」：

1. 顶部概览按当前租户统计待人工审阅、已采纳、已部分采纳、已驳回、已回滚，以及**当前仍有效**的通过数、失败数、待预检数与已失效数；总数来自服务端聚合。
2. 可展开「收起/查看治理指标」：采纳率、回滚率、平均决策耗时、平均回滚耗时、待审超过 24 小时数量、当前待审年龄、按处理人的批准/驳回/回滚吞吐，以及近 14 个 UTC 自然日的新建/批准/驳回/回滚趋势。指标只读持久化提案，不执行 SQL。
3. 审核队列使用服务端分页（`page`/`size`）、状态标签、信号种类下拉与关键词搜索（标题、理由、证据文本）；上一页/下一页、筛选与搜索状态保持一致，清空搜索恢复列表。
4. 左侧列表展示当前页提案；右侧展示审核者当前看到的目标上下文、触发证据与每个 hunk 的「变更前 / 变更后」对照。目标内容取自服务端实时数据，不信任客户端回传。
5. 预检状态区用颜色区分：绿色「只读预检有效」（新鲜且与当前目标一致）、琥珀色「预检已失效 · 需重新预检」（列出变化字段并仍可重新预检）、红色「预检未通过」、中性「尚未预检」。失效的通过结论不可用于采纳。
6. 「预检记录」面板倒序列出每次尝试（编号、通过/未通过、服务端消息、actor、时间、行数、耗时、变化字段），并可为每条展开「本次执行 SQL」；决策不会删改面板历史。
7. 只有 `PENDING` 且预检新鲜通过时可勾选要应用的补丁，按钮实时显示「采纳并应用」或「采纳所选 x/y」；预检已失效或未通过时采纳按钮不会出现，阻止提交必然被拒绝的请求。
8. 驳回必须填写说明，否则按钮禁用；采纳/回滚说明可选。已采纳/部分采纳的提案显示「回滚到采纳前」与原始批准记录；已拒绝、已回滚的提案不再显示决策按钮，只能查看处理说明与修订历史。
9. 决策携带打开详情时的 `lockVersion`；若期间被其他操作推进，界面提示冲突并刷新。

单页与 DSH 侧栏使用同一构建产物。接口细节见 [API.md](API.md#23-受控自进化治理)。

## 9. 验证记录（2026-12-21）

以下为十轮优化结束、最终代码重新打包后的验证结果；测试使用独立 H2 内存/文件库、合成数据与本地开发 Token，不代表真实生产流量或线上准确率。

- **后端测试**：`mvn -q test` 全量 **105 个测试，0 failures / 0 errors / 0 skipped**（60 个集成测试 + 45 个其他测试）。新增覆盖：服务端归因且忽略伪造 `reviewer`、全量/部分采纳、`expectedLockVersion` 冲突不改状态、反馈幂等重放/同键异内容冲突、冷却期需完整新复用、回滚保留原批准记录、完整快照失效检测、基线漂移在预检阶段失败、驳回/回滚后验证账本不被改写、按租户隔离的分页/搜索/概览/指标不串数据等。
- **真实进程 REST/浏览器端到端**：用打包后的可执行 jar 在隔离端口 `18081` 启动独立实例，播种 21 条验收提案（含待审新鲜/漂移、已采纳、部分采纳、驳回、回滚等状态），再用真实 Chrome（Playwright，1500×1600）驱动同一 Studio 页面。验证了治理指标渲染与折叠（11.1% 采纳率、33.3% 回滚率、18 次决策、按 actor 吞吐、14 个日桶）、服务端分页请求 `page=0/1&size=20`、筛选与搜索真实请求、新鲜通过可操作、失效通过不可采纳、重新预检因基线漂移 `FAILED` 且账本保留先前的绿色通过、零页面脚本错误、零非预期 4xx/5xx。上方两张截图均取自该轮验证。
- **MCP 真实 stdio 冒烟**：连接默认端口 `18080` 的最终 jar，`tools/list` 暴露 77 个工具，其中 6 个治理工具；一次独立运行的提案经 MCP 提交（同键重试只生成一个 PENDING）、连续两次只读预检各自追加尝试（`lockVersion` 从 0 推进到 2，两次均 PASSED 且哈希一致）、过期版本决策返回 `409 EVOLUTION_VERSION_CONFLICT` 且无副作用、部分采纳后回滚仍保留两次尝试与原始批准记录、指标反映 `demo` 的处理吞吐、零直接 RPC 失败。

## 10. 边界与后续

本次交付的是**可审计的受控自进化最小闭环**，不是无监督自治：

- 只治理 Verified Query 的状态晋级与溯源备注；不会自动修改 SQL 文本、改写提示词、切换 RSI harness 或修改 Ontology 定义。
- 预检≠业务正确：它只证明 SQL 可执行、补丁基线适用。没有用对照评测声称「答案准确率提升 N%」。
- 热度仅来自显式 `use`；要研究真实检索/回答采纳率，需要另建不夸大信号的隐式反馈采集与偏置校正。
- 回滚是原应用 hunk 的内容检查式逆操作；同一提案回滚后是终态，新的复用需重新积累冷却计数并生成新提案。尚未实现跨提案的多步事务补偿，也不支持修改目标 SQL 文本的任意补丁。
- 预检账本依赖关系型数据库事务；只读网关和元数据库仍是最终安全边界。生产应使用独立只读账号、短期身份与真实 RBAC/OIDC，并对存储的 SQL 证据实施脱敏和保留策略。
