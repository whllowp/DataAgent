/**
 * DataAgent Pi plugin — the Pi counterpart of the DSH bundle (`@local/dataagent-dsh`).
 *
 * What it wires up (parity with the DSH plugin):
 *   1. MCP: registers `mcp-server/server.js` as the `dataagent` MCP stdio server, so the
 *      full tool surface (NL2SQL, SQL execution/optimization, knowledge base, semantic
 *      layer, lineage, RSI, governance, decision model, ...) is reachable from Pi —
 *      through codemode by default, directly with DATAAGENT_MCP_EXPOSURE=direct.
 *   2. Edge observability: polls the cloud `/api/health`, `/api/ops/overview`,
 *      `/api/audit/overview`, `/api/rsi/overview` every 20s (TUI only), keeps the footer
 *      status ("DA 正常 42ms"), and mirrors the DSH RCA rules (observability.js):
 *      CLOUD_UNREACHABLE / CLOUD_LATENCY / AUTH_OR_ACL / CLOUD_PARTIAL /
 *      DATASOURCE_FAILURE / SQL_GUARD_BLOCK / PI_CLIENT_ERROR / HEALTHY.
 *   3. Native tools (`dataagent_health`, `dataagent_diagnose`, `dataagent_audit_overview`,
 *      `dataagent_rsi_overview`) so the model can pull a diagnosis without the MCP server.
 *   4. Commands: /dataagent health|diag|studio|tools|pet|help (see COMMAND_HELP in rca.ts).
 *   5. Ignis 小析 ASCII pet above the editor (`/dataagent pet on`).
 *
 * Environment overrides (optional, read at load time):
 *   DATAAGENT_MCP_SERVER      absolute path to mcp-server/server.js
 *   DATAAGENT_URL             DataAgent cloud base URL        (default http://127.0.0.1:8080)
 *   DATAAGENT_TOKEN           X-API-Key token                 (default dataagent-dev-token)
 *   DATAAGENT_USER            X-User-Id                       (default pi-agent)
 *   DATAAGENT_MCP_EXPOSURE    codemode | deferred | direct | hidden (default codemode)
 *   DATAAGENT_POLL_MS         edge poll interval in ms        (default 20000, min 5000)
 *
 * CLI flags:
 *   --dataagent-poll / --dataagent-no-poll?  (boolean, default true)  footer status polling
 *   --dataagent-pet                          (boolean, default false) show the ASCII pet
 *
 * Safety: only HTTP probe metadata and the Pi-side edge counters leave this extension —
 * never SQL text, never the token value (renderDiag shows whether a token is configured).
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import {
	COMMAND_HELP,
	computeRca,
	parseCommandArgs,
	renderDiag,
	renderPet,
	type EdgeStats,
	type Probe,
	type RcaReport,
} from "./rca";

const VERSION = "1.1.0";

const here = path.dirname(fileURLToPath(import.meta.url));

function resolveServerJs(): string {
	const override = process.env.DATAAGENT_MCP_SERVER?.trim();
	return override ? path.resolve(override) : path.resolve(here, "../../mcp-server/server.js");
}

function readEnv(name: string, fallback: string): string {
	const value = process.env[name]?.trim();
	return value ? value : fallback;
}

const SERVER_JS = resolveServerJs();
const BASE_URL = readEnv("DATAAGENT_URL", "http://127.0.0.1:8080").replace(/\/+$/, "");
const TOKEN = readEnv("DATAAGENT_TOKEN", "dataagent-dev-token");
const USER = readEnv("DATAAGENT_USER", "pi-agent");
const EXPOSURE = readEnv("DATAAGENT_MCP_EXPOSURE", "codemode");
const POLL_MS = Math.max(5000, Number(readEnv("DATAAGENT_POLL_MS", "20000")) || 20000);
const HEALTH_TIMEOUT_MS = 3000;
const PROBE_TIMEOUT_MS = 4500;

const AUTH_HEADERS: Record<string, string> = { "X-API-Key": TOKEN, "X-User-Id": USER };

const edge: EdgeStats = { toolCalls: 0, failures: 0 };
let lastReport: RcaReport | undefined;
let lastHealth: Probe | undefined;
let petOn = false;
let pollTimer: ReturnType<typeof setInterval> | undefined;
let polling = false;
let lastNotifiedState: string | undefined;

function describeError(error: unknown): string {
	if (error instanceof Error) {
		if (error.name === "AbortError" || error.name === "TimeoutError") return "请求超时";
		return error.message || error.name;
	}
	return String(error);
}

/** GET one cloud endpoint with the shared auth headers; never throws. */
async function probe(route: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<Probe> {
	const started = performance.now();
	try {
		const response = await fetch(BASE_URL + route, {
			headers: AUTH_HEADERS,
			signal: AbortSignal.timeout(timeoutMs),
		});
		const ms = Math.round(performance.now() - started);
		const text = await response.text();
		let json: unknown = text;
		try {
			json = text ? JSON.parse(text) : undefined;
		} catch {
			/* keep raw text */
		}
		return { ok: response.ok, status: response.status, ms, json };
	} catch (error) {
		return { ok: false, status: 0, ms: Math.round(performance.now() - started), error: describeError(error) };
	}
}

interface Snapshot {
	probes: { health?: Probe; ops?: Probe; audit?: Probe; rsi?: Probe };
	report: RcaReport;
}

/** fast = health only (footer polling); full = health + ops + audit + rsi (diag/tools). */
async function collect(full: boolean): Promise<Snapshot> {
	const health = await probe("/api/health", HEALTH_TIMEOUT_MS);
	let ops: Probe | undefined;
	let audit: Probe | undefined;
	let rsi: Probe | undefined;
	if (full) {
		[ops, audit, rsi] = await Promise.all([
			probe("/api/ops/overview"),
			probe("/api/audit/overview"),
			probe("/api/rsi/overview"),
		]);
	}
	const report = computeRca({ health, ops, audit, rsi, edge });
	lastHealth = health;
	lastReport = report;
	return { probes: { health, ops, audit, rsi }, report };
}

function meta() {
	return {
		url: BASE_URL,
		user: USER,
		exposure: EXPOSURE,
		serverJs: SERVER_JS,
		tokenConfigured: Boolean(process.env.DATAAGENT_TOKEN?.trim()),
		version: VERSION,
	};
}

const STATE_LABEL: Record<RcaReport["state"], string> = { ok: "正常", warn: "需关注", down: "离线" };

function updateUi(ctx: ExtensionContext): void {
	if (!lastReport) return;
	const latency = lastHealth?.ok ? ` ${lastHealth.ms}ms` : "";
	try {
		ctx.ui.setStatus("dataagent", `DA ${STATE_LABEL[lastReport.state]}${latency}`);
	} catch {
		/* UI may be unavailable in print/json modes */
	}
	if (!petOn || ctx.mode !== "tui" || !lastReport) return;
	try {
		ctx.ui.setWidget("dataagent-pet", renderPet(lastReport, lastHealth), { placement: "aboveEditor" });
	} catch {
		/* widget is TUI-only */
	}
}

function notifyState(ctx: ExtensionContext, report: RcaReport): void {
	if (ctx.mode !== "tui") return;
	if (report.state === "ok" || lastNotifiedState === report.state) return;
	lastNotifiedState = report.state;
	const finding = report.findings[0];
	try {
		ctx.ui.notify(`DataAgent ${STATE_LABEL[report.state]} · ${finding.code}${finding.evidence ? ` · ${finding.evidence}` : ""}`, report.state === "down" ? "error" : "warning");
	} catch {
		/* ignore */
	}
}

async function refresh(ctx: ExtensionContext, full = false): Promise<Snapshot> {
	const snapshot = await collect(full);
	updateUi(ctx);
	notifyState(ctx, snapshot.report);
	return snapshot;
}

function isDataAgentTool(toolName: string): boolean {
	return toolName.startsWith("dataagent_") || toolName.startsWith("mcp__dataagent__");
}

function textResult(text: string) {
	return { content: [{ type: "text", text }] };
}

/** Plain JSON-Schema object; TypeBox-compatible without a runtime dependency. */
function params(properties: Record<string, unknown> = {}, required: string[] = []) {
	return { type: "object", properties, required, additionalProperties: false } as any;
}

async function openStudio(pi: ExtensionAPI): Promise<string> {
	const url = `${BASE_URL}/studio/`;
	const platform = process.platform;
	const command = platform === "win32" ? "cmd" : platform === "darwin" ? "open" : "xdg-open";
	const args = platform === "win32" ? ["/c", "start", "", url] : [url];
	try {
		await pi.exec(command, args);
		return url;
	} catch {
		return url;
	}
}

async function runCommand(pi: ExtensionAPI, rawArgs: string, ctx: ExtensionContext): Promise<void> {
	const { cmd, args } = parseCommandArgs(rawArgs);

	if (cmd === "help" || cmd === "?") {
		ctx.ui.notify(COMMAND_HELP, "info");
		return;
	}

	if (cmd === "studio") {
		const url = await openStudio(pi);
		ctx.ui.notify(`DataAgent SQL Studio：${url}`, "info");
		return;
	}

	if (cmd === "tools") {
		const registered = pi.getMcpServers().find((server) => server.name === "dataagent");
		const mcpTools = pi.getAllTools().filter((tool) => tool.name.startsWith("mcp__dataagent__"));
		const nativeTools = pi.getAllTools().filter((tool) => tool.name.startsWith("dataagent_"));
		const lines = [
			`MCP dataagent：${registered ? `已注册 · exposure=${registered.config.exposure ?? "codemode"}` : "未注册"}`,
			`MCP 工具（当前已连接）：${mcpTools.length}`,
			`原生工具：${nativeTools.map((tool) => tool.name).join(", ") || "—"}`,
			`server.js：${SERVER_JS}`,
			`云端：${BASE_URL} · X-User-Id ${USER} · Token ${meta().tokenConfigured ? "已配置" : "默认/未设置"}`,
		];
		await pi.sendMessage({ customType: "dataagent-tools", content: lines.join("\n"), display: true });
		return;
	}

	if (cmd === "pet") {
		const action = args[0]?.toLowerCase();
		petOn = action === "on" ? true : action === "off" ? false : !petOn;
		if (petOn) {
			await refresh(ctx, false);
		} else {
			try {
				ctx.ui.setWidget("dataagent-pet", undefined);
			} catch {
				/* ignore */
			}
		}
		ctx.ui.notify(`Ignis 小析：${petOn ? "已显示（footer 上方，/dataagent pet off 隐藏）" : "已隐藏"}`, "info");
		return;
	}

	if (cmd === "diag" || cmd === "diagnose" || cmd === "rca") {
		const snapshot = await refresh(ctx, true);
		const text = renderDiag(snapshot.report, meta(), snapshot.probes, edge);
		const wantsJson = args.includes("--json");
		await pi.sendMessage({
			customType: "dataagent-diag",
			content: wantsJson
				? `\`\`\`json\n${JSON.stringify({ report: snapshot.report, meta: meta(), probes: snapshot.probes, edge }, null, 2)}\n\`\`\``
				: text,
			display: true,
		});
		const finding = snapshot.report.findings[0];
		ctx.ui.notify(`DataAgent 诊断：${STATE_LABEL[snapshot.report.state]} · ${finding.code}（完整报告已写入会话）`, snapshot.report.state === "ok" ? "info" : "warning");
		return;
	}

	// default: health
	const snapshot = await refresh(ctx, false);
	const finding = snapshot.report.findings[0];
	ctx.ui.notify(
		`DataAgent ${STATE_LABEL[snapshot.report.state]} · ${finding.code}${finding.evidence ? ` · ${finding.evidence}` : ""}${lastHealth?.ok ? ` · health ${lastHealth.ms}ms` : ""}`,
		snapshot.report.state === "ok" ? "info" : snapshot.report.state === "warn" ? "warning" : "error",
	);
}

function startPolling(pi: ExtensionAPI, ctx: ExtensionContext): void {
	if (pollTimer) return;
	if (ctx.mode !== "tui") return;
	if (pi.getFlag("dataagent-poll") === false) return;
	const tick = async () => {
		if (polling) return;
		polling = true;
		try {
			await refresh(ctx, false);
		} finally {
			polling = false;
		}
	};
	void tick();
	pollTimer = setInterval(() => void tick(), POLL_MS);
	pollTimer.unref?.();
}

function stopPolling(ctx?: ExtensionContext): void {
	if (pollTimer) {
		clearInterval(pollTimer);
		pollTimer = undefined;
	}
	if (ctx) {
		try {
			ctx.ui.setStatus("dataagent", undefined);
		} catch {
			/* ignore */
		}
	}
}

export default function dataagentPlugin(pi: ExtensionAPI): void {
	pi.registerMcpServer("dataagent", {
		command: "node",
		args: [SERVER_JS],
		env: {
			DATAAGENT_URL: BASE_URL,
			DATAAGENT_TOKEN: TOKEN,
			DATAAGENT_USER: USER,
		},
		exposure: EXPOSURE as "codemode" | "deferred" | "direct" | "hidden",
		description:
			"DataAgent 云边一体化 SQL 平台：NL2SQL、SQL 执行/优化、知识库、语义层、血缘、RSI、治理与决策模型。",
	});

	pi.registerFlag("dataagent-poll", {
		description: "Poll DataAgent cloud health every 20s and keep the footer status",
		type: "boolean",
		default: true,
	});
	pi.registerFlag("dataagent-pet", {
		description: "Show the Ignis ASCII pet above the editor (same as /dataagent pet on)",
		type: "boolean",
		default: false,
	});

	pi.registerTool({
		name: "dataagent_health",
		label: "DataAgent Health",
		description: "探测 DataAgent 云端 /api/health 并给出 RCA 一行结论（离线/延迟/正常）。不发 SQL、不回传 Token。",
		parameters: params(),
		async execute(_toolCallId: string, _params: unknown, _signal: AbortSignal | undefined, _onUpdate: unknown, ctx: ExtensionToolContext) {
			const snapshot = await refresh(ctx, false);
			const finding = snapshot.report.findings[0];
			return textResult(
				[
					`state=${snapshot.report.state} code=${finding.code}`,
					`url=${BASE_URL} health=${lastHealth?.ok ? "UP" : "DOWN"} latency=${lastHealth?.ms ?? "?"}ms`,
					`detail=${finding.title}${finding.evidence ? `（${finding.evidence}）` : ""}`,
					`advice=${finding.advice}`,
				].join("\n"),
			);
		},
	});

	pi.registerTool({
		name: "dataagent_diagnose",
		label: "DataAgent Diagnose",
		description:
			"端云根因诊断：并行探测 health/ops/audit/rsi，按 DSH 观测插件同一套规则给出 finding、建议与可复制 JSON。",
		parameters: params(),
		async execute(_toolCallId: string, _params: unknown, _signal: AbortSignal | undefined, _onUpdate: unknown, ctx: ExtensionToolContext) {
			const snapshot = await refresh(ctx, true);
			return textResult(renderDiag(snapshot.report, meta(), snapshot.probes, edge));
		},
	});

	pi.registerTool({
		name: "dataagent_audit_overview",
		label: "DataAgent Audit Overview",
		description: "读取云端审计概览（/api/audit/overview）：24h 操作数、失败数、SQL 拦截数、Top 动作。",
		parameters: params(),
		async execute() {
			const result = await probe("/api/audit/overview");
			return textResult(
				`HTTP ${result.status} · ${result.ms}ms\n` + (result.ok ? JSON.stringify(result.json, null, 2) : (result.error ?? "请求失败")),
			);
		},
	});

	pi.registerTool({
		name: "dataagent_rsi_overview",
		label: "DataAgent RSI Overview",
		description: "读取云端 RSI 实验概览（/api/rsi/overview）：实验规模、最佳 quality/cost、最近 run。",
		parameters: params(),
		async execute() {
			const result = await probe("/api/rsi/overview");
			return textResult(
				`HTTP ${result.status} · ${result.ms}ms\n` + (result.ok ? JSON.stringify(result.json, null, 2) : (result.error ?? "请求失败")),
			);
		},
	});

	pi.registerCommand("dataagent", {
		description: "DataAgent 健康检查 / 端云诊断 / Studio / 宠物（/dataagent help）",
		getArgumentCompletions: (prefix: string) =>
			["health", "diag", "studio", "tools", "pet", "help"]
				.filter((item) => item.startsWith(prefix))
				.map((item) => ({ value: item, label: item })),
		handler: (args, ctx) => runCommand(pi, args, ctx),
	});

	pi.on("session_start", async (event, ctx) => {
		petOn = pi.getFlag("dataagent-pet") === true;
		lastNotifiedState = undefined;
		startPolling(pi, ctx);
		if (ctx.mode === "tui") {
			updateUi(ctx);
		}
		void event.reason;
	});

	pi.on("session_shutdown", async (_event, ctx) => {
		stopPolling(ctx);
	});

	pi.on("tool_execution_start", (event) => {
		if (isDataAgentTool(event.toolName)) edge.toolCalls += 1;
	});

	pi.on("tool_execution_end", (event) => {
		if (!isDataAgentTool(event.toolName)) return;
		if (event.isError) {
			edge.failures += 1;
			const result = event.result as { content?: Array<{ text?: string }> } | undefined;
			const text = Array.isArray(result?.content)
				? result.content.map((item) => item?.text ?? "").join(" ").trim()
				: "";
			edge.lastError = text.slice(0, 200) || "tool error";
		}
		edge.lastTool = event.toolName;
		edge.lastMs = event.durationMs;
	});
}
