# 受控自进化的十轮打磨记录

> 目标：参考 QwenPaw-Data 与 auto-ontology 的自主改进思路，让 DataAgent 能从真实使用信号中提出知识改进，同时做到**不自动改写、不伪造归因、不静默漂移、不丢历史、不重复入队、可回滚、可审计**。
> 范围：Verified Query 的状态晋级与反馈溯源备注。没有修改 SQL 正文、提示词或 harness，也没有用线上准确率作为卖点。

## 1. 起点：先找会出事的路径

优化前，仓库已能把纠错写入长期记忆并创建 DRAFT Verified Query，也能累计 `useCount`；缺的是「草稿 → 团队已验证资产」的治理闭环。第一版闭环跑通后，用独立 H2 实例和真实 HTTP 请求做了基线探针，刻意尝试绕过治理，结果成为后续轮次的输入：

| 基线探针 | 观察到的结果 | 风险 |
| --- | --- | --- |
| 请求体伪造 `reviewer: spoofed-reviewer` 后采纳 | `decidedBy` 与修订 actor 都变成伪造值，真实认证主体是 `demo` | 审计归因不可信 |
| 回滚后检查原批准记录 | `resolutionNote` 被改成 `rolled back`，原批准说明丢失 | 审批历史被撤回动作覆盖 |
| 对最近回滚的 `USAGE_PROMOTION` 再调用一次 `use` | `useCount=4` 时立刻出现新的 PENDING 提案 | 历史热度让被否决提案无限复活；旧账本可能长期残留误导入队 |
| 同一反馈重发两次 | 生成两个不同草稿、两个记忆与提案 ID | 客户端重试放大噪声、重复数据 |
| 预检通过后只修改目标 `notes` 再采纳 | `validationStatus` 仍是 `PASSED`，列表不显示已失效；直到采纳才 `409` | 审核者看到绿色通过却无法应用；旧结论没有新鲜度信息 |

这些是**合成验收数据上的缺陷复现**，不是生产事故。十轮改动围绕这些可验证的问题展开；每轮都用新增回归测试或真实进程冒烟确认，而不是只改文档。

## 2. 十轮总览

| 轮次 | 主题 | 核心改动 | 直接验证 |
| --- | --- | --- | --- |
| R1 | 治理闭环 | 反馈与显式复用生成提案；字段级 hunk、只读预检、预检门禁、全量/部分采纳、驳回、内容检查式回滚、修订/审计、Studio 面板 | 生命周期集成测试；独立 jar REST 冒烟 |
| R2 | 身份、幂等与账本语义 | 决策/预检 actor 改取认证主体；`submissionKey` 重放幂等；驳回原因必填；回滚保留原批准字段；overview 聚合 | 伪造 reviewer 无效、重放不新增资产、同键异内容冲突、回滚后原批准记录仍在 |
| R3 | 预检新鲜度与漂移 | 通过时保存 SQL/数据源与规范目标快照哈希；读取时计算 `validationFreshness`；notes 等变化立即 `STALE`；基线漂移在预检阶段显式失败 | 改 SQL → 失效；只改 notes → 同样失效；改 `before` 对应字段 → 重新预检 `FAILED`、采纳被拒 |
| R4 | 并发与冷却 | 提案/目标悲观写锁；`use` 与加一原子串行，避免丢计数或重复待审；驳回/回滚记录 `decisionUseCount`，需完整阈值的新复用才能再入队 | 并发成功复用后计数不丢、待审仍唯一；驳回与回滚后的冷却边界测试 |
| R5 | 审核队列可用性 | 新增服务端分页/种类/关键词接口；Studio 增加状态计数、种类筛选、搜索、上一页/下一页与空状态 | MockMvc 分页过滤测试；真实浏览器检查请求参数与重置行为（R6–R9 继续扩展） |
| R6 | 乐观并发 | `ProposalView.lockVersion` 作为内容无关的版本；`accept`/`reject`/`rollback` 接受可选 `expectedLockVersion`；过期版本 `409 EVOLUTION_VERSION_CONFLICT` 且无写入 | 旧版本采纳/驳回/回滚均冲突；预检推进版本后旧视图不能决策；冲突后数据库状态不变 |
| R7 | 治理指标 | `GET /metrics`：采纳率、回滚率、平均决策/回滚耗时、待审超 24 小时、最老待审年龄、按操作者吞吐、近 14 个 UTC 自然日新建/批准/驳回/回滚趋势；Studio 可折叠概览 | 合成提案验证分母、批准与回滚分日记账、回滚不抹批准、租户隔离；真实浏览器核对渲染 |
| R8 | MCP 同源治理 | 新增六个只读/决策工具：概览、指标、分页列表、详情、只读预检、人工决策；强制带 `expectedLockVersion`，不绕过 REST 权限 | 真实 stdio MCP 冒烟：`tools/list` 77 个工具；MCP 内走完预检、过期冲突、部分采纳、回滚，零 RPC 错误 |
| R9 | 追加式预检账本 | 新增 `evolution_validation_attempt`：每次 `validate`（通过、SQL 失败、基线漂移失败、异常）都追加一行；详情返回完整记录；Studio 展示历史与本次执行 SQL | 集成测试验证 `PASSED → FAILED → PASSED` 三次尝试保留，采纳/回滚后仍三条；浏览器验证红色失败与绿色历史并存 |
| R10 | 可读性、端到端与交付 | 重写接口契约、治理说明与本记录；确认 README 测试数/工具数；最终全量测试、真实进程浏览器/MCP 验证、仓库提交与推送 | 全量 105 测试通过；浏览器零脚本异常；MCP 零 RPC 错误；文档截图来自真实构建 |

> 说明：R1–R10 是累计的功能与可靠性打磨；并非每一轮都带来新的用户可见界面，也不是自动修改自身代码的 RSI 实验。报告中的数字来自固定合成种子、独立 H2 与本地真实进程，不可外推为生产准确率或业务收益。

## 3. 关键轮次细节

### R1–R2：先让闭环成立，再让它说真话

- **提案不自动生效**：反馈提交后目标仍是 `DRAFT`；采纳前必须 `PASSED`，预检只读执行目标 SQL，不写目标；驳回不要求预检但原因必填；回滚之前要逐字段确认没有新的人工编辑。
- **服务端归因**：`actor()` 只读安全上下文。`EvolutionDtos.AcceptRequest` 与 `DecisionRequest` 不再包含 `reviewer`；旧客户端多余字段被忽略。`decidedBy`、`RevisionView.actor`、`ValidationAttemptView.actor`、`rolledBackBy` 与审计都由同一主体产生。
- **重放幂等**：显式 `submissionKey` 以租户为作用域；同键同内容返回原结果并递增 `replayCount`，同键异内容 `409`。未给键时使用内容指纹，使相同请求的自然重试也不重复写入。重放记 `FEEDBACK_REPLAY`；幂等不是「静默成功」，调用者可以通过 `replayed` 区分。
- **回滚是覆盖层**：批准信息保持原样，撤回写入独立的 `rolledBackBy/rolledBackAt/rollbackNote`；修订表保留 `APPLY` 与 `ROLLBACK` 两条。指标据此同时记得「何时批准」与「何时回滚」。
- **回归证据**：`governedEvolutionFeedbackLifecycleRequiresPreflightAndAdminThenRollsBack`、`evolutionAuthenticatesActorAndPreservesOriginalApprovalOnRollback`、`feedbackSubmissionIsIdempotentForContentAndExplicitKeys`、`rollbackRefusesToOverwriteNewerHumanEdits`。

### R3：只哈希 SQL 不够，预检必须回答「对哪个版本通过」

第一版仅绑定数据源与 SQL，导致改备注后仍显示通过。现在区分三条链：

1. **执行绑定**：SQL 文本 + 数据源哈希，记录真正执行过的语句摘要；
2. **目标快照**：对规范化目标内容计算哈希，覆盖 `id/question/sqlText/datasourceId/metricId/entityId/status/notes/owner/tags/expectedColumns`，不包含 `useCount` 等遥测字段；
3. **补丁基线**：每个 hunk 的 `before` 必须等于目标当前字段值；SQL 能跑不代表旧补丁还能应用。

`validationFreshness` 是读模型动态计算，不落库；每次 `overview`/`metrics` 的新鲜通过数也用同一逻辑，不依赖前端缓存。`STALE` 与 `FAILED` 分开：前者表示旧通过还在但不再可信、可重新预检；后者表示最近一次预检确实没有通过。只改 SQL 时重新预检可恢复；人工改了被补丁引用的字段时，重新预检仍会 `FAILED` 并指出字段，必须恢复基线或驳回后重新反馈。

- **回归证据**：`evolutionRefusesStaleSqlAfterValidation`、`evolutionRefusesPatchWhoseBaselineChangedAndAllowsPartialApply`、`evolutionReviewQueueSupportsServerSideFiltersPaginationAndValidation`。

### R4–R6：并发审核下，不丢、不重、不覆盖

- **原子复用**：`VerifiedQueryRepository.findForUpdate` 悲观写锁；`use` 在锁内加一并评估晋级。`concurrentSuccessfulReuseNeitherLosesCountsNorDuplicatesPendingProposals` 并发发起成功复用，断言最终计数等于成功次数且只有一个待审提案。
- **只强化待审**：达到阈值之后继续复用只增强原 PENDING，不会每次生成新提案；同一语义补丁的指纹不含动态证据文字。
- **冷却期**：处置时记录当前使用次数，之后窗口内的历史 `useCount` 不算新证据；需新积累一个完整阈值（默认 3）才再生成，并带 `priorProposalId` / `priorResolution` / `freshReuses`。测试覆盖回滚与驳回后的边界，避免一用就复活。
- **全量校验先于写入**：`accept` 在锁内先检查版本、状态、预检新鲜度、全部 hunk ID 与全部字段 `before`，之后才写目标与修订；任何失败都不留下半应用的补丁。
- **版本令牌**：`lockVersion` 随预检与每次决策递增；R6 加入 `expectedLockVersion`。它不是依赖客户端时钟，也不是把旧笔记覆盖掉的「最后写入获胜」，而是让审核者明确知道自己的视图已过期。没有 `expectedLockVersion` 的旧调用仍受服务端锁、状态机与字段前置条件保护。
- **回归证据**：`staleReviewerVersionIsRejectedBeforeAnyDecisionMutation`、`concurrentSuccessfulReuseNeitherLosesCountsNorDuplicatesPendingProposals`、`revokedUsagePromotionNeedsAFullThresholdOfFreshReusesAfterRollbackAndReject`、`evolutionRefusesPatchWhoseBaselineChangedAndAllowsPartialApply` 的回滚冲突断言。

### R5、R7：让审核者看清队列与吞吐，而不是堆一屏卡片

- **服务端队列**：`GET /proposals/page` 支持状态、种类、关键词、页码、页大小；后端限制最多 100 条，拒绝把全量数据拉到浏览器过滤。旧 `GET /proposals` 保留，避免破坏兼容客户端。Studio 的下一页/上一页发出真实的 `page=1&size=20` / `page=0&size=20` 请求；改变筛选或搜索会回到第一页；清空搜索恢复完整结果。
- **概览防误导**：`validatedPassed` 只算仍然新鲜的通过；另有 `staleValidations`。Studio 顶部显示「预检仍有效 / 未通过 / 仍待预检 / 已失效」而不是把所有历史 `PASSED` 混在一起。
- **指标定义显式化**：
  - 采纳率 `(accepted + partiallyAccepted) / (accepted + partiallyAccepted + rejected)`，回滚率 `rolledBack / (accepted + partiallyAccepted + rolledBack)`；无样本返回 `0.0`，不入除零陷阱。比例四舍五入到 4 位小数。
  - 平均决策耗时按原始 `decidedAt`；平均回滚耗时是 `rolledBackAt - decidedAt` 的均值；无样本为 `null`，不伪装为 0 秒。
  - 回滚后的提案仍是「曾批准」，批准事件留在原批准日，回滚事件另记当天；这样趋势不会因为后来撤回而篡改历史。
  - 14 个 UTC 日桶旧→新；`pendingOver24h` 与 `oldestPendingAgeSeconds` 只看当前待审；`byActor` 反映集中度而非绩效结论。
- **真实浏览器证据**（R9 最终构建，隔离实例 `18081`，21 条合成提案）：治理指标显示采纳率 11.1%、回滚率 33.3%、平均决策耗时 0.0 秒、16 条驳回与 1 条回滚、按 `demo` 的吞吐与 14 天趋势；页面发出 10 个真实列表请求，含分页、状态过滤、种类过滤、中文关键词搜索，零脚本异常、零非预期 4xx/5xx。数字仅用于验证计算和渲染路径。

### R8：MCP 是同一治理面的另一个入口

新增工具（全部在 `mcp-server/server.js`，通过现有 `api()` 调 REST）：

| 工具 | 作用 | 权限/副作用 |
| --- | --- | --- |
| `dataagent_evolution_overview` | 当前租户治理概览 | 只读 |
| `dataagent_evolution_metrics` | 治理指标与 14 天趋势 | 只读，不执行 SQL |
| `dataagent_list_evolution_proposals` | 服务端分页、状态/种类过滤、关键词 | 只读 |
| `dataagent_get_evolution_proposal` | 当前目标、补丁、证据、预检账本与修订 | 只读 |
| `dataagent_validate_evolution_proposal` | 只读 SQL 预检并追加尝试 | 需 EXECUTE；不改变目标与提案状态 |
| `dataagent_decide_evolution_proposal` | `accept`/`reject`/`rollback` | 需 ADMIN；必须带刚读取的 `expectedLockVersion`，不自动采纳 |

MCP 决策工具要求显式传入 `expectedLockVersion`，过期返回 409 时提示先刷新提案再让用户确认，不盲目重试；`reject` 必须写原因，`accept`/`rollback` 的原因可选。最终一次真实 stdio 冒烟连接默认端口 `18080` 上的最终 jar：工具总数 77、治理工具 6；从 MCP 提交反馈只生成一个 PENDING，连续两次预检产生两条 PASSED 尝试且 `lockVersion` 前进，拿旧版本采纳得到 `409 EVOLUTION_VERSION_CONFLICT` 且无副作用，随后用新版本部分采纳并回滚，两次预检与原批准记录完整保留；指标反映 `demo` 的操作，零直接 RPC 错误。

### R9：失败的预检也必须留下证据

仅保留「最近结论」会丢失审核过程中最有用的问题：这个补丁是不是反复试过？之前为什么能过？目标在哪一步被改动？因此增加 `evolution_validation_attempt`：

- 预检在事务中执行，通过、SQL 错误、异常与基线漂移都会在返回前写入尝试行；`attemptNumber` 在提案内从 1 连续递增，唯一约束 `(proposal_id, attempt_number)`。
- 尝试行保存 `outcome`、`actor`、`message`、`sqlText`、`sqlHash`、`targetHash`、`changedFields`、`rowCount`、`elapsedMs`、`createdAt`。没有更新或删除它的 API；`accept`、`reject`、`rollback` 均不改写。
- `ProposalView.validationAttempts` 升序返回完整记录，`ProposalView.validationFreshness` 仍只表达当前结论是否可用；UI 倒序展示编号、状态、消息、执行者、时间、行数、耗时、变化字段，并可展开每条「本次执行 SQL」。
- 自动化测试 `validationAttemptsFormAnAppendOnlyAuditTrailAcrossPreflights` 覆盖第一条通过、第二条因漂移失败、恢复后第三条通过，序列 `[1,2,3]` 与 `[PASSED,FAILED,PASSED]` 保持；随后采纳和回滚后仍为 3 条。真实浏览器从绿色通过状态重新预检，因 `notes` 被改而失败：顶部状态转红且没有采纳按钮，账本同时显示红色 `#2 未通过` 与保留的绿色 `#1 通过`，概览失败数与待审待预检数同步变化。

## 4. 最终验证清单

| 层面 | 命令/方式 | 结果 |
| --- | --- | --- |
| 后端全量测试 | `mvn -q test`（H2，最终代码） | **105 tests，0 failures，0 errors，0 skipped**；其中 `DataAgentIntegrationTest` 60 个，其余 45 个 |
| 前端生产构建 | `npm run build`（studio，含 DSH 侧栏产物） | Vite 构建成功；后端资源与 `dsh-plugin/client.js` 已更新 |
| 真实 REST/UI | 最终 jar + 独立 `18081` 实例 + Chrome/Playwright 1500×1600 | 21 条验收提案，分页/筛选/搜索/指标/新鲜通过/漂移失败/预检账本全部通过；截图见 [治理面板](images/self-evolution-governance.png) 与 [预检失败及历史](images/self-evolution-validation-ledger.png) |
| MCP stdio | `node backend/target/mcp-evolution-smoke.mjs` 对默认 `18080` 最终 jar | 六个工具可见；原生 MCP 流程的提交、双预检、版本冲突、部分采纳、回滚与指标断言全部通过，零 RPC 错误 |
| 仓库 | `git status` / `git diff` / 远程核对 | 仅提交本次源码、迁移、测试与文档；运行产物、H2 文件、截图草稿与临时冒烟脚本不入库 |

**边界重申**：所有验收使用本地开发 Token 与合成数据；预检验证的是可执行性与基线适用性，不替代业务负责人对口径的判断。本次没有生产流量、没有在线准确率提升结论，也没有自动采纳或自动修改系统提示的能力。剩余方向见 [SELF-EVOLUTION.md](SELF-EVOLUTION.md#10-边界与后续)。
