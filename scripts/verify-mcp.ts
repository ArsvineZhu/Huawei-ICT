import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { artifactRefSchema, commitPointSchema, selectionSchema } from "@themelios/core";
import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const envelope = z.object({ result: z.object({ traceId: z.uuid(), data: z.unknown() }) });
const status = z.object({ status: z.string() });
const financeReview = z.object({
  basis: z.string().length(64),
  knownSubtotal: z.string(),
  adjustedProfit: z.string().optional(),
  items: z.array(z.object({ metric: z.string(), status: z.string() })),
});
const savedReview = financeReview.extend({
  id: z.string(),
  resultRef: artifactRefSchema,
  asOf: z.string(),
  at: commitPointSchema,
  snapshotId: z.string().min(1),
  sources: z.array(selectionSchema).min(2),
  supersedesResultId: z.string().nullable(),
});
const notFound = z.object({ error: z.object({ code: z.string(), details: z.object({ status: z.literal(404) }) }) });
const comparison = z.object({ changes: z.array(z.object({
  metric: z.string(), before: status, after: status,
})) });
const searchResult = z.object({
  mode: z.string(),
  hits: z.array(z.object({ evidence: z.object({ id: z.string(), page: z.number().int().positive() }) })),
});

const state = await mkdtemp(join(tmpdir(), "mingzheng-mcp-"));
const token = crypto.randomUUID();
Bun.env.STATE_DIR = state;
Bun.env.MCP_TOKEN = token;

try {
  const { openApplication } = await import("../src/server/application");
  const { createMcpHandler } = await import("../src/server/mcp");
  const app = await openApplication();
  try {
    const handler = createMcpHandler(app);
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request, current) => handler.fetch(request, (seconds) => current.timeout(request, seconds)),
    });
    const url = new URL("/mcp", server.url);
    const client = new Client({ name: "mingzheng-protocol-check", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(url,
      { requestInit: { headers: { Authorization: `Bearer ${token}` } } });
    try {
      assert.equal((await fetch(url)).status, 401);
      assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${crypto.randomUUID()}` } })).status, 401);
      await client.connect(transport);
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      for (const name of ["evidence_search", "evidence_get", "finance_review", "finance_recompute", "revision_preview", "knowledge_impact"]) {
        assert.ok(names.includes(name), `Missing remote tool ${name}`);
      }

      function start(asOf: string) {
        const task = app.storage.writeTask({
          id: crypto.randomUUID(), caseId: "yonyou-2023", asOf,
          state: "running", turns: 1, events: [], turnId: crypto.randomUUID(), runContextId: crypto.randomUUID(),
        });
        return { runContextId: task.runContextId!, traceId: task.turnId };
      }

      async function call<T>(run: ReturnType<typeof start>, name: string, schema: z.ZodType<T>, args: Record<string, unknown> = {}) {
        const response = await client.callTool({ name, arguments: { runContextId: run.runContextId, ...args } });
        assert.notEqual(response.isError, true, JSON.stringify(response.structuredContent));
        assert.ok("content" in response && Array.isArray(response.content), "Expected tool message content");
        const first: unknown = response.content[0];
        const block = z.object({ type: z.literal("text"), text: z.string() }).parse(first);
        const decoded: unknown = JSON.parse(block.text);
        assert.deepEqual(decoded, response.structuredContent);
        const { result } = envelope.parse(decoded);
        assert.equal(result.traceId, run.traceId);
        return { data: schema.parse(result.data), bytes: Buffer.byteLength(block.text) };
      }

      const before = start("2024-03-30");
      const after = start("2024-07-11");
      const search = await call(after, "evidence_search", searchResult, { query: "累计摊销", limit: 3 });
      assert.ok(search.data.hits.length > 0);
      const evidence = await call(after, "evidence_get", z.object({
        evidence: z.object({ id: z.string(), page: z.number(), quote: z.string().min(1) }),
      }), { evidenceId: "y-a-q" });
      assert.equal(evidence.data.evidence.page, 14);

      const unavailable = await client.callTool({
        name: "evidence_get", arguments: { runContextId: before.runContextId, evidenceId: "y-a-q" },
      });
      assert.equal(unavailable.isError, true);
      assert.equal(notFound.parse(unavailable.structuredContent).error.code, "ict.evidence_not_found");
      const forbidden = await client.callTool({ name: "finance_review", arguments: { runContextId: crypto.randomUUID() } });
      assert.equal(forbidden.isError, true);

      const earlier = await call(before, "finance_review", financeReview);
      const original = await call(before, "finance_recompute", savedReview, { expectedBasis: earlier.data.basis });
      const later = await call(after, "finance_review", financeReview);
      assert.ok(later.bytes > 512);
      assert.equal(later.data.knownSubtotal, "-2653980019");
      assert.equal(later.data.adjustedProfit, undefined);
      const updated = await call(after, "finance_recompute", savedReview, {
        expectedBasis: later.data.basis, supersedesResultId: original.data.id,
      });
      assert.notEqual(original.data.id, updated.data.id);
      assert.equal(updated.data.supersedesResultId, original.data.id);
      const originalRecord = await app.storage.result(original.data.id);
      const updatedRecord = await app.storage.result(updated.data.id);
      assert.equal(originalRecord?.resultRef, original.data.resultRef);
      assert.equal(updatedRecord?.resultRef, updated.data.resultRef);
      assert.equal(originalRecord?.asOf, "2024-03-30");
      assert.equal(originalRecord?.items.find(({ metric }) => metric === "A")?.status, "missing");
      assert.equal(updatedRecord?.items.find(({ metric }) => metric === "A")?.status, "partial");
      assert.deepEqual(savedReview.parse(updatedRecord), updated.data);
      const locator = app.getEvidence("y-a-q", { caseId: "yonyou-2023", asOf: updated.data.asOf, at: updated.data.at }).evidence;
      assert.ok(updated.data.sources.some(source => source.ref === locator.selection.ref &&
        source.range?.kind === "pages" && source.range.start === locator.page));
      assert.ok(updated.data.sources.some(source => source.ref === locator.parseRef &&
        source.range?.kind === "json" && source.range.pointer === locator.locator));
      for (const { data } of [original, updated]) {
        const replayed = await app.replayResult(data.id);
        assert.deepEqual(savedReview.parse(JSON.parse(JSON.stringify(replayed))), data);
      }

      const sourceId = "yonyou-inquiry-2023";
      const impact = await call(after, "knowledge_impact", z.object({
        sourceIds: z.array(z.string()), observationIds: z.array(z.string()), metrics: z.array(z.string()),
        resultIds: z.array(z.string()),
      }), { sourceId });
      assert.deepEqual(impact.data, {
        sourceIds: [sourceId], observationIds: ["y-A-q"], metrics: ["A"], resultIds: [updated.data.id],
      });
      const future = await client.callTool({ name: "knowledge_impact", arguments: { runContextId: before.runContextId, sourceId } });
      assert.equal(future.isError, true);
      assert.equal(notFound.parse(future.structuredContent).error.code, "ict.knowledge_rejected");

      const preview = await call(after, "revision_preview", comparison, { before: "2024-03-30" });
      const change = preview.data.changes.find(({ metric }) => metric === "A");
      assert.equal(change?.before.status, "missing");
      assert.equal(change?.after.status, "partial");
      console.log(JSON.stringify({
        tools: names,
        sample: {
          sourceHits: search.data.hits.length, searchMode: search.data.mode,
          completeFinanceResultBytes: later.bytes, knownSubtotal: later.data.knownSubtotal,
          earlierResultId: original.data.id, laterResultId: updated.data.id,
        },
      }, null, 2));
    } finally {
      try {
        await client.close();
      } finally {
        server.stop(true);
        await handler.close();
      }
    }
  } finally {
    await app.close();
  }
} finally {
  await rm(state, { recursive: true });
}
