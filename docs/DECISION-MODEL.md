# 决策模型（Decision Model）

DataAgent 的决策模型门面：对任意结构内容做**结构化判定**（选项 / 打分 / 概率），同一接口**同时支持本地规则与云决策模型**，切换只改配置不改调用方。

## 设计目标

- 统一调用契约：`state`（待判定内容，任意结构）+ `questions`（题目定义）→ `answers`（每题结构化结果）。
- 双 Provider：`local`（内置规则，确定性、离线、零成本、可测）与 `cloud`（通义 Token Plan 决策模型，语义理解更强）。
- 一次调用可混合多个题目并行评估，输出纯 JSON（无代码围栏、无自然语言），token 小、适合高频调用。

## 云决策模型对接（通义 Token Plan）

参考 [决策模型最佳实践](https://platform.qianwenai.com/docs/token-plan/best-practices/decision-model)。

| 项 | 值 |
| --- | --- |
| 端点 | `POST https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1/systemone` |
| 鉴权 | `Authorization: Bearer <套餐 API Key>`（前缀 `sk-sp-`），`Content-Type: application/json` |
| 模型 | `decision-model` |
| 请求体 | `{"state": {任意结构}, "model": "decision-model", "questions": {...}, "image": {"url": "..."}（可选）, "images": [...]（可选）} ` |
| 题目类型 | `choice`（从选项选）、`score`（按等级打分）、`noul`（0–1 概率） |
| 响应 | `answers` 按题目 key 返回；choice 含 `choice` + `probabilities`（每选项概率，和 1）+ `confidence`（0–1）；score 含 `score`（等级索引加权期望）+ `legend`（索引→等级描述）；noul 返回 `noul`（P(yes)，0–1） |

### 题目定义

```json
{
  "spam": {
    "type": "choice",
    "instructions": "判断评论是否垃圾广告",
    "criteria": {"spam": "加微信、转账、中奖", "pass": "正常询问、售后"}
  }
}
```

### 配置（`application.yml` / 环境变量）

| 配置 | 环境变量 | 默认 |
| --- | --- | --- |
| `dataagent.decision.enabled` | `DATAAGENT_DECISION_ENABLED` | `false` |
| `dataagent.decision.provider` | `DATAAGENT_DECISION_PROVIDER` | `local` |
| `dataagent.decision.base-url` | `DATAAGENT_DECISION_BASE_URL` | `https://token-plan.maas.qianwenaiapi.com` |
| `dataagent.decision.api-key` | `DATAAGENT_DECISION_API_KEY` | 空 |
| `dataagent.decision.model` | `DATAAGENT_DECISION_MODEL` | `decision-model` |
| `dataagent.decision.confidence-threshold` | `DATAAGENT_DECISION_CONFIDENCE_THRESHOLD` | `0.9` |

## 本地规则模型（`local`）

确定性离线基线，用于无 API Key 或断网场景：

- 把 `state` 展平成小写文本，对 `criteria` 的每个选项名（权重 2）+ 描述 token（权重 1）做关键词匹配。
- `choice`：取得分最高选项，`probabilities` 归一化，`confidence = min(0.99, 最高分 / 总分)`。
- `score`：按最高等级在等级序列中的位置归一化到 0–1。
- `noul`：命中 token 数 / 总 token 数，钳制到 0–1。
- 无 `criteria` 时返回中性（`choice` 为 null、`confidence` 0）。

## 端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/decision` | 判定；body 见上。`provider` 省略取配置；`cloud` 需 `enabled` 且配 `api-key` |
| GET | `/api/decision/status` | 返回 `enabled/provider/baseUrl/model/apiKeyConfigured/confidenceThreshold` |

MCP 工具：`dataagent_decision`（判定）、`dataagent_decision_status`（状态）。

## 最佳实践示例（评论审核）

```
confidence >= 0.9 且 choice = spam  → 自动隐藏
confidence >= 0.9 且 choice = pass  → 自动放行
confidence <  0.9                    → 转人工复核
```

## 边界与注意

- 云决策模型目前仅支持 Token Plan **个人版**（文档原文），企业套餐未开放。
- 云决策模型支持图像输入：`image`（单图 `{url}`）与 `images`（多图，每问最多 4 张、每请求最多 16 张）；本地规则模型忽略图像。
- `api-key` 直接作为 Bearer 发送到 `base-url`；生产环境建议通过环境变量注入，勿硬编码、勿提交仓库。
- 本地规则是关键词启发式，仅作离线兜底，不能替代云端语义判断。
- `cloud` 未启用（`enabled=false`）或未配 `api-key` 时返回 503 / 400，调用方需优雅降级到 `local`。
