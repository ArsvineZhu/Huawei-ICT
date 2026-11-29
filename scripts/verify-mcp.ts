import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const state = await mkdtemp(join(tmpdir(), "mingzheng-mcp-"));
Bun.env.STATE_DIR = state;
Bun.env.MCP_TOKEN = crypto.randomUUID();
const { openApplication } = await import("../src/server/application");
const { createMcpHandler } = await import("../src/server/mcp");
const app = await openApplication();
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: createMcpHandler(app) });
const client = new Client({ name: "mingzheng-protocol-check", version: "1.0.0" });
const url = new URL("/mcp", server.url);
const transport = new StreamableHTTPClientTransport(url,
  { requestInit: { headers: { Authorization: "Bearer " + Bun.env.MCP_TOKEN } } });
try {
  assert.equal((await fetch(url)).status, 401);
  await client.connect(transport);
  const list = await client.listTools();
  const names = list.tools.map(tool => tool.name);
  assert.ok(names.includes("evidence_search") && names.includes("finance_recompute"));
  const handle = crypto.randomUUID();
  app.storage.writeTask({ id: crypto.randomUUID(), caseId: "yonyou-2023", asOf: "2024-07-11",
    state: "running", turns: 1, events: [], turnId: crypto.randomUUID(), runContextId: handle });
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: { runContextId: handle, ...args } });
    assert.equal(result.isError, undefined);
    const blocks = result.content as { type: string; text: string }[];
    assert.equal(blocks[0].type, "text");
    assert.deepEqual(JSON.parse(blocks[0].text), result.structuredContent);
    return { data: (result.structuredContent as { data: Record<string, any> }).data, bytes: Buffer.byteLength(blocks[0].text) };
  }
  const search = await call("evidence_search", { query: "累计摊销", limit: 3 });
  assert.ok(search.data.hits.length > 0);
  const result = await call("finance_review");
  assert.ok(result.bytes > 512);
  assert.equal(result.data.knownSubtotal, "-2653980019");
  assert.equal(result.data.adjustedProfit, undefined);
  const saved = await call("finance_recompute", { expectedBasis: result.data.basis });
  assert.ok(app.storage.result(saved.data.id));
  const comparison = await call("revision_preview", { before: "2024-03-30" });
  assert.equal(comparison.data.changes[0].metric, "A");
  assert.equal(comparison.data.changes[0].before.status, "missing");
  assert.equal(comparison.data.changes[0].after.status, "partial");
  const forbidden = await client.callTool({ name: "finance_review", arguments: { runContextId: crypto.randomUUID() } });
  assert.equal(forbidden.isError, true);
  console.log(JSON.stringify({ tools: names, sample: { sourceHits: search.data.hits.length,
    completeFinanceResultBytes: result.bytes, knownSubtotal: result.data.knownSubtotal,
    savedResultId: saved.data.id } }, null, 2));
} finally {
  await client.close();
  server.stop(true);
  app.storage.db.close();
  app.knowledge.close();
  await rm(state, { recursive: true });
}
