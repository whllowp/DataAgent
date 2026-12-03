/**
 * DataAgent Pi plugin — the Pi counterpart of the DSH bundle (`@local/dataagent-dsh`).
 *
 * Registers the DataAgent MCP stdio server so its full tool surface
 * (NL2SQL, SQL execution/optimization, knowledge base, semantic layer,
 * lineage, RSI evolution, query governance, decision model, ...) is reachable
 * as `mcp__dataagent__*` tools, plus a `/dataagent` command that reports the
 * backend health.
 *
 * Environment overrides (optional):
 *   DATAAGENT_MCP_SERVER  absolute path to mcp-server/server.js
 *   DATAAGENT_URL         DataAgent cloud base URL  (default http://127.0.0.1:8080)
 *   DATAAGENT_TOKEN       X-API-Key token           (default dataagent-dev-token)
 *   DATAAGENT_USER        X-User-Id                 (default pi-agent)
 */

import { fileURLToPath } from "node:url";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SERVER_JS = path.resolve(here, "../../mcp-server/server.js");
const SERVER_JS = process.env.DATAAGENT_MCP_SERVER ?? DEFAULT_SERVER_JS;

const DATAAGENT_URL = (process.env.DATAAGENT_URL ?? "http://127.0.0.1:8080").replace(/\/+$/, "");
const DATAAGENT_TOKEN = process.env.DATAAGENT_TOKEN ?? "dataagent-dev-token";
const DATAAGENT_USER = process.env.DATAAGENT_USER ?? "pi-agent";

export default function dataagentPlugin(pi: ExtensionAPI) {
	pi.registerMcpServer("dataagent", {
		command: "node",
		args: [SERVER_JS],
		env: {
			DATAAGENT_URL,
			DATAAGENT_TOKEN,
			DATAAGENT_USER,
		},
		exposure: "codemode",
		description:
			"DataAgent 云边一体化 SQL 平台：NL2SQL、SQL 执行/优化、知识库、语义层、血缘、RSI、治理与决策模型。",
	});

	pi.registerCommand("dataagent", {
		description: "Check the DataAgent backend health",
		handler: async (_args, ctx) => {
			let line: string;
			try {
				const res = await fetch(`${DATAAGENT_URL}/api/health`, {
					signal: AbortSignal.timeout(5000),
				});
				line = `DataAgent backend ${DATAAGENT_URL} → HTTP ${res.status}`;
			} catch {
				line = `DataAgent backend ${DATAAGENT_URL} → unreachable`;
			}
			ctx.ui.notify(line, "info");
		},
	});
}
