# DataAgent Cloud API

Base URL：`http://127.0.0.1:8080`  
鉴权：除 `/api/health` 外，`/api/**` 需要：

```http
X-API-Key: dataagent-dev-token
# 或
Authorization: Bearer dataagent-dev-token
```

可选审计用户：

```http
X-User-Id: zhangsan
```

> Swagger UI：`/swagger-ui.html`；OpenAPI JSON：`/v3/api-docs`。

## 1. 健康检查

### `GET /api/health`

无需鉴权。

```json
{
  "status": "UP",
  "service": "dataagent-cloud",
  "version": "0.1.0",
  "time": "2026-10-25T17:35:44Z"
}
```

## 2. 数据源

### `GET /api/datasources`

```json
{
  "items": [
    {
      "id": "a97c89b4-db51-442c-b127-37230a2f9367",
      "name": "Demo 销售库",
      "dialect": "H2",
      "jdbcUrl": "jdbc:h2:mem:dataagent_demo;DB_CLOSE_DELAY=-1;MODE=PostgreSQL",
      "username": "sa",
      "readOnly": true,
      "maxRows": 500,
      "queryTimeoutSeconds": 15,
      "description": "内置演示库",
      "passwordSet": false,
      "createdAt": "2026-10-25T17:35:21Z"
    }
  ]
}
```

### `POST /api/datasources`

```json
{
  "name": "订单生产库（只读）",
  "dialect": "POSTGRESQL",
  "jdbcUrl": "jdbc:postgresql://db.internal:5432/orders",
  "username": "readonly",
  "password": "******",
  "readOnly": true,
  "maxRows": 500,
  "queryTimeoutSeconds": 15,
  "description": "订单域只读"
}
```

- `dialect`：`POSTGRESQL` / `MYSQL` / `H2`（可省略，由 URL 推断）。
- 允许的 URL 前缀：`jdbc:postgresql:`、`jdbc:mysql:`、`jdbc:mariadb:`、`jdbc:h2:`。
- 密码加密后存储，响应不返回密码。

### `GET /api/datasources/{id}`

### `PUT /api/datasources/{id}`

请求体同创建；`password` 为空表示不修改密码。

### `DELETE /api/datasources/{id}`

`204 No Content`。

### `POST /api/datasources/{id}/test`

```json
{
  "ok": true,
  "latencyMs": 12,
  "message": "连接成功",
  "databaseProduct": "H2",
  "databaseVersion": "2.3.232"
}
```

## 3. 元数据

### `GET /api/datasources/{id}/schemas`

```json
{ "schemas": ["PUBLIC"] }
```

### `GET /api/datasources/{id}/tables?schema=PUBLIC&q=order`

```json
{
  "tables": [
    { "schema": "PUBLIC", "name": "SALES_ORDERS", "type": "BASE TABLE", "remarks": null }
  ]
}
```

### `GET /api/datasources/{id}/tables/{schema}/{table}`

```json
{
  "schema": "PUBLIC",
  "name": "SALES_ORDERS",
  "type": "BASE TABLE",
  "remarks": null,
  "columns": [
    {
      "name": "ID",
      "typeName": "BIGINT",
      "jdbcType": -5,
      "ordinal": 1,
      "nullable": false,
      "primaryKey": true,
      "defaultValue": null,
      "remarks": null
    }
  ],
  "indexes": [
    { "name": "IDX_SALES_DATE", "unique": false, "columns": ["ORDER_DATE"] }
  ]
}
```

## 4. SQL 执行

### `POST /api/sql/execute`

```json
{
  "datasourceId": "a97c89b4-db51-442c-b127-37230a2f9367",
  "sql": "SELECT * FROM sales_orders WHERE status = 'PAID' LIMIT 20",
  "maxRows": 20,
  "timeoutSeconds": 10,
  "includePlan": true,
  "problem": "订单列表慢",
  "tags": "order,list"
}
```

响应：

```json
{
  "queryId": "49a5267f-cf80-4ff2-9d97-d28d488844eb",
  "status": "SUCCESS",
  "columns": [
    { "name": "ID", "label": "ID", "typeName": "BIGINT", "javaType": "java.lang.Long", "jdbcType": -5 }
  ],
  "rows": [[1, 1001, 3, "2025-03-01", 2, 399.00, "PAID", "APP"]],
  "rowCount": 1,
  "truncated": false,
  "elapsedMs": 12,
  "fetchMs": 1,
  "plan": {
    "format": "TEXT",
    "raw": "/* PUBLIC.SALES_ORDERS.indexScan ... */",
    "summary": "H2 plan | SALES_ORDERS",
    "insights": [
      { "level": "INFO", "code": "PLAN_OK", "title": "未发现明显计划告警", "detail": "..." }
    ],
    "explainMs": 1
  },
  "message": null,
  "executedAt": "2026-10-25T17:35:48Z"
}
```

- `status`：`SUCCESS` / `ERROR`；数据库错误也返回 200 + `ERROR`，并写入历史。
- 只读校验失败返回 `403 SQL_NOT_ALLOWED`。
- 超过 `maxRows` 时 `truncated=true`。
- `includePlan` 默认 `false`；Studio 的“运行”会显式传 `true`，云端慢查询（默认 >=500ms）也会自动补计划。执行计划单独调用更清晰。

### `POST /api/sql/explain`

```json
{
  "datasourceId": "...",
  "sql": "SELECT * FROM sales_orders WHERE status = 'PAID'"
}
```

响应：

```json
{
  "queryId": "...",
  "plan": {
    "format": "POSTGRES_JSON",
    "raw": "[{\"Plan\":{...}}]",
    "summary": "Root: Seq Scan on sales_orders | Total Cost: 1500 | Estimated Rows: 12000",
    "insights": [
      { "level": "HIGH", "code": "PG_SEQ_SCAN", "title": "全表扫描", "detail": "..." }
    ],
    "explainMs": 3
  }
}
```

### `POST /api/sql/validate`

```json
{ "datasourceId": "...", "sql": "select 1" }
```

```json
{ "valid": true, "message": "SQL 通过只读校验", "statementType": "SELECT" }
```

## 5. 历史与统计

### `GET /api/history?datasourceId=&solved=&q=&page=0&size=20`

```json
{
  "items": [
    {
      "id": "...",
      "datasourceId": "...",
      "datasourceName": "Demo 销售库",
      "dialect": "H2",
      "userId": "demo",
      "kind": "QUERY",
      "sqlText": "SELECT ...",
      "status": "SUCCESS",
      "durationMs": 1860,
      "fetchMs": 22,
      "rowCount": 8,
      "truncated": false,
      "errorMessage": null,
      "planRaw": null,
      "planFormat": null,
      "problem": "大促期间 GMV 变慢",
      "tags": "慢查询,聚合",
      "solved": true,
      "knowledgeId": "...",
      "createdAt": "2026-10-25T15:35:00Z"
    }
  ],
  "total": 1,
  "page": 0,
  "size": 20,
  "totalPages": 1
}
```

列表不返回计划原文；单条详情返回。

### `GET /api/history/{id}`

```json
{
  "execution": { "...": "同上，planRaw/planFormat 有值" },
  "knowledge": [ { "...": "关联知识条目" } ]
}
```

### `PATCH /api/history/{id}/solve`

```json
{
  "title": "按城市统计 GMV：YEAR(order_date) 导致索引失效",
  "problem": "大促期间按城市统计 GMV 变慢",
  "rootCause": "WHERE 对索引列使用 YEAR()，无法范围扫描",
  "optimizationSteps": "1. 改为半开区间\n2. 确认 order_date 索引\n3. EXPLAIN 对比",
  "optimizedSql": "SELECT ... WHERE order_date >= '2025-01-01' AND order_date < '2026-01-01'",
  "tags": "慢查询,聚合,索引失效",
  "afterDurationMs": 380
}
```

响应：

```json
{
  "queryId": "...",
  "knowledgeId": "...",
  "knowledge": { "...": "KnowledgeView" }
}
```

### `PATCH /api/history/{id}/note`

```json
{ "problem": "问题描述", "tags": "tag1,tag2" }
```

### `GET /api/stats/overview`

```json
{
  "totalQueries": 12,
  "queriesToday": 9,
  "averageDurationMs": 555.5,
  "p95DurationMs": 1860,
  "slowQueries": 1,
  "solvedQueries": 2,
  "knowledgeCount": 3,
  "datasourceCount": 1,
  "recentQueries": [],
  "slowestQueries": []
}
```

## 6. 知识库

### `GET /api/knowledge?q=&dialect=&tag=&page=0&size=20`

```json
{
  "items": [
    {
      "id": "...",
      "title": "按城市统计 GMV：YEAR(order_date) 导致索引失效",
      "problem": "...",
      "sqlText": "...",
      "optimizedSql": "...",
      "dialect": "H2",
      "tags": "慢查询,聚合,索引失效",
      "planSummary": "...",
      "rootCause": "...",
      "optimizationSteps": "...",
      "beforeDurationMs": 1860,
      "afterDurationMs": 380,
      "author": "demo",
      "sourceQueryId": "...",
      "usageCount": 3,
      "createdAt": "...",
      "updatedAt": "..."
    }
  ],
  "total": 1,
  "page": 0,
  "size": 20,
  "totalPages": 1
}
```

### `GET /api/knowledge/{id}`

### `POST /api/knowledge`

```json
{
  "title": "标题",
  "problem": "问题",
  "sqlText": "SELECT ...",
  "optimizedSql": "SELECT ...",
  "dialect": "POSTGRESQL",
  "tags": "tag1,tag2",
  "planSummary": "...",
  "rootCause": "...",
  "optimizationSteps": "...",
  "beforeDurationMs": 1200,
  "afterDurationMs": 200,
  "sourceQueryId": "..."
}
```

### `PUT /api/knowledge/{id}`

同创建。

### `POST /api/knowledge/{id}/use`

引用次数 +1，返回最新条目。

### `DELETE /api/knowledge/{id}`

`204 No Content`。

### `POST /api/knowledge/accumulate`

触发长期知识库累积（也可由每日 `@Scheduled` cron 自动触发）：

```json
{"minFrequency": 3, "trigger": "MANUAL"}
```

- 把出现次数 ≥ `minFrequency` 的高频成功 SQL 指纹自动提升为知识条目（标题取 problem 或 `SQL: ...`，自动带 tags、dialect、耗时、作者、sourceQueryId），并把对应执行记录标记为 solved + 关联 knowledgeId。
- 对知识条目按规范化 SQL（去空白、小写）去重合并：保留 usageCount 最高（其次最新）的条目，把重复条目的 usageCount 合并进去后删除。
- 返回 `{runId, trigger, minFrequency, promoted, merged, deduped, totalKnowledge, createdAt}`，并落库 `knowledge_accumulation_run`。

## 7. 数据导出

### `POST /api/export`

只读 SQL 结果导出为可下载文件（`csv` / `json` / `jsonl`）：

```json
{"datasourceId":"...","sql":"SELECT ...","format":"csv","maxRows":5000,"allowRisky":false}
```

- 复用查询网关（SQL guard、风险拦截、PII 脱敏、超时、熔断、并发配额），导出行即查询界面展示的脱敏行。
- 写文件到 `dataagent.export.export-dir`（默认 `./data/exports`），文件名 `export-{时间戳}-{指纹前8位}.{ext}`。
- 返回 `ExportView`（含 `downloadUrl = /api/export/{id}/download`）。

### `GET /api/export`

最近导出记录列表（top 20）。

### `GET /api/export/{id}`

单条导出记录。

### `GET /api/export/{id}/download`

下载导出文件（`Content-Disposition: attachment`，CSV `text/csv` / JSON `application/json`）。

### `GET /api/evolution/export-lab?rounds=10`

十轮性能实验室（导出 + 累积冷/暖对比），返回每项操作的 `coldMs` / `warmMedianMs` / `improvementPct`。

## 8. 决策模型

DataAgent 提供统一的决策模型门面，同时支持**本地规则**与**云决策模型**（通义 Token Plan `decision-model`）。

### `POST /api/decision`

对任意 `state` 内容做结构化判定，一次可混合多个 `questions` 并行评估：

```json
{
  "state": {"text": "加微信领红包 转账"},
  "provider": "local",
  "model": "decision-model",
  "questions": {
    "spam": {
      "type": "choice",
      "instructions": "是否垃圾广告",
      "criteria": {"spam": "加微信 转账 中奖", "pass": "正常订单"}
    }
  }
}
```

- `provider` 省略时取 `dataagent.decision.provider`；`local` 用内置规则（关键词打分，确定性、离线、无成本）；`cloud` 调用云端决策模型。
- `cloud` 需要 `dataagent.decision.enabled=true` 且已配置 `api-key`，否则 503 / 400。
- 三种题目类型：`choice`（选项 + 每选项概率 + confidence）、`score`（0–1 打分 + `legend`）、`noul`（0–1 概率）。
- 可选 `image`（单图 `{url}`）与 `images`（多图），用于图像判定；本地规则忽略图像。
- 返回 `{provider, model, answers, elapsedMs}`，`answers` 按题目 key 组织，每项含 `choice` / `probabilities` / `confidence`（或 `score` / `legend` / `probability`）。

### `GET /api/decision/status`

返回 `{enabled, provider, baseUrl, model, apiKeyConfigured, confidenceThreshold}`。

### 云决策模型对接（通义 Token Plan）

- 端点 `POST https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1/systemone`，鉴权 `Authorization: Bearer <套餐 API Key>`（前缀 `sk-sp-`）。
- 请求体 `{state, model:"decision-model", questions, image?, images?}`；响应 `answers` 按 key 返回结构化结果（无代码围栏、无自然语言，输出 token 小，适合高频调用）。
- 配置（`application.yml` / 环境变量）：`DATAAGENT_DECISION_ENABLED`、`DATAAGENT_DECISION_PROVIDER`、`DATAAGENT_DECISION_BASE_URL`、`DATAAGENT_DECISION_API_KEY`、`DATAAGENT_DECISION_MODEL`、`DATAAGENT_DECISION_CONFIDENCE_THRESHOLD`（默认 0.9）。
- 最佳实践：`confidence >= 阈值` 自动放行/隐藏，`< 阈值` 转人工（详见 `docs/DECISION-MODEL.md`）。

## 9. SQL 资产缓存

### `GET /api/sql-assets?q=&domain=&datasourceId=&page=0&size=20`

```json
{
  "items": [
    {
      "id": "...",
      "sqlText": "SELECT city, SUM(amount) FROM sales_orders ...",
      "businessProblem": "按城市分析大促 GMV，定位下滑来源",
      "domain": "销售",
      "tags": "GMV,城市",
      "datasourceId": "...",
      "author": "demo",
      "source": "EXECUTION",
      "executionCount": 3,
      "successCount": 3,
      "failureCount": 0,
      "avgDurationMs": 182,
      "lastDurationMs": 140,
      "knowledgeId": null,
      "firstSeen": "...",
      "lastSeen": "...",
      "semanticSyncedAt": "...",
      "createdAt": "...",
      "updatedAt": "..."
    }
  ],
  "total": 1,
  "page": 0,
  "size": 20,
  "totalPages": 1
}
```

### `GET /api/sql-assets/stats`

```json
{ "totalAssets": 8, "withBusinessProblem": 6, "withKnowledge": 2, "linkedToSemantic": 8 }
```

### `POST /api/sql-assets`

```json
{
  "sql": "SELECT ...",
  "businessProblem": "这条 SQL 要回答的业务问题",
  "domain": "销售",
  "tags": "GMV,渠道",
  "datasourceId": "..."
}
```

只缓存文本，不执行。执行过的只读 SQL 会自动 upsert。

### `POST /api/sql-assets/import`

```json
{
  "items": [
    { "sql": "SELECT ...", "businessProblem": "问题 A", "domain": "销售" },
    { "sql": "SELECT ...", "businessProblem": "问题 B", "domain": "财务" }
  ]
}
```

```json
{ "imported": 2 }
```

### `DELETE /api/sql-assets/{id}`

`204 No Content`。

## 10. 语义层

### `GET /api/semantic/overview`

```json
{
  "entities": 3,
  "metrics": 4,
  "terms": 4,
  "links": 29,
  "knowledgeLinked": 3,
  "assetsLinked": 8,
  "lastSync": { "...": "SyncRunView" },
  "recentRuns": []
}
```

### 实体

| Method | Path |
| --- | --- |
| GET | `/api/semantic/entities?q=&domain=` |
| POST | `/api/semantic/entities` |
| PUT | `/api/semantic/entities/{id}` |
| DELETE | `/api/semantic/entities/{id}` |

```json
{
  "name": "sales_order",
  "displayName": "订单",
  "domain": "销售",
  "description": "客户购买商品形成的交易订单",
  "physicalTables": "SALES_ORDERS",
  "synonyms": "订单,交易,order",
  "owner": "data-team",
  "tags": "核心实体,销售",
  "status": "ACTIVE"
}
```

### 指标

| Method | Path |
| --- | --- |
| GET | `/api/semantic/metrics?q=` |
| POST | `/api/semantic/metrics` |
| PUT | `/api/semantic/metrics/{id}` |
| DELETE | `/api/semantic/metrics/{id}` |

```json
{
  "name": "gmv",
  "displayName": "成交总额",
  "entityId": "...",
  "businessDefinition": "支付成功订单金额合计，退款是否抵扣以业务口径为准",
  "expression": "SUM(sales_orders.amount) WHERE status='PAID'",
  "dimensions": "日期,城市,渠道,商品类目",
  "synonyms": "GMV,成交额,销售额,营收",
  "owner": "data-team",
  "tags": "核心指标,销售",
  "status": "ACTIVE"
}
```

### 术语

| Method | Path |
| --- | --- |
| GET | `/api/semantic/terms?q=` |
| POST | `/api/semantic/terms` |
| PUT | `/api/semantic/terms/{id}` |
| DELETE | `/api/semantic/terms/{id}` |

```json
{
  "term": "大促",
  "definition": "促销活动期间，订单、成交与退款口径需要与日常区分",
  "synonyms": "促销,活动,大促",
  "relatedEntityId": "...",
  "relatedMetricId": "...",
  "owner": "data-team",
  "tags": "业务口径,销售",
  "status": "ACTIVE"
}
```

### 实体关系（Ontology）

| Method | Path |
| --- | --- |
| GET | `/api/semantic/relationships?q=` |
| POST | `/api/semantic/relationships` |
| PUT | `/api/semantic/relationships/{id}` |
| DELETE | `/api/semantic/relationships/{id}` |

```json
{
  "name": "sales_order_customer",
  "fromEntityId": "...",
  "toEntityId": "...",
  "relationshipType": "MANY_TO_ONE",
  "joinCondition": "sales_orders.customer_id = customers.id",
  "description": "每笔订单属于一个客户",
  "synonyms": "订单客户,order_customer",
  "owner": "data-team",
  "tags": "核心关系,销售",
  "status": "ACTIVE"
}
```

### `GET /api/semantic/context?q=GMV%20成交额&domain=销售`

返回匹配的实体/指标/术语、实体关系、已验证 Q→SQL，以及通过 AUTO/MANUAL 关联找到的知识条目和 SQL 资产。

### `POST /api/semantic/design`

```json
{
  "idea": "新增按城市和渠道拆解的 GMV 看板，支持按周对比",
  "domain": "销售",
  "datasourceId": "..."
}
```

返回：

```json
{
  "idea": "...",
  "domain": "销售",
  "entities": [],
  "metrics": [],
  "terms": [],
  "designAngles": ["业务目标...", "指标与口径...", "数据实体..."],
  "questions": ["统计粒度和时间范围是什么？"],
  "risks": ["历史 SQL 可能包含旧口径..."],
  "relatedKnowledge": [],
  "relatedAssets": [],
  "promptContext": "你是 DataAgent 的业务语义与数据产品设计助手..."
}
```

### 关联与同步

| Method | Path | 说明 |
| --- | --- | --- |
| GET | `/api/semantic/links?targetType=METRIC&targetId=...` | 语义对象关联的知识/资产 |
| GET | `/api/semantic/links/source?sourceType=KNOWLEDGE&sourceId=...` | 来源关联的语义对象 |
| GET | `/api/semantic/{targetType}/{targetId}/knowledge` | 关联知识 |
| GET | `/api/semantic/{targetType}/{targetId}/assets` | 关联 SQL 资产 |
| POST | `/api/semantic/sync` | 手动同步，返回 SyncRun |
| GET | `/api/semantic/sync/runs` | 最近同步记录 |

`targetType` / `sourceType` 取值：`ENTITY`、`METRIC`、`TERM`；来源：`KNOWLEDGE`、`SQL_ASSET`。

```json
{
  "id": "...",
  "triggerType": "MANUAL",
  "status": "SUCCESS",
  "startedAt": "...",
  "finishedAt": "...",
  "scannedAssets": 8,
  "scannedKnowledge": 3,
  "createdLinks": 29,
  "updatedLinks": 0,
  "removedLinks": 0,
  "message": "语义层与知识库同步完成"
}
```

## 11. 已验证查询（Verified Queries）

人工审核的 Q→SQL，作为语义层的 few-shot 示例和回归基线。

### `GET /api/verified-queries?q=`

```json
[
  {
    "id": "...",
    "question": "按城市统计大促 GMV",
    "sqlText": "SELECT c.city, SUM(o.amount) AS gmv ...",
    "datasourceId": "...",
    "metricId": "...",
    "entityId": "...",
    "tags": "GMV,城市,大促",
    "status": "VERIFIED",
    "owner": "demo",
    "notes": "日期使用半开区间",
    "expectedColumns": "CITY,GMV",
    "useCount": 2,
    "lastValidatedAt": "...",
    "lastValidationStatus": "SUCCESS",
    "lastDurationMs": 42,
    "lastError": null,
    "createdAt": "...",
    "updatedAt": "..."
  }
]
```

### `POST /api/verified-queries`

```json
{
  "question": "按城市统计大促 GMV",
  "sqlText": "SELECT ...",
  "datasourceId": "...",
  "metricId": "...",
  "entityId": "...",
  "tags": "GMV,城市",
  "status": "VERIFIED",
  "owner": "data-team",
  "notes": "口径说明"
}
```

### `PUT /api/verified-queries/{id}` / `DELETE /api/verified-queries/{id}`

更新 / 删除。

### `POST /api/verified-queries/{id}/validate`

只读执行 SQL，记录 `lastValidationStatus / lastDurationMs / expectedColumns / lastError`。

```json
{
  "query": { "...": "view" },
  "success": true,
  "rowCount": 12,
  "durationMs": 42,
  "message": null
}
```

### `POST /api/verified-queries/{id}/use`

使用次数 +1，返回最新 view。若目标不是 `VERIFIED` 且本次加一后达到 `dataagent.evolution.usage-promotion-threshold`（默认 3），服务端会强化或创建一条 `USAGE_PROMOTION` 待审提案；热度只产生候选，不会自动改变状态。达到阈值后的重复显式复用只强化同一个待审提案。

## 12. 长期记忆

### `GET /api/memory?q=&scope=&kind=&status=`

返回长期记忆，按 importance/updatedAt 排序。

```json
[
  {
    "id": "...",
    "scope": "DOMAIN",
    "scopeKey": "销售",
    "kind": "DECISION",
    "memoryKey": "aov.denominator",
    "content": "客单价分母使用支付客户数",
    "source": "USER",
    "confidence": 80,
    "importance": 70,
    "status": "ACTIVE",
    "tags": "客单价,客户数",
    "owner": "demo",
    "useCount": 0,
    "reinforcementCount": 1,
    "knowledgeId": null,
    "createdAt": "...",
    "updatedAt": "..."
  }
]
```

### `POST /api/memory`

```json
{
  "scope": "DOMAIN",
  "scopeKey": "销售",
  "kind": "DECISION",
  "key": "aov.denominator",
  "content": "客单价分母使用支付客户数",
  "source": "USER",
  "confidence": 80,
  "importance": 70,
  "tags": "客单价,客户数",
  "promoteToKnowledge": false,
  "knowledgeTitle": null,
  "sqlText": null
}
```

同一 `scope + scopeKey + key` 会强化已有记忆，而不是重复插入。

`promoteToKnowledge=true` 且提供 `sqlText` 时，同时创建知识库条目：

```json
{
  "memory": { "...": "MemoryView" },
  "knowledge": { "...": "KnowledgeView" }
}
```

### `GET /api/memory/overview`

```json
{
  "total": 5,
  "active": 5,
  "archived": 0,
  "knowledgeLinked": 1,
  "recent": []
}
```

### 其他

| Method | Path | 说明 |
| --- | --- | --- |
| GET | `/api/memory/{id}` | 详情 |
| PUT | `/api/memory/{id}` | 更新内容/置信度/重要性 |
| DELETE | `/api/memory/{id}` | 删除 |
| POST | `/api/memory/{id}/use` | 使用次数 +1 |
| POST | `/api/memory/{id}/archive` | 归档 |
| POST | `/api/memory/archive-expired` | 归档过期记忆 |

### `GET/POST /api/memory/candidates`

对话结束自动抽取的候选只进入审核队列，不直接入库。

```http
GET /api/memory/candidates?status=PENDING
POST /api/memory/candidates/extract
{
  "sessionId": "s-123",
  "domain": "销售",
  "summary": "以后 GMV 默认按支付成功订单统计。"
}
```

审核：

```http
POST /api/memory/candidates/{id}/approve
{
  "force": false,
  "promoteToKnowledge": false,
  "reviewedBy": "alice"
}

POST /api/memory/candidates/{id}/reject
{"reviewedBy": "alice", "reason": "口径不明确"}
```

`approve` 检测到冲突时返回 `approved=false + conflicts`；审核人确认后传 `force=true`。

### `POST /api/feedback`

```json
{
  "sessionId": "s-123",
  "question": "按城市统计 GMV",
  "originalSql": "SELECT city FROM sales_orders",
  "correctedSql": "SELECT city, SUM(amount) FROM sales_orders WHERE status = 'PAID' GROUP BY city",
  "correction": "按城市统计 GMV 时必须过滤 PAID",
  "domain": "销售",
  "rating": 5,
  "reviewer": "alice",
  "submissionKey": "client-retry-key-001"
}
```

返回：

```json
{
  "feedback": { "...": "FeedbackView" },
  "memory": { "...": "MemoryView" },
  "verifiedQuery": { "...": "VerifiedQueryView（DRAFT）" },
  "conflicts": [],
  "evolutionProposalId": "uuid-or-null",
  "replayed": false,
  "replayCount": 0
}
```

同一事务会为新的 DRAFT 生成（或强化）一条 `CORRECTION_CERTIFY` 待审提案，其 ID 由 `evolutionProposalId` 返回；`status` 仍是 `DRAFT`，必须经过只读预检和管理员采纳才会晋级为 `VERIFIED`。提案证据中的 `submittedBy` 取认证主体；请求里的 `reviewer` 是反馈来源的兼容标签，不参与治理决策归因。

`submissionKey` 可选、≤128 字符。同一租户内同键重放返回原来的反馈、记忆、草稿与提案：`replayed=true`、`replayCount` 为截至本次的重放次数，不重复生成资产，并写 `FEEDBACK_REPLAY` 审计事件；同键但请求内容不同返回 `409 FEEDBACK_IDEMPOTENCY_CONFLICT`。省略该键时，服务端按租户与规范化请求内容生成确定性内容指纹，同一内容重复提交同样按重放处理。详见 [受控自进化](SELF-EVOLUTION.md)。

## 13. 运维可观测与 SRE 基准

### `GET /api/ops/overview`

```json
{
  "status": "UP",
  "time": "...",
  "uptimeSeconds": 3600,
  "queriesToday": 3,
  "totalQueries": 33,
  "failedQueries": 0,
  "averageDurationMs": 123.5,
  "p95DurationMs": 980,
  "slowQueries": 2,
  "datasourceCount": 1,
  "pools": [
    { "datasourceId": "...", "name": "Demo 销售库", "dialect": "H2", "active": 0, "idle": 1, "total": 1, "waiting": 0 }
  ],
  "heapUsedBytes": 121000000,
  "heapMaxBytes": 8000000000,
  "threadCount": 32,
  "lastSync": { "...": "SyncRunView" },
  "nextScheduledSync": "...",
  "semanticSyncIntervalMs": 1800000,
  "benchmarks": { "total": 3, "active": 3, "failedLastRun": 0, "slowLastRun": 0, "lastRunAt": "..." },
  "nextScheduledBenchmark": "...",
  "benchmarkIntervalMs": 3600000,
  "recentErrors": [],
  "prometheusPath": "/actuator/prometheus"
}
```

`status` 为 `UP` / `DEGRADED`；出现基准失败、语义同步失败或连接池等待时降级。

Prometheus 指标：

- `dataagent_query_duration_seconds{dialect,status}`
- `dataagent_query_executions_total{dialect,status}`
- `dataagent_semantic_sync_duration_seconds{status}`
- `dataagent_benchmark_run_duration_seconds{domain,status}`

### `GET /api/benchmarks`

返回 SRE/运维基准 SQL 用例，含最近状态、耗时、阈值。

### `POST /api/benchmarks`

```json
{
  "name": "SRE 基准：客户表健康计数",
  "domain": "运维基准",
  "description": "验证只读网关、连接池和 customers 表健康状态",
  "sqlText": "SELECT COUNT(*) FROM customers",
  "datasourceId": "...",
  "baselineMs": 200,
  "thresholdMs": 1000,
  "tags": "SRE,availability",
  "status": "ACTIVE"
}
```

### `PUT /api/benchmarks/{id}` / `DELETE /api/benchmarks/{id}`

更新 / 删除基准用例。

### `POST /api/benchmarks/{id}/run`

执行单条基准；结果同时进入执行历史和 SQL 资产，供语义同步关联。

### `POST /api/benchmarks/run`

```json
{ "attempted": 3, "succeeded": 3, "failed": 0 }
```

定时执行由 `dataagent.benchmark.sync-*` 控制，默认 1 小时；本地可用 `scripts/verify-benchmark-scheduler.ps1` 验证。

## 14. 优化

### `POST /api/optimize/analyze`

```json
{
  "datasourceId": "...",
  "sql": "SELECT * FROM customers WHERE LOWER(name) LIKE '%abc' ORDER BY created_at",
  "includePlan": true
}
```

响应：

```json
{
  "datasourceId": "...",
  "dialect": "H2",
  "sql": "...",
  "findings": [
    {
      "code": "SELECT_STAR",
      "severity": "MEDIUM",
      "category": "SQL 写法",
      "title": "SELECT * 读取全部列",
      "detail": "...",
      "suggestion": "...",
      "evidence": "SELECT * FROM customers ..."
    }
  ],
  "plan": { "...": "PlanView 或 null" },
  "metrics": null,
  "promptContext": "你是 DataAgent 的资深 SQL 性能优化专家...",
  "guardrails": [
    "只能生成只读 SQL（SELECT / WITH / VALUES），不得生成 DDL/DML。",
    "..."
  ]
}
```

### `POST /api/optimize/compare`

```json
{
  "datasourceId": "...",
  "originalSql": "SELECT * FROM customers WHERE LOWER(name) LIKE '%abc'",
  "candidateSql": "SELECT id, name FROM customers WHERE name LIKE 'abc%' LIMIT 100",
  "runs": 2,
  "execute": true,
  "notes": "验证前缀匹配"
}
```

响应：

```json
{
  "experimentId": "...",
  "datasourceId": "...",
  "originalPlan": { "...": "PlanView" },
  "candidatePlan": { "...": "PlanView" },
  "originalMs": 3,
  "candidateMs": 1,
  "improvementPercent": 66.67,
  "verdict": "FASTER",
  "originalFindings": [],
  "candidateFindings": [],
  "notes": "验证前缀匹配",
  "warnings": [
    "基准只读并限制返回行数，生产前请使用真实参数与数据分布复测。",
    "耗时取 2 次成功执行的最小值，未清理数据库缓存，也未模拟并发。",
    "必须确认改写后的结果集与原 SQL 完全一致：行数、列、排序、去重与 NULL 语义。"
  ],
  "createdAt": "..."
}
```

`verdict`：`FASTER` / `SLOWER` / `SIMILAR` / `ORIGINAL_FAILED` / `CANDIDATE_FAILED` / `PLAN_ONLY`。

### `POST /api/optimize/prompt`

```json
{ "datasourceId": "...", "sql": "SELECT ...", "includePlan": true }
```

```json
{ "prompt": "...", "guardrails": ["..."] }
```

### `POST /api/optimize/risk`

执行前对只读 SQL 做高危/低效模式评分（全表扫描、笛卡尔积、前置通配符、函数列、`SELECT *`、`ORDER BY` 无 `LIMIT` 等）。

```json
{ "sql": "SELECT * FROM orders" }
```

```json
{
  "score": 45,
  "level": "MEDIUM",
  "blocked": false,
  "risks": [
    { "code": "SELECT_STAR", "severity": "LOW", "weight": 15, "title": "...", "detail": "...", "evidence": "..." }
  ]
}
```

`blocked=true` 表示该 SQL 执行时会被拦截（评分 >= `risk-block-score`，默认 70）。

### `POST /api/optimize/rewrite`

对只读 SQL 做安全自动改写：无 `LIMIT` 追加 `LIMIT`、`ORDER BY` 无 `LIMIT` 追加 `LIMIT`、去除末尾分号。

```json
{ "sql": "SELECT * FROM orders ORDER BY created_at" }
```

```json
{
  "rewrittenSql": "SELECT * FROM orders ORDER BY created_at LIMIT 5000",
  "applied": [ { "type": "ADD_LIMIT", "detail": "...", "before": "...", "after": "..." } ],
  "suggestions": [],
  "risks": []
}
```

### `POST /api/optimize/evolve`

对指定 SQL 跑十轮优化演进：每轮安全改写 + 基准（取最小耗时），保留最快版本并落库。

```json
{ "datasourceId": "...", "sql": "SELECT * FROM orders", "rounds": 10 }
```

```json
{
  "runId": "...",
  "datasourceId": "...",
  "originalSql": "...",
  "bestSql": "...",
  "baselineMs": 42,
  "bestMs": 18,
  "improvementPercent": 57.14,
  "score": 100,
  "rounds": 10,
  "verdict": "FASTER",
  "roundResults": [ { "round": 1, "sql": "...", "elapsedMs": 18, "improved": true } ],
  "createdAt": "2026-11-18T01:20:00Z"
}
```

## 15. 错误码

| HTTP | code | 说明 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` / `VALIDATION_ERROR` | 参数/计划解析失败 |
| 401 | `UNAUTHORIZED` | 缺少/错误 API Token |
| 403 | `SQL_NOT_ALLOWED` | 非只读、多语句、危险关键字 |
| 404 | `NOT_FOUND` | 数据源/历史/知识条目不存在 |
| 429 | `TOO_MANY_REQUESTS` | 并发配额排队超时/队列已满/慢查询限流 |
| 502 | `UPSTREAM_ERROR` | 上游/数据库错误（部分场景返回 200 + status=ERROR） |
| 500 | `INTERNAL_ERROR` | 未预期异常 |

## 16. 审计、缓存与血缘

### `GET /api/audit`

```http
GET /api/audit?actor=alice&action=SQL_EXECUTE&status=ERROR&limit=100&offset=0
```

返回不可变审计事件：actor、action、resource、datasourceId、status、detail、clientIp、createdAt。

### `GET /api/audit/overview`

```json
{
  "last24h": 120,
  "failed24h": 3,
  "blocked24h": 2,
  "topActions": [
    {"action": "SQL_EXECUTE", "count": 96}
  ]
}
```

### `GET /api/ops/cache`

```json
{
  "hits": 42,
  "misses": 8,
  "puts": 8,
  "evictions": 0,
  "size": 8,
  "maxEntries": 200,
  "ttlSeconds": 30
}
```

`POST /api/ops/cache/clear` 清空缓存并记录审计。

### `GET /api/lineage/tables`

返回 SQL 资产、Verified Query、语义实体涉及的表汇总。

### `GET /api/lineage/impact?table=SALES_ORDERS`

返回：

- `assets`：引用该表的 SQL 资产
- `verifiedQueries`：引用该表的已验证查询
- `semanticEntities`：`physicalTables` 包含该表的实体

### `GET /api/lineage/fields`

返回字段级引用：`table`、`column`、`piiType`、资产/Verified Query 计数。

### `GET /api/lineage/field-impact?table=SALES_ORDERS&column=AMOUNT`

返回引用该字段的 SQL 资产和 Verified Query。

### `POST /api/audit/export`

```json
{
  "from": "2026-11-01T00:00:00Z",
  "to": "2026-11-08T00:00:00Z",
  "destination": "FILE"
}
```

`destination`：`FILE` / `SIEM` / `OBJECT_STORE`。返回文件名、行数、字节数、SHA-256、状态。

`GET /api/audit/export/download?from=&to=` 直接下载 JSONL。`POST /api/audit/purge` 按保留策略清理。

## 17. 安全、PII 与韧性

### `GET /api/auth/me`

```json
{"userId":"key:bi-reader","tenantId":"default","role":"READ","apiKeyId":"...","datasourceIds":["..."]}
```

### `GET/POST /api/api-keys`

```json
{
  "name": "bi-reader",
  "role": "READ",
  "tenantId": "default",
  "datasourceIds": ["<uuid>"],
  "expiresAt": null
}
```

返回一次性 `key`（`da_...`）；服务端只保存 hash。`DELETE /api/api-keys/{id}` 撤销。

### `GET /api/pii/classify?column=customer_email`

```json
{"column":"customer_email","type":"EMAIL","masked":true,"maskExample":"e***@example.com"}
```

### `GET /api/ops/resilience`

返回数据源失败计数、熔断截止时间、慢查询限流截止时间。

### `GET /api/ops/sessions`

列出在途查询会话：`queryId`、`datasourceId`、`sessionId`、`sqlFingerprint`、`startedAt`、`deadline`、`user`、`dialect`。

### `POST /api/ops/sessions/{queryId}/kill`

手动终止一个在途查询会话（按方言在数据库侧 kill，并移除注册）。

### `GET /api/ops/queue`

查看并发排队统计：`activeCount`、`queuedCount`、`maxQueueDepth`、`queueWaitTimeoutMs`、`totalRejected`、`avgWaitMs`。

## 18. ETL / DolphinScheduler

### `POST /api/etl/sync/dolphinscheduler`

导入 DolphinScheduler process definitions、task relations、schedule 和 workflow dependencies。ADMIN only。

### `POST /api/etl/sync/dolphinscheduler/pull?projectCode=123`

从 DolphinScheduler REST 拉取并导入（配置 `dataagent.dolphinscheduler.*`）。

### `GET /api/etl/overview`

workflow/task 数、已排程、依赖环、孤立任务。

### `GET /api/etl/workflows`

返回调度 cron、任务数、上下游 workflow 数、下次运行时间。

### `GET /api/etl/workflows/{id}/graph`

任务节点、依赖边、拓扑顺序、环、孤立任务、源/目标表。

### `GET /api/etl/workflows/{id}/schedule`

cron、timezone、nextRun、关键路径、拓扑顺序。

### `GET /api/etl/workflows/{id}/analysis`

端到端分析：关键路径、源/目标表、孤立任务、上下游 workflow 链。

### `GET /api/etl/lineage?table=ODS_ORDERS&direction=downstream&depth=10`

追踪 ETL 任务链中的表级上下游：

- 节点：表 + depth
- 边：fromTable、toTable、task、workflow、schedule
- 相关 workflow 列表

### `GET /api/etl/tasks/{taskId}/fields`

返回该 ETL 任务的字段映射。

### `GET /api/etl/field-lineage?table=ODS_ORDERS&column=AMOUNT`

返回源字段 → 目标字段的 ETL/OpenLineage 字段边。

### `POST /api/etl/lineage/rebuild`

重建当前租户的 ETL table/field lineage（ADMIN）。

### OpenLineage / Marquez

```http
POST /api/v1/lineage
POST /api/openlineage/events
GET  /api/openlineage/events?jobName=etl_job
GET  /api/openlineage/jobs
GET  /api/v1/namespaces
GET  /api/v1/namespaces/{namespace}/jobs
GET  /api/v1/namespaces/{namespace}/jobs/{job}
GET  /api/v1/namespaces/{namespace}/jobs/{job}/runs
GET  /api/v1/namespaces/{namespace}/jobs/{job}/runs/{runId}
```

接受标准 OpenLineage RunEvent，自动维护：

- `lineage_edge`（表级）
- `lineage_field_edge`（columnLineage）
- `/api/lineage/impact` 中的 `openLineageJobs`
- `/api/lineage/field-impact` 中的 `fieldEdges`

`.../runs/{runId}` 返回该运行实例的 tableEdges / fieldEdges，即运行实例级血缘。

### `GET /api/lineage/field-impact?table=&column=`

现在返回：

- SQL 资产
- Verified Query
- `fieldEdges`：ETL/OpenLineage 字段映射

## 19. RSI 自我演进

```http
GET  /api/rsi/overview
POST /api/rsi/runs
GET  /api/rsi/runs/{id}
GET  /api/rsi/runs/{id}/pareto
```

启动十代：

```json
{"goal":"evolve DataAgent harness with replay","generations":10,"populationSize":4}
```

返回包含：

- run 状态与代数
- 每代 population 和 bestScore
- 最佳 harness genome
- Pareto front

详见 [RSI.md](RSI.md)。

## 20. 记忆分层 / Dreaming

```http
POST /api/memory/dream?trigger=MANUAL
GET  /api/memory/dreams
GET  /api/memory/wiki
GET  /api/memory/wiki/{slug}
GET  /api/memory/context?q=&sessionId=&domain=&datasource=&user=
POST /api/memory/{id}/validate
```

`dream` 会合并/替代冲突 note、用 transcript 校正、重算 salience、生成 wiki/index 和受限注入快照。详见 [MEMORY-HIERARCHY.md](MEMORY-HIERARCHY.md)。

## 21. Auto-Ontology 语义层

```http
POST /api/semantic/compile
GET  /api/semantic/compile/runs
GET  /api/semantic/compile/last
GET  /api/semantic/ontology/answerable?q=
GET  /api/semantic/ontology/columns?termId=|table=
GET  /api/semantic/ontology/sql-attributes?q=
GET  /api/semantic/ontology/joins/path?from=&to=
GET  /api/semantic/ontology/graph
GET  /api/semantic/ontology/impact?table=&column=
POST /api/semantic/ontology/joins
POST /api/semantic/ontology/columns/{id}/certify
POST /api/semantic/ontology/attributes/{id}/certify
POST /api/semantic/ontology/joins/{id}/certify
```

`/api/lineage/impact` 和 `/api/lineage/field-impact` 额外返回 `semanticTerms`、`termColumns`、`sqlAttributes`、`semanticJoins`、`semanticConfidence`、`semanticGaps`。详见 [ONTOLOGY.md](ONTOLOGY.md)。

## 22. 记忆 / Ontology 十轮演进

```http
GET  /api/evolution/memory/index?q=&budget=1600
GET  /api/evolution/memory/transcripts?q=&limit=10
GET  /api/evolution/memory/citations
POST /api/evolution/memory/citations/repair
GET  /api/evolution/memory/rounds?count=10
GET  /api/evolution/memory/rounds-v2?count=10
GET  /api/evolution/memory/retrieval?probes=10
GET  /api/evolution/memory/contradictions
GET  /api/evolution/memory/compress?budget=1600

POST /api/evolution/semantic/infer-joins
GET  /api/evolution/semantic/bridges
GET  /api/evolution/semantic/paths?from=&to=&limit=5
GET  /api/evolution/semantic/drift?datasourceId=&schema=
GET  /api/evolution/semantic/answerable-v2?q=
GET  /api/evolution/semantic/lineage?table=&column=
GET  /api/evolution/semantic/rounds?count=10
GET  /api/evolution/semantic/rounds-v2?count=10
GET  /api/evolution/perf?rounds=10
```

`rounds` 返回 10 个可观测迭代（score + detail），`memory/index` 返回 token
预算内的注入索引，`semantic/drift` 对比实时元数据与已存 term column 映射，
`semantic/lineage` 组合物理血缘与语义 join。详见 [EVOLUTION-10.md](EVOLUTION-10.md)。

## 23. 受控自进化治理

反馈与显式复用驱动的字段级提案：系统只生成候选与证据，**只读预检 + 管理员决策**才可能改变业务资产。此小节是治理闭环（`/overview`、`/metrics`、`/proposals/**`）；`/api/evolution/memory/**`、`/semantic/**`、`/extraction-lab` 等实验/只读接口见第 22 节。完整机制、字段语义、Studio 使用方式与验证证据见 [SELF-EVOLUTION.md](SELF-EVOLUTION.md)。

```http
GET  /api/evolution/overview
GET  /api/evolution/metrics
GET  /api/evolution/proposals?status=PENDING                  # 兼容的完整列表（无分页）
GET  /api/evolution/proposals/page?status=&kind=&q=&page=0&size=20
GET  /api/evolution/proposals/{id}
POST /api/evolution/proposals/{id}/validate
POST /api/evolution/proposals/{id}/accept
POST /api/evolution/proposals/{id}/reject
POST /api/evolution/proposals/{id}/rollback
```

权限：全部 `GET` 对任意已认证调用者开放；`validate` 需要 EXECUTE；`accept`、`reject`、`rollback` 需要 ADMIN。提案、修订、验证账本、概览与指标均按当前认证租户隔离；跨租户访问与不存在统一按 `404` 处理。所有决策者/操作者归因取自认证主体，**接口不接收 `reviewer` 字段**（旧客户端多传会被忽略，不能冒用他人）。

### 读接口

- `GET /overview` 返回当前租户聚合 `Overview`：

```json
{
  "total": 21,
  "pending": 2,
  "accepted": 1,
  "partiallyAccepted": 1,
  "rejected": 16,
  "rolledBack": 1,
  "validatedPassed": 2,
  "validatedFailed": 0,
  "awaitingValidation": 16,
  "staleValidations": 3,
  "byKind": {"CORRECTION_CERTIFY": 19, "USAGE_PROMOTION": 2},
  "generatedAt": "2026-12-21T03:28:25Z"
}
```

业务状态计数互斥，分别对应 `PENDING` / `ACCEPTED` / `PARTIAL` / `REJECTED` / `ROLLED_BACK`；回滚后只计入 `rolledBack`。`validatedPassed` 是**当前仍新鲜有效**的通过数（stored `PASSED` 且目标/绑定哈希仍匹配）；`staleValidations` 是曾经通过但已失效；`validatedFailed` 是最近结论为 `FAILED`；`awaitingValidation` 是 `NOT_VALIDATED`。

- `GET /proposals?status=`：兼容旧客户端的完整列表，`status` 可省略；新提案优先（创建时间倒序、ID 倒序）。
- `GET /proposals/page`：审核队列推荐入口。

| 参数 | 说明 |
| --- | --- |
| `status` | 可选：`PENDING` / `ACCEPTED` / `PARTIAL` / `REJECTED` / `ROLLED_BACK` |
| `kind` | 可选：`CORRECTION_CERTIFY` / `USAGE_PROMOTION` |
| `q` | 可选，≤200 字符；对标题、理由、证据 JSON 做忽略大小写的包含匹配（`%`/`_` 按字面量处理） |
| `page` | 可选，从 `0` 开始，默认 `0`；负数按 `0` |
| `size` | 可选，默认 `20`，限制在 `1..100` |

返回 `ProposalPage`：`items: ProposalView[]`、`page`、`size`、`totalElements`、`totalPages`、`first`、`last`。`totalElements` 是过滤后的总数；空结果时 `totalPages=0` 且 `first`/`last` 均为 `true`。

- `GET /metrics`：当前租户的只读治理指标，只聚合持久化提案，不执行 SQL、不改变任何状态。

```json
{
  "total": 21, "pending": 2, "accepted": 1, "partiallyAccepted": 1, "rejected": 16, "rolledBack": 1,
  "acceptanceRate": 0.1111,
  "rollbackRate": 0.3333,
  "avgTimeToDecisionSeconds": 0.0,
  "avgTimeToRollbackSeconds": null,
  "pendingOver24h": 0,
  "oldestPendingAgeSeconds": null,
  "freshValidated": 2, "staleValidated": 3, "failedValidated": 0, "awaitingValidation": 16,
  "byKind": {"CORRECTION_CERTIFY": 19, "USAGE_PROMOTION": 2},
  "trend": [{"date": "2026-12-21", "created": 21, "approved": 2, "rejected": 16, "rolledBack": 1}],
  "byActor": [{"actor": "demo", "approved": 2, "rejected": 16, "rolledBack": 1}],
  "generatedAt": "2026-12-21T03:28:25Z"
}
```

计算口径（见 `EvolutionDtos.Metrics`）：

- `acceptanceRate = (accepted + partiallyAccepted) / (accepted + partiallyAccepted + rejected)`；`rollbackRate = rolledBack / (accepted + partiallyAccepted + rolledBack)`。分母为 0 时比率为 `0.0`；返回四舍五入到 4 位小数的比例值，不是百分比字符串（`0.1111` 表示约 11.1%）。
- `avgTimeToDecisionSeconds` 为有 `decidedAt` 的已批准/已驳回提案的 `decidedAt - createdAt` 平均值；`avgTimeToRollbackSeconds` 为已回滚提案的 `rolledBackAt - decidedAt` 平均值；无样本为 `null`。
- `pendingOver24h` 为等待超过 24 小时的待审数；`oldestPendingAgeSeconds` 为最老待审的年龄秒数，无待审为 `null`。
- `freshValidated` / `staleValidated` / `failedValidated` / `awaitingValidation` 与概览同口径。
- `trend` 固定覆盖最近 **14 个 UTC 自然日**（旧→新）：`created` 按创建日；`approved` 统计 `ACCEPTED` / `PARTIAL` / `ROLLED_BACK` 按原始 `decidedAt` 所在日（回滚不会抹掉批准记录）；`rejected` 按 `decidedAt`；`rolledBack` 按 `rolledBackAt`。同一天可同时出现批准与回滚。
- `byActor` 按认证操作者汇总批准、驳回、回滚次数，用于发现审阅集中度，不代表绩效因果。

`ProposalView` 主要字段（详细示例的值为合成验证数据）：

```json
{
  "id": "uuid",
  "kind": "CORRECTION_CERTIFY",
  "targetType": "VERIFIED_QUERY",
  "targetId": "uuid",
  "title": "依据用户纠正晋级已验证查询: 客户城市分布",
  "rationale": "用户反馈提供了纠正后的 SQL；执行预检并人工批准后，才进入已验证查询上下文。",
  "status": "PENDING",
  "validationStatus": "PASSED",
  "validationMessage": "只读预检通过: rows=8, elapsedMs=0",
  "validatedAt": "2026-12-21T03:28:25Z",
  "validationFreshness": {
    "state": "CURRENT", "current": true, "changedFields": [],
    "message": "预检结果与当前目标一致，上次结果：只读预检通过: rows=8, elapsedMs=0"
  },
  "occurrences": 1,
  "lastSeenAt": "2026-12-21T03:28:25Z",
  "decidedBy": null,
  "decidedAt": null,
  "resolutionNote": null,
  "rolledBackBy": null,
  "rolledBackAt": null,
  "rollbackNote": null,
  "hunks": [
    {"id": "promote-status", "field": "status", "before": "DRAFT", "after": "VERIFIED", "reason": "..."},
    {"id": "annotate-feedback", "field": "notes", "before": "初始备注", "after": "初始备注\n[evolution feedback=...] ...", "reason": "..."}
  ],
  "evidence": {"source": "USER_FEEDBACK", "feedbackId": "uuid", "correction": "...", "submittedBy": "demo"},
  "target": {
    "id": "uuid", "question": "客户城市分布", "sqlText": "SELECT ...", "datasourceId": "uuid",
    "status": "DRAFT", "notes": "初始备注", "owner": "demo", "tags": null, "useCount": 0,
    "updatedAt": "2026-12-21T03:28:25Z"
  },
  "revisions": [],
  "validationAttempts": [
    {
      "id": "uuid", "proposalId": "uuid", "attemptNumber": 1, "outcome": "PASSED", "actor": "demo",
      "message": "只读预检通过: rows=8, elapsedMs=0",
      "sqlText": "SELECT ...", "sqlHash": "sha256...", "targetHash": "sha256...",
      "changedFields": [], "rowCount": 8, "elapsedMs": 0, "createdAt": "2026-12-21T03:28:25Z"
    }
  ],
  "lockVersion": 1,
  "createdAt": "2026-12-21T03:28:25Z",
  "updatedAt": "2026-12-21T03:28:25Z"
}
```

`validationFreshness.state`：`NOT_VALIDATED`（从未预检）、`FAILED`（最近一次 SQL 或基线预检失败）、`CURRENT`（`current=true`，旧结论可采纳）、`STALE`（曾通过，但目标规范快照或数据源/SQL 绑定已变化）、`TARGET_MISSING`（曾通过但目标已不存在）。只有 `CURRENT` 可用于采纳。`changedFields` 使用目标字段名（如 `notes`、`sqlText`、`datasourceId`）。只改 `useCount` 等遥测字段不会使预检失效。

`revisions` 按 `revisionNumber` 升序，每项含 `id`、`proposalId`、`revisionNumber`、`action`（`APPLY` / `ROLLBACK`）、`actor`、`summary`、`hunks`、`beforeState`、`afterState`、`createdAt`。`validationAttempts` 也按 `attemptNumber` 升序，是追加式账本：包括失败和异常在内的每次预检各占一行，后续决策或回滚不会删改。

### `POST /api/evolution/proposals/{id}/validate`

无请求体。仅 `PENDING` 可预检（否则 `409 INVALID_EVOLUTION_STATE`）。服务端在提案与目标的写锁下读取目标当前 SQL，经只读网关执行（`evolution-preflight`，最多 100 行，不采集计划），并检查每个 hunk 的 `before` 仍等于目标字段当前值。通过/失败都以 HTTP `200` 返回更新后的 `ProposalView`：

- 全部条件满足：`validationStatus=PASSED`，记录 `validatedAt`、被执行 SQL/数据源绑定哈希与规范目标快照哈希，并追加 `outcome=PASSED` 尝试。
- SQL 执行错误或异常：`validationStatus=FAILED`、`validationMessage` 给出原因、`rowCount` 可为空，并追加 `outcome=FAILED` 尝试；目标不变。
- 补丁基线漂移（目标字段不再等于 `before`）：同样 `FAILED`，消息指出变化字段并说明「不能应用到当前目标；请恢复基线内容或重新提交反馈」，并追加含 `changedFields` 的 `FAILED` 尝试。重新预检不会把这种漂移「洗绿」。
- 预检会推进 `lockVersion`；过期的界面版本随后决策会收到版本冲突。

### `POST /api/evolution/proposals/{id}/accept`

```json
{
  "hunkIds": ["promote-status", "annotate-feedback"],
  "note": "已核对口径并确认预检结果",
  "expectedLockVersion": 1
}
```

请求体可省略。`hunkIds` 省略或为空表示全部应用；显式列出时只应用这些 hunk；`note` ≤1000；`expectedLockVersion` 可选，但 Studio/MCP 总是发送刚读取的 `lockVersion`。返回更新后的 `ProposalView`。

- 仅 `PENDING`，否则 `409 INVALID_EVOLUTION_STATE`。
- `expectedLockVersion` 与当前版本不一致：`409 EVOLUTION_VERSION_CONFLICT`，不写入任何字段；需刷新后重新审阅。
- 必须最近一次预检 `PASSED` 且 `validationFreshness.current=true`：未通过/未预检 `409 EVOLUTION_NOT_VALIDATED`，已失效 `409 EVOLUTION_STALE_VALIDATION`。
- 未知 `hunkId`：`400`，消息包含未知 ID。
- 所有选中 hunk 的 `before` 必须仍等于当前字段值；任一不符返回 `409 EVOLUTION_CONFLICT`，整次决策不产生任何写入（先校验全部、再写入）。
- 应用选中字段并保存目标，追加 `APPLY` 修订（`revisionNumber` 从 1 递增；记录实际应用 hunk 与应用前后快照）；全部选中 → `ACCEPTED`，部分 → `PARTIAL`；`decidedBy` / `decidedAt` 取服务端认证主体与时间，`resolutionNote` 为 `note`。

### `POST /api/evolution/proposals/{id}/reject`

```json
{
  "note": "该口径不适用于当前租户，退回补充证据",
  "expectedLockVersion": 1
}
```

`note` 去空白后必填，≤1000，否则 `400`；`expectedLockVersion` 可选。仅 `PENDING`；返回 `ProposalView`，`status=REJECTED`，写 `decidedBy` / `decidedAt` / `resolutionNote`。目标不变、不产生修订、不要求预检。`USAGE_PROMOTION` 的驳回同时把当前 `useCount` 记为冷却起点。过期版本 `409 EVOLUTION_VERSION_CONFLICT`。

### `POST /api/evolution/proposals/{id}/rollback`

```json
{
  "note": "回放发现该纠错样本不具代表性",
  "expectedLockVersion": 3
}
```

`note` ≤1000、可选，建议说明原因；`expectedLockVersion` 可选。仅 `ACCEPTED` / `PARTIAL` 且最近一条修订是 `APPLY` 时可回滚，否则 `409 INVALID_EVOLUTION_STATE`（重复回滚不会重复生效）。版本过期返回 `409 EVOLUTION_VERSION_CONFLICT`。

- 对上次实际应用的每个 hunk 逆序检查目标字段当前值仍等于 `after`；任一不符返回 `409 EVOLUTION_ROLLBACK_CONFLICT`，不覆盖批准后的新编辑、不产生部分回滚。
- 全部相符则逆序恢复 `before`，保存目标并追加 `ROLLBACK` 修订（记录回滚前后快照与实际恢复的 hunk），置 `status=ROLLED_BACK`。
- 批准记录不可变：`decidedBy`、`decidedAt`、`resolutionNote` 保持原值；撤回信息写入 `rolledBackBy` / `rolledBackAt` / `rollbackNote`。`USAGE_PROMOTION` 回滚同样设置冷却起点。

### 信号、审计与配置

- 反馈提交：`POST /api/feedback` 仍在同一事务创建/强化记忆、DRAFT Verified Query 与 `CORRECTION_CERTIFY` 提案，返回 `evolutionProposalId`；反馈请求可带 `submissionKey`（≤128）。重放响应含 `replayed` / `replayCount`；同一键用于不同内容返回 `409 FEEDBACK_IDEMPOTENCY_CONFLICT`。
- 显式复用：`POST /api/verified-queries/{id}/use` 每次加一；非 `VERIFIED` 且达到阈值时生成/强化唯一待审 `USAGE_PROMOTION`；驳回/回滚后须额外积累一个完整阈值的新复用（冷却）才能再次生成，不靠历史热度立即重新入队。
- 审计动作：`EVOLUTION_PROPOSAL_CREATED`、`EVOLUTION_PROPOSAL_REINFORCED`、`EVOLUTION_VALIDATE`、`EVOLUTION_ACCEPT`、`EVOLUTION_REJECT`、`EVOLUTION_ROLLBACK`，以及反馈侧 `FEEDBACK_SUBMIT` / `FEEDBACK_REPLAY`；可经 `GET /api/audit?action=EVOLUTION_ACCEPT` 查询。验证账本是独立追加表，不依赖审计清理策略。
- 晋级阈值：`dataagent.evolution.usage-promotion-threshold`，环境变量 `DATAAGENT_EVOLUTION_USAGE_PROMOTION_THRESHOLD`，默认 `3`，最小 `1`；冷却期也按同一阈值的新复用次数计。
- `VerifiedQueryService.context` 只返回 `VERIFIED` 查询，草稿或被回滚资产不会进入 Agent few-shot 上下文。
- MCP 工具（本地 `mcp-server` 经同一 HTTP API，不直连数据库）：`dataagent_evolution_overview`、`dataagent_evolution_metrics`、`dataagent_list_evolution_proposals`、`dataagent_get_evolution_proposal`、`dataagent_validate_evolution_proposal`、`dataagent_decide_evolution_proposal`。最后一个把 `proposalId`、`action`（`accept`/`reject`/`rollback`）、刚读取的 `expectedLockVersion` 与可选 `hunkIds`/`note` 交给同一治理服务；`reject` 的 `note` 必填，`accept`/`rollback` 可选，权限与冲突语义和 REST 完全一致。


## 24. curl 速查

```bash
TOKEN=dataagent-dev-token
BASE=http://127.0.0.1:8080

curl -s $BASE/api/datasources -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/datasources/<id>/tables?schema=PUBLIC" -H "X-API-Key: $TOKEN"

curl -s -X POST "$BASE/api/sql/execute" \
  -H "X-API-Key: $TOKEN" -H "Content-Type: application/json" \
  -d '{"datasourceId":"<id>","sql":"SELECT * FROM customers LIMIT 5","maxRows":5}'

curl -s -X POST "$BASE/api/optimize/analyze" \
  -H "X-API-Key: $TOKEN" -H "Content-Type: application/json" \
  -d '{"datasourceId":"<id>","sql":"SELECT * FROM customers WHERE LOWER(name) LIKE '\''%a%'\''"}'

curl -s "$BASE/api/knowledge?q=索引失效" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/sql-assets?q=GMV&size=5" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/semantic/context?q=GMV%20城市" -H "X-API-Key: $TOKEN"

curl -s -X POST "$BASE/api/semantic/design" \
  -H "X-API-Key: $TOKEN" -H "Content-Type: application/json" \
  -d '{"idea":"新增按城市和渠道拆解的 GMV 看板","domain":"销售"}'

curl -s -X POST "$BASE/api/semantic/sync" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/ops/overview" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/benchmarks" -H "X-API-Key: $TOKEN"

curl -s -X POST "$BASE/api/benchmarks/run" -H "X-API-Key: $TOKEN"

curl -s "$BASE/actuator/prometheus" | grep dataagent_

curl -s "$BASE/api/semantic/relationships?q=订单" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/verified-queries?q=GMV" -H "X-API-Key: $TOKEN"

curl -s -X POST "$BASE/api/verified-queries/<id>/validate" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/memory?q=GMV" -H "X-API-Key: $TOKEN"

curl -s -X POST "$BASE/api/memory" \
  -H "X-API-Key: $TOKEN" -H "Content-Type: application/json" \
  -d '{"scope":"GLOBAL","kind":"PREFERENCE","key":"gmv.definition","content":"GMV 按支付成功订单统计"}'

curl -s "$BASE/api/audit/overview" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/ops/cache" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/lineage/impact?table=SALES_ORDERS" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/lineage/fields" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/pii/classify?column=customer_email" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/ops/resilience" -H "X-API-Key: $TOKEN"

curl -s -X POST "$BASE/api/audit/export" \
  -H "X-API-Key: $TOKEN" -H "Content-Type: application/json" \
  -d '{"destination":"FILE"}'

curl -s "$BASE/api/etl/overview" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/etl/workflows" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/etl/lineage?table=ODS_ORDERS&direction=downstream" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/etl/field-lineage?table=ODS_ORDERS&column=AMOUNT" -H "X-API-Key: $TOKEN"

curl -s "$BASE/api/openlineage/jobs" -H "X-API-Key: $TOKEN"
```
