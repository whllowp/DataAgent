/**
 * Pure RCA / rendering helpers for the DataAgent Pi extension.
 *
 * These functions mirror the rules of the DSH observability plugin
 * (studio/src/observability.js) but read only cloud probe results and
 * Pi-side edge counters — never SQL text and never the API token.
 *
 * Kept dependency-free so verify-pi.mjs can import this file directly with
 * `node --experimental-strip-types`.
 */

export type ProbeState = "ok" | "warn" | "down" | "info";

export interface Probe {
  ok: boolean;
  status: number;
  ms: number;
  json?: unknown;
  error?: string;
}

export interface Finding {
  code: string;
  state: ProbeState;
  title: string;
  advice: string;
  evidence?: string;
}

export interface EdgeStats {
  toolCalls: number;
  failures: number;
  lastTool?: string;
  lastMs?: number;
  lastError?: string;
}

export interface RcaInput {
  health?: Probe;
  ops?: Probe;
  audit?: Probe;
  rsi?: Probe;
  edge?: EdgeStats;
}

export interface RcaReport {
  state: "ok" | "warn" | "down";
  checkedAt: string;
  findings: Finding[];
}

export interface DiagMeta {
  url: string;
  user: string;
  exposure: string;
  serverJs: string;
  tokenConfigured: boolean;
  version: string;
}

const AUTH_STATUS = new Set([401, 403]);

function obj(json: unknown): Record<string, any> {
  return json && typeof json === "object" ? (json as Record<string, any>) : {};
}

export function computeRca(input: RcaInput): RcaReport {
  const findings: Finding[] = [];
  const health = input.health;
  const ops = input.ops;
  const audit = input.audit;
  const edge = input.edge;

  if (!health || !health.ok) {
    findings.push({
      code: "CLOUD_UNREACHABLE",
      state: "down",
      title: "云端不可达",
      advice: "检查 8080 端口、DATAAGENT_URL、网络或代理；启动后端后重试 /dataagent。",
      evidence: health?.error ?? `HTTP ${health?.status ?? "?"}`,
    });
  } else {
    if (health.ms > 1500) {
      findings.push({
        code: "CLOUD_LATENCY",
        state: "warn",
        title: "云端 health 往返偏慢",
        advice: "health > 1500ms：检查 CPU / 连接池 / 代理；必要时看 /api/ops/overview。",
        evidence: `health ${health.ms}ms`,
      });
    }
    if (ops && AUTH_STATUS.has(ops.status)) {
      findings.push({
        code: "AUTH_OR_ACL",
        state: "warn",
        title: "ops 探测被拒（401/403）",
        advice: "检查 DATAAGENT_TOKEN 的角色；audit 需要 ADMIN，READ 只够执行只读查询。",
        evidence: `ops HTTP ${ops.status}`,
      });
    } else if (ops && !ops.ok) {
      findings.push({
        code: "CLOUD_PARTIAL",
        state: "warn",
        title: "health 正常但 ops 失败",
        advice: "云端部分能力不可用：查看后端日志、租户上下文，或直接 /dataagent diag --json 贴给值班。",
        evidence: ops.error ?? `ops HTTP ${ops.status}`,
      });
    }
    const failed = Number(obj(ops?.json).failedQueries ?? 0);
    if (ops?.ok && failed > 0) {
      findings.push({
        code: "DATASOURCE_FAILURE",
        state: "warn",
        title: "存在失败的查询",
        advice: "查看失败 SQL、数据源权限与连接池；必要时用 dataagent_ops_overview 取明细。",
        evidence: `failedQueries=${failed}`,
      });
    }
    if (audit && AUTH_STATUS.has(audit.status)) {
      findings.push({
        code: "AUTH_OR_ACL",
        state: "warn",
        title: "audit 探测被拒（401/403）",
        advice: "audit 需要 ADMIN Token；用有审计权限的 Token，或忽略此项。",
        evidence: `audit HTTP ${audit.status}`,
      });
    }
    const blocked = Number(obj(audit?.json).blocked24h ?? 0);
    if (audit?.ok && blocked > 0) {
      findings.push({
        code: "SQL_GUARD_BLOCK",
        state: "warn",
        title: "24h 内有 SQL 被拦截",
        advice: "检查只读网关与风险阈值；确认是否为预期的高危 SQL。",
        evidence: `blocked24h=${blocked}`,
      });
    }
    if (edge && edge.failures > 0) {
      findings.push({
        code: "PI_CLIENT_ERROR",
        state: "warn",
        title: "Pi 端 DataAgent 工具调用失败",
        advice: "重试；若持续失败，用 /dataagent diag 导出诊断 JSON 交给 Agent。",
        evidence: `${edge.failures}/${edge.toolCalls} 次失败${edge.lastError ? `，最近：${edge.lastError}` : ""}`,
      });
    }
  }

  if (findings.length === 0) {
    findings.push({
      code: "HEALTHY",
      state: "ok",
      title: "云端与 Pi 边缘均正常",
      advice: "无需处理；可直接使用 mcp__dataagent__* 工具或 /dataagent diag 复查。",
    });
  }

  const state = findings.some((f) => f.state === "down")
    ? "down"
    : findings.some((f) => f.state === "warn")
      ? "warn"
      : "ok";
  return { state, checkedAt: new Date().toISOString(), findings };
}

export function renderDiag(report: RcaReport, meta: DiagMeta, probes: { health?: Probe; ops?: Probe; audit?: Probe; rsi?: Probe }, edge?: EdgeStats): string {
  const stateLabel = report.state === "ok" ? "正常" : report.state === "warn" ? "需要关注" : "离线";
  const lines: string[] = [];
  lines.push(`# DataAgent 端云诊断（Pi 边缘）`);
  lines.push("");
  lines.push(`- 结论：**${stateLabel}**（${report.state}）`);
  lines.push(`- 时间：${report.checkedAt}`);
  lines.push(`- 云端：${meta.url}（X-User-Id ${meta.user}，Token ${meta.tokenConfigured ? "已配置" : "默认/未设置"}）`);
  lines.push(`- MCP：dataagent · exposure ${meta.exposure} · ${meta.serverJs}`);
  lines.push(`- 插件：${meta.version}`);
  lines.push("");
  lines.push(`## 探测`);
  lines.push("");
  lines.push(`| 检查 | 状态 | 耗时 | 证据 |`);
  lines.push(`|---|---|---|---|`);
  for (const [name, p] of Object.entries(probes) as [string, Probe | undefined][]) {
    if (!p) {
      lines.push(`| ${name} | 未检查 | - | - |`);
      continue;
    }
    const st = p.ok ? "OK" : `失败(HTTP ${p.status})`;
    lines.push(`| ${name} | ${st} | ${p.ms}ms | ${p.ok ? "" : p.error ?? ""} |`);
  }
  lines.push("");
  lines.push(`## 发现`);
  lines.push("");
  for (const f of report.findings) {
    lines.push(`- **[${f.state}] ${f.code}**：${f.title}${f.evidence ? `（${f.evidence}）` : ""}`);
    lines.push(`  - 建议：${f.advice}`);
  }
  if (edge) {
    lines.push("");
    lines.push(`## Pi 端边缘`);
    lines.push("");
    lines.push(`- DataAgent 工具调用：${edge.toolCalls} 次，失败 ${edge.failures} 次`);
    if (edge.lastTool) lines.push(`- 最近：${edge.lastTool}（${edge.lastMs ?? "?"}ms${edge.lastError ? `，错误：${edge.lastError}` : ""}）`);
  }
  lines.push("");
  lines.push(`## 诊断 JSON（可复制给 Agent / 值班）`);
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify({ report, meta, probes, edge }, null, 2));
  lines.push("```");
  return lines.join("\n");
}

export function renderPet(report: RcaReport, health?: Probe): string[] {
  const marker = report.state === "ok" ? "[青] 正常" : report.state === "warn" ? "[黄] 需关注" : "[红] 离线";
  const latency = health ? ` · health ${health.ms}ms` : "";
  return [
    "        /\\      /\\",
    "       /  \\____/  \\      Ignis · 小析",
    "      (  o      o  )     " + marker + latency,
    "       \\   ^^^^  /",
    "        \\______/",
    `  ${report.findings[0]?.code ?? "HEALTHY"}${report.findings[0]?.evidence ? ` · ${report.findings[0]?.evidence}` : ""}`,
  ];
}

export interface ParsedCommand {
  cmd: string;
  args: string[];
}

export function parseCommandArgs(raw: string): ParsedCommand {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  const cmd = (parts.shift() ?? "health").toLowerCase();
  return { cmd, args: parts };
}

export const COMMAND_HELP = [
  "/dataagent health            云端健康 + RCA（默认）",
  "/dataagent studio            在浏览器打开 DataAgent SQL Studio",
  "/dataagent tools             查看 MCP 连接状态与工具数",
  "/dataagent diag [--json]     端云诊断报告（可复制 JSON）",
  "/dataagent pet [on|off]      Ignis 小析 ASCII 龙（footer 上方）",
  "/dataagent help              本帮助",
].join("\n");
