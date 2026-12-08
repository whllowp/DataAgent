// End-to-end verification of the DataAgent MCP server over stdio JSON-RPC.
// Exercises the full chain MCP -> server.js -> backend HTTP -> H2 SQL -> result,
// exactly as the Pi MCP client drives it: initialize, tools/list, then real
// tools/call round-trips (list datasources + execute SQL + 10-round optimize).
import { spawn } from "node:child_process";
import readline from "node:readline";

const SERVER = process.env.DATAAGENT_MCP_SERVER ?? "E:/DataAgent/dataagent/mcp-server/server.js";
const child = spawn("node", [SERVER], {
  stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, DATAAGENT_URL: "http://127.0.0.1:8080", DATAAGENT_TOKEN: "dataagent-dev-token" },
});

const rl = readline.createInterface({ input: child.stdout });
let id = 0;
const pending = new Map();
let toolCount = -1;
let failures = 0;

child.stderr.on("data", (d) => process.stderr.write("[stderr] " + d));

function request(method, params) {
  const rid = ++id;
  return new Promise((resolve, reject) => {
    pending.set(rid, { resolve, reject });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: rid, method, params }) + "\n");
  });
}

rl.on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id != null && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    p.resolve(msg);
  }
});

child.on("error", (e) => { console.error("spawn error:", e.message); process.exit(1); });
child.on("exit", (code) => { console.log("child exited", code); });

function check(label, ok) {
  console.log((ok ? "PASS " : "FAIL ") + label);
  if (!ok) failures++;
}

async function callTool(name, args) {
  const r = await request("tools/call", { name, arguments: args });
  const content = r.result?.content ?? [];
  const text = content.find((c) => c.type === "text")?.text ?? "";
  if (r.result?.isError) throw new Error("tool error: " + text);
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  return parsed;
}

try {
  const init = await request("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "pi-verify", version: "0.0.0" },
  });
  check("initialize OK (" + (init.result?.serverInfo?.name ?? "?") + ")", !!init.result);

  await request("notifications/initialized", {});

  const tools = await request("tools/list", {});
  const list = tools.result?.tools ?? [];
  toolCount = list.length;
  check("tools/list → " + toolCount + " tools (expected 71)", toolCount === 71);

  // --- tools/call round-trips: real data through the whole chain ---

  const ds = await callTool("dataagent_list_datasources", {});
  const items = Array.isArray(ds) ? ds : (ds.items ?? ds.data ?? []);
  check("list_datasources returns ≥1 datasource", items.length >= 1);
  const dsId = items[0]?.id;
  if (dsId) console.log("  datasource:", items[0].name, "(" + items[0].dialect + ", " + dsId + ")");

  const exec = await callTool("dataagent_execute_sql", {
    datasourceId: dsId,
    sql: "SELECT * FROM customers LIMIT 3",
    maxRows: 3,
  });
  check("execute_sql SUCCESS (rowCount=" + exec.rowCount + ")", exec.status === "SUCCESS" && exec.rowCount === 3);

  const opt = await callTool("dataagent_sql_optimize", {
    datasourceId: dsId,
    sql: "SELECT * FROM sales_orders s JOIN customers c ON s.customer_id = c.id WHERE LOWER(c.name) LIKE '%客户-01%' ORDER BY s.order_date",
    rounds: 10,
  });
  const roundsOk = (opt.rounds ?? opt.roundCount ?? 0) >= 10;
  check("sql_optimize ran " + (opt.rounds ?? opt.roundCount ?? "?") + " rounds, verdict=" + (opt.verdict ?? "?") + ", runId=" + (!!opt.runId), roundsOk && !!opt.runId);

} catch (e) {
  console.error("e2e failed:", e.message ?? e);
  failures++;
} finally {
  child.stdin.end();
  setTimeout(() => {
    child.kill();
    process.exit(failures === 0 ? 0 : 1);
  }, 200);
}
