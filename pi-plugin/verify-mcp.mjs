// Verify DataAgent MCP server speaks valid stdio JSON-RPC (initialize + tools/list).
import { spawn } from "node:child_process";
import readline from "node:readline";

const child = spawn("node", ["E:/DataAgent/dataagent/mcp-server/server.js"], {
  stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, DATAAGENT_URL: "http://127.0.0.1:8080", DATAAGENT_TOKEN: "dataagent-dev-token" },
});

const rl = readline.createInterface({ input: child.stdout });
let id = 0;
const pending = new Map();
let toolCount = -1;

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

try {
  const init = await request("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "pi-verify", version: "0.0.0" },
  });
  console.log("initialize OK, server:", JSON.stringify(init.result?.serverInfo ?? init.result));

  await request("notifications/initialized", {});

  const tools = await request("tools/list", {});
  const list = tools.result?.tools ?? [];
  toolCount = list.length;
  console.log("tools/list →", toolCount, "tools");
  console.log("sample:", list.slice(0, 5).map((t) => t.name).join(", "));
  if (toolCount !== 71) {
    console.error("EXPECTED 71 tools, got", toolCount);
    process.exitCode = 1;
  }
} catch (e) {
  console.error("handshake failed:", e);
  process.exitCode = 1;
} finally {
  child.stdin.end();
  setTimeout(() => { child.kill(); process.exit(process.exitCode ?? 0); }, 200);
}
