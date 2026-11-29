import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import type { Application } from "./application";
import type { AgentTask } from "./storage";
import { metricLabels } from "../finance/indicators";
import { AppError, sameSecret } from "./storage";
import { date, id, observationInput, proposalInput } from "./schema";

const responseLimit = 16 * 1024;

export function createMcpHandler(app: Application) {
  return async (request: Request) => {
    const token = Bun.env.MCP_TOKEN;
    if (token && !sameSecret(request.headers.get("authorization") ?? "", "Bearer " + token)) {
      return new Response("MCP authentication required", { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
    }
    const server = new McpServer({ name: "mingzheng-finance", version: "1.0.0" });
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    const context = z.object({ runContextId: z.uuid().describe("工作台北向会话 metadata 提供的当前运行句柄") });

    function tool<S extends z.ZodRawShape>(name: string, description: string, shape: S,
      execute: (args: z.output<z.ZodObject<S>>, task: AgentTask) => unknown | Promise<unknown>) {
      const schema = { ...context.shape, ...shape } as z.ZodRawShape;
      server.registerTool(name, { description, inputSchema: schema }, async (raw) => {
        try {
          const { runContextId } = context.parse(raw);
          const task = app.nexent.taskContext(runContextId);
          const result = { traceId: task.turnId, data: await execute(z.object(shape).parse(raw), task) };
          const body = JSON.stringify(result);
          if (Buffer.byteLength(body) > responseLimit) throw new AppError(413, "TOOL_RESULT_LIMIT", "请缩小查询范围或分次读取证据。");
          const latest = app.storage.task(task.id);
          if (latest?.turnId === task.turnId && latest?.state === "running") {
            app.storage.writeTask({ ...latest, events: [...latest.events, { type: "mcp_call", tool: name }].slice(-100) });
          }
          return { content: [{ type: "text", text: body }], structuredContent: result as Record<string, unknown> };
        } catch (error) {
          const payload = { error: { code: error instanceof AppError ? error.code : "TOOL_REJECTED",
            message: error instanceof Error ? error.message : "操作未完成。" } };
          return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload, isError: true };
        }
      });
    }

    function proposal(task: AgentTask, proposalId: string) {
      const item = app.knowledge.proposals({ caseId: task.caseId }).find(p => p.id === proposalId);
      if (!item) throw new AppError(404, "PROPOSAL_NOT_FOUND", "当前案例中找不到该复核提案。");
      return item;
    }

    tool("evidence_search", "在案例、知识日期内检索披露证据。返回来源、物理页和证据 ID。", {
      query: z.string().trim().min(1).max(250), limit: z.number().int().min(1).max(8).default(4),
    }, ({ query, limit }, task) => app.knowledge.search({ query, limit, caseId: task.caseId, asOf: task.asOf }));

    tool("evidence_get", "按证据 ID 读取原文、来源版本、物理页、定位区域。", { evidenceId: id },
      ({ evidenceId }, task) => app.getEvidence(evidenceId, task));

    tool("fact_submit", "提交待审候选观测。已知金额必须保留原文并指定数值证据。人审后才进入计算。", {
      observation: observationInput.omit({ caseId: true }),
      valueEvidenceId: id.optional(),
    }, ({ observation, valueEvidenceId }, task) => {
      const scope = app.caseInfo(task.caseId);
      if (observation.period !== scope.period || observation.scope !== scope.scope || observation.effectiveAt > task.asOf) {
        throw new AppError(400, "OBSERVATION_SCOPE", "候选观测须符合当前报告期、合并范围和知识日期。");
      }
      for (const evidenceId of observation.evidenceIds) app.getEvidence(evidenceId, task);
      const candidate = app.knowledge.submitCandidate({ observation: { ...observation, caseId: task.caseId },
        valueEvidenceId, submittedBy: app.nexent.agentName });
      return { candidateId: candidate.id, observationId: observation.id, status: candidate.status };
    });

    tool("finance_review", "计算本期情景预览，返回 P、S_nr、C、A 的口径、证据、缺项和计算基线。", {},
      (_, task) => {
        const { items, conflicts, ...result } = app.compute({ caseId: task.caseId, asOf: task.asOf });
        const summary = ({ metric, status, value, unit, evidenceIds, reason }: typeof items[number]) =>
          ({ metric, label: metricLabels[metric], status, value, unit, evidenceIds, reason });
        return { ...result, items: items.map(summary), conflicts: conflicts.map(summary) };
      });

    tool("finance_recompute", "用当前预览基线保存情景底稿，或为已保存底稿登记后继快照。", {
      expectedBasis: z.string().length(64),
      supersedesResultId: id.optional(),
    }, ({ expectedBasis, supersedesResultId }, task) => app.save({ caseId: task.caseId, asOf: task.asOf }, expectedBasis, supersedesResultId));

    tool("revision_preview", "比较当前知识日期和更早日期。返回新增披露、变更指标及其影响。", {
      before: date,
    }, ({ before }, task) => {
      if (before >= task.asOf) throw new AppError(400, "DATE_ORDER", "请选择早于当前知识日期的对比日期。");
      const { before: earlier, after: later, changes, impact, ...summary } = app.difference(task.caseId, before, task.asOf);
      const result = ({ asOf, knownSubtotal, adjustedProfit, missing }: typeof earlier) =>
        ({ asOf, knownSubtotal, adjustedProfit, missing });
      const item = ({ status, value, unit, evidenceIds, reason }: typeof earlier.items[number]) =>
        ({ status, value, unit, evidenceIds, reason });
      return {
        ...summary, before: result(earlier), after: result(later),
        changes: changes.map(change => ({ metric: change.metric, before: item(change.before), after: item(change.after) })),
        impact: { documents: impact.documents, resultIds: impact.resultIds },
      };
    });

    tool("ontology_propose", "提出术语到本体概念的关系，附同案支持证据和排除证据。正式采用需人工复核。", proposalInput.shape,
      (input, task) => {
        for (const evidenceId of [...input.evidenceIds, ...(input.counterEvidenceIds ?? [])]) app.getEvidence(evidenceId, task);
        return app.knowledge.propose({ ...input, caseId: task.caseId });
      });

    tool("ontology_assess", "检查本体提案的支持证据、反例与受影响的数据。", { proposalId: id },
      ({ proposalId }, task) => { proposal(task, proposalId); return app.knowledge.assess(proposalId); });

    tool("knowledge_impact", "按披露或提案查找相关指标、证据及已存底稿。", {
      sourceId: id.optional(), proposalId: id.optional(),
    }, ({ sourceId, proposalId }, task) => app.impact({ caseId: task.caseId, asOf: task.asOf, sourceId, proposalId }));

    tool("review_request", "把同案待复核提案与会话关联。返回后请结束本轮，等待人工决定。", {
      proposalId: id,
    }, ({ proposalId }, task) => {
      const item = proposal(task, proposalId);
      if (item.status === "accepted" || item.status === "rejected") throw new AppError(409, "REVIEW_FINAL", "该提案已有正式决定。");
      app.storage.writeTask({ ...task, reviewId: item.id });
      return { reviewId: item.id, state: item.status ?? "pending" };
    });

    await server.connect(transport);
    try {
      return await transport.handleRequest(request);
    } finally {
      await server.close();
    }
  };
}
