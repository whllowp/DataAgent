// End-to-end verification for the DataAgent Pi plugin, without an LLM in the loop.
//
// Loads extensions/index.ts through pi's own TypeScript loader (jiti, from the installed
// pi 1.7.0), drives it with a fake ExtensionAPI/ExtensionContext, and checks:
//   * MCP registration shape (stdio node server.js, env, exposure, description)
//   * native tools / commands / flags / argument completions
//   * real backend probe (default http://127.0.0.1:8080) through /dataagent health + diag
//   * mocked failure modes (unreachable, 401 audit, latency) and the matching RCA codes
//   * pet widget on/off, tools command, tool execute, and Pi-side edge counters (PI_CLIENT_ERROR)
//
// Usage: node verify-pi.mjs            (from pi-plugin/)
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PI_RELEASE = "C:/Users/13423/.pi/agent/install/releases/1.7.0";
const jitiEntry = pathToFileURL(path.join(PI_RELEASE, "node_modules/jiti/lib/jiti.mjs")).href;

const { createJiti } = await import(jitiEntry);
const jiti = createJiti(import.meta.url, { interopDefault: false });
const pluginUrl = pathToFileURL(path.join(here, "extensions/index.ts")).href;
const rcaUrl = pathToFileURL(path.join(here, "extensions/rca.ts")).href;

const plugin = (await jiti.import(pluginUrl)).default;
const rca = await jiti.import(rcaUrl);

let checks = 0;
let failures = 0;
function check(ok, label, detail = "") {
	checks += 1;
	if (ok) {
		console.log(`  ok    ${label}`);
	} else {
		failures += 1;
		console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
	}
}

function jsonResponse(status, body) {
	const text = JSON.stringify(body ?? {});
	return { ok: status >= 200 && status < 300, status, text: async () => text };
}

function makeUi() {
	return {
		notifies: [],
		statuses: [],
		widgets: [],
		notify(message, type) {
			this.notifies.push({ message, type });
		},
		setStatus(key, text) {
			this.statuses.push({ key, text });
		},
		setWidget(key, content, options) {
			this.widgets.push({ key, content, options });
		},
	};
}

function makeCtx(mode = "tui") {
	return { mode, hasUI: true, cwd: here, ui: makeUi() };
}

function makePi() {
	const reg = { mcp: [], tools: [], commands: [], flags: [], messages: [], handlers: {}, execs: [] };
	const pi = {
		registerMcpServer: (name, config) => reg.mcp.push({ name, config }),
		registerTool: (tool) => reg.tools.push(tool),
		registerCommand: (name, options) => reg.commands.push({ name, options }),
		registerFlag: (name, options) => reg.flags.push({ name, options }),
		getFlag: () => undefined,
		getMcpServers: () => [{ name: "dataagent", config: { exposure: "codemode" }, extensionPath: pluginUrl }],
		getAllTools: () => [{ name: "mcp__dataagent__dataagent_execute_sql" }, { name: "dataagent_health" }],
		exec: async (command, args) => {
			reg.execs.push({ command, args });
			return { code: 0 };
		},
		sendMessage: (message) => reg.messages.push(message),
		on: (event, handler) => {
			(reg.handlers[event] ??= []).push(handler);
		},
	};
	return { pi, reg };
}

const realFetch = globalThis.fetch;
const { pi, reg } = makePi();
plugin(pi);

function command(name = "dataagent") {
	return reg.commands.find((entry) => entry.name === name).options;
}

async function runCommand(argsText, ctx = makeCtx()) {
	await command().handler(argsText, ctx);
	return ctx;
}

console.log("Static registration");
check(reg.mcp.length === 1 && reg.mcp[0].name === "dataagent", "registers exactly one MCP server named dataagent");
const mcp = reg.mcp[0].config;
check(mcp.command === "node", "MCP server runs `node`", mcp.command);
check(Array.isArray(mcp.args) && /mcp-server[\\/]server\.js$/.test(mcp.args[0] ?? ""), "MCP args point at mcp-server/server.js", String(mcp.args?.[0]));
check(mcp.env?.DATAAGENT_URL === "http://127.0.0.1:8080", "MCP env DATAAGENT_URL defaults to 8080", String(mcp.env?.DATAAGENT_URL));
check(mcp.env?.DATAAGENT_USER === "pi-agent", "MCP env DATAAGENT_USER defaults to pi-agent", String(mcp.env?.DATAAGENT_USER));
check(mcp.exposure === "codemode", "MCP exposure defaults to codemode", String(mcp.exposure));
check(typeof mcp.description === "string" && mcp.description.includes("DataAgent"), "MCP server has a model-facing description");

const toolNames = reg.tools.map((tool) => tool.name).sort();
check(
	JSON.stringify(toolNames) === JSON.stringify(["dataagent_audit_overview", "dataagent_diagnose", "dataagent_health", "dataagent_rsi_overview"]),
	"registers 4 native tools",
	toolNames.join(","),
);
check(
	reg.tools.every(
		(tool) =>
			tool.label &&
			tool.description &&
			tool.parameters &&
			tool.parameters.type === "object" &&
			typeof tool.execute === "function",
	),
	"every native tool has label/description/JSON-schema parameters/execute",
);
check(reg.flags.length === 2 && reg.flags.some((flag) => flag.name === "dataagent-pet"), "registers --dataagent-poll and --dataagent-pet");
check(reg.commands.length === 1 && reg.commands[0].name === "dataagent", "registers the /dataagent command");
const completions = command().getArgumentCompletions("d");
check(
	Array.isArray(completions) && completions.some((item) => item.value === "diag"),
	"argument completions filter on the prefix",
	JSON.stringify(completions),
);

console.log("\nReal backend (http://127.0.0.1:8080)");
const healthCtx = await runCommand("");
const healthNote = healthCtx.ui.notifies.at(-1);
check(Boolean(healthNote), "`/dataagent health` notifies");
check(/DataAgent (正常|需关注|离线)/.test(healthNote?.message ?? ""), "health line carries a Chinese state", healthNote?.message);
check(
	healthCtx.ui.statuses.some((entry) => entry.key === "dataagent" && /^DA /.test(entry.text ?? "")),
	"health command updates the footer status",
	JSON.stringify(healthCtx.ui.statuses.at(-1)),
);

const diagCtx = await runCommand("diag");
const diagMessage = reg.messages.at(-1);
check(diagMessage?.content?.includes("DataAgent 端云诊断"), "`/dataagent diag` writes the diagnosis into the transcript");
check(diagMessage?.content?.includes("```json"), "diag includes a copy-paste JSON block");

const healthTool = reg.tools.find((tool) => tool.name === "dataagent_health");
const toolResult = await healthTool.execute("t1", {}, undefined, undefined, makeCtx());
check(toolResult.content?.[0]?.text?.startsWith("state="), "dataagent_health tool returns state=...", toolResult.content?.[0]?.text?.slice(0, 60));

const auditTool = reg.tools.find((tool) => tool.name === "dataagent_audit_overview");
const auditResult = await auditTool.execute("t2", {}, undefined, undefined, makeCtx());
check(/^HTTP \d+/.test(auditResult.content?.[0]?.text ?? ""), "dataagent_audit_overview returns HTTP status", auditResult.content?.[0]?.text?.slice(0, 40));

console.log("\nFailure modes (mocked cloud)");
globalThis.fetch = async () => {
	throw new Error("ECONNREFUSED 127.0.0.1:8080");
};
const downCtx = await runCommand("health");
const downNote = downCtx.ui.notifies.at(-1);
check(downNote?.message?.includes("离线") && downNote?.message?.includes("CLOUD_UNREACHABLE"), "unreachable → 离线 / CLOUD_UNREACHABLE", downNote?.message);
check(downNote?.type === "error", "unreachable uses the error notification type", downNote?.type);
check(downCtx.ui.statuses.at(-1)?.text?.startsWith("DA 离线"), "footer status shows DA 离线", downCtx.ui.statuses.at(-1)?.text);

globalThis.fetch = async (url) => {
	const route = String(url).replace("http://127.0.0.1:8080", "");
	if (route === "/api/health") return jsonResponse(200, { status: "UP", version: "0.1.0" });
	if (route === "/api/ops/overview") return jsonResponse(200, { queriesToday: 3, failedQueries: 0, p95DurationMs: 12 });
	if (route === "/api/audit/overview") return jsonResponse(401, { error: "unauthorized" });
	return jsonResponse(200, { runs: 0 });
};
const aclCtx = await runCommand("diag");
check(reg.messages.at(-1)?.content?.includes("AUTH_OR_ACL"), "401 on audit → AUTH_OR_ACL in the diagnosis");

const latency = rca.computeRca({ health: { ok: true, status: 200, ms: 2100 } });
check(latency.findings.some((f) => f.code === "CLOUD_LATENCY") && latency.state === "warn", "health 2100ms → CLOUD_LATENCY / warn");

const opsFail = rca.computeRca({ health: { ok: true, status: 200, ms: 10 }, ops: { ok: false, status: 500, ms: 20, error: "boom" } });
check(opsFail.findings.some((f) => f.code === "CLOUD_PARTIAL"), "health ok + ops 500 → CLOUD_PARTIAL");

const failedQueries = rca.computeRca({
	health: { ok: true, status: 200, ms: 10 },
	ops: { ok: true, status: 200, ms: 12, json: { failedQueries: 2 } },
});
check(failedQueries.findings.some((f) => f.code === "DATASOURCE_FAILURE"), "failedQueries>0 → DATASOURCE_FAILURE");

const blocked = rca.computeRca({
	health: { ok: true, status: 200, ms: 10 },
	ops: { ok: true, status: 200, ms: 12, json: {} },
	audit: { ok: true, status: 200, ms: 12, json: { blocked24h: 4 } },
});
check(blocked.findings.some((f) => f.code === "SQL_GUARD_BLOCK"), "blocked24h>0 → SQL_GUARD_BLOCK");

console.log("\nPet, tools command, edge counters");
globalThis.fetch = async (url) => {
	const route = String(url).replace("http://127.0.0.1:8080", "");
	if (route === "/api/health") return jsonResponse(200, { status: "UP" });
	return jsonResponse(200, {});
};
const petCtx = await runCommand("pet on");
const petWidget = petCtx.ui.widgets.filter((entry) => entry.key === "dataagent-pet").at(-1);
check(Array.isArray(petWidget?.content) && petWidget.content.some((line) => line.includes("Ignis")), "`/dataagent pet on` renders the ASCII pet above the editor");
check(petWidget?.options?.placement === "aboveEditor", "pet widget uses aboveEditor placement", JSON.stringify(petWidget?.options));
const petOffCtx = await runCommand("pet off");
check(petOffCtx.ui.widgets.at(-1)?.content === undefined, "`/dataagent pet off` clears the widget");

const toolsCtx = await runCommand("tools");
check(reg.messages.at(-1)?.content?.includes("MCP dataagent：已注册"), "`/dataagent tools` reports the registered MCP server");

const toolStart = reg.handlers.tool_execution_start?.at(-1);
const toolEnd = reg.handlers.tool_execution_end?.at(-1);
toolStart?.({ type: "tool_execution_start", toolCallId: "x", toolName: "mcp__dataagent__dataagent_execute_sql", args: {} });
toolEnd?.({
	type: "tool_execution_end",
	toolCallId: "x",
	toolName: "mcp__dataagent__dataagent_execute_sql",
	isError: true,
	result: { content: [{ text: "connection refused" }] },
	durationMs: 7,
});
const edgeDiag = rca.computeRca({
	health: { ok: true, status: 200, ms: 9 },
	ops: { ok: true, status: 200, ms: 9, json: {} },
	audit: { ok: true, status: 200, ms: 9, json: { blocked24h: 0 } },
	edge: { toolCalls: 1, failures: 1, lastTool: "mcp__dataagent__dataagent_execute_sql", lastMs: 7, lastError: "connection refused" },
});
check(edgeDiag.findings.some((f) => f.code === "PI_CLIENT_ERROR"), "failed dataagent MCP tool → PI_CLIENT_ERROR");

const sessionStart = reg.handlers.session_start?.at(-1);
const sessionCtx = makeCtx("tui");
await sessionStart?.({ type: "session_start", reason: "startup" }, sessionCtx);
await new Promise((resolve) => setTimeout(resolve, 50));
check(sessionCtx.ui.statuses.some((entry) => entry.key === "dataagent"), "session_start starts polling and sets the footer status");
const shutdown = reg.handlers.session_shutdown?.at(-1);
await shutdown?.({ type: "session_shutdown", reason: "quit" }, sessionCtx);
check(sessionCtx.ui.statuses.at(-1)?.text === undefined, "session_shutdown clears the footer status");

globalThis.fetch = realFetch;

console.log(`\n${failures === 0 ? "VERIFY PASS" : "VERIFY FAIL"}  checks=${checks} failures=${failures}`);
process.exitCode = failures === 0 ? 0 : 1;
