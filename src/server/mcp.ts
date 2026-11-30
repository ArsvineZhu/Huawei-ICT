import { appError, jsonSchema, type Json } from "@themelios/core";
import { KnowledgeError } from "@nous/knowledge";
import { defineOperation, standardPermission } from "@themelios/runtime/operations";
import { createSecrets } from "@themelios/runtime/secrets";
import { createHttpHandler, type TransportPolicy } from "@themelios/transports";
import { z } from "zod";
import type { CaseQuery } from "../contracts";
import { readAmountBinding } from "../finance/amount-proof";
import { metricLabels } from "../finance/indicators";
import { root, type Application } from "./application";
import { standardsForMetrics } from "./reference-evidence";
import { AppError, type AgentTask } from "./storage";
import { candidateObservationInput, date, id, proposalInput, validateProposalReferences } from "./schema";

const responseLimit = 16 * 1024;
const context = z.object({ runContextId: z.uuid().describe("工作台会话元数据中的运行句柄") });
const nativeScope = z.union([
  z.strictObject({ caseId: id, asOf: date }),
  z.strictObject({ company: z.string().trim().min(1).max(120), period: z.string().regex(/^\d{4}$/), asOf: date }),
]);
const readContext = z.object({
  runContextId: context.shape.runContextId.optional(),
  scope: nativeScope.optional().describe("从 Nexent 原生问答发起时，填写公开案例 ID，或确切公司简称与四位年度，以及 ISO 知识截止日。与 runContextId 二选一。"),
});
const sourceReceipt = z.object({ evidence: z.object({ id, page: z.number().int().positive() }), document: z.object({ title: z.string() }) });
const output = z.object({ traceId: z.string().optional(), data: jsonSchema });
const operation = defineOperation<Application>();

export function createMcpHandler(app: Application) {
  function resolveReadScope(scope: z.infer<typeof nativeScope>): CaseQuery {
    if ("caseId" in scope) {
      app.caseInfo(scope.caseId);
      return scope;
    }
    const matches = app.listCases().filter(item => item.company === scope.company && item.period === scope.period);
    if (matches.length !== 1) throw new AppError(404, "CASE_NOT_FOUND", "请给出工作台中的确切公司简称和报告年度，或案例编号。");
    return { caseId: matches[0].id, asOf: scope.asOf };
  }

  function scoped<S extends z.ZodRawShape>(name: string, description: string, shape: S,
    execute: (args: z.output<z.ZodObject<S>>, query: CaseQuery, task?: AgentTask) => unknown | Promise<unknown>,
    permission: string = standardPermission.read) {
    const readOnly = permission === standardPermission.read;
    return operation({
      id: name, description, permission, input: z.object({ ...(readOnly ? readContext.shape : context.shape), ...shape }), output,
      async execute(_app, raw) {
        try {
          const { runContextId, scope } = readContext.parse(raw);
          if (runContextId && scope) throw new AppError(400, "SCOPE_AMBIGUOUS", "工作台会话与显式案例范围只能选用一种。");
          const task = runContextId ? app.nexent.taskContext(runContextId) : undefined;
          const query = task ? { caseId: task.caseId, asOf: task.asOf, at: task.at }
            : readOnly && scope ? resolveReadScope(scope) : undefined;
          if (!query) throw new AppError(422, "SCOPE_REQUIRED", "请提供案例及知识日期，或从工作台发起当前会话。");
          const data = await execute(z.object(shape).parse(raw), query, task);
          const encoded = JSON.stringify({ traceId: task?.turnId, data });
          if (Buffer.byteLength(encoded) > responseLimit) throw new AppError(413, "TOOL_RESULT_LIMIT", "请缩小查询范围或分次读取证据。");
          const payload = output.parse(JSON.parse(encoded));
          const latest = task && app.storage.task(task.id);
          if (latest?.turnId === task?.turnId && latest?.state === "running") {
            const read = name === "evidence.get" ? sourceReceipt.parse(payload.data) : undefined;
            const source = read && { id: read.evidence.id, page: read.evidence.page, title: read.document.title };
            app.storage.writeTask({ ...latest, events: [...latest.events, { type: "mcp_call", tool: name.replace(".", "_"), ...(source ? { source } : {}) }].slice(-100) });
          }
          return payload;
        } catch (error) {
          if (error instanceof AppError) throw appError("ict." + error.code.toLowerCase(), { details: { message: error.message, status: error.status } });
          if (error instanceof KnowledgeError) throw appError("ict.knowledge_rejected", { details: { message: error.message, status: error.status } });
          throw error;
        }
      },
    });
  }

  function proposal(task: CaseQuery, proposalId: string) {
    const item = app.knowledge.proposals({ caseId: task.caseId }).find(p => p.id === proposalId);
    if (!item) throw new AppError(404, "PROPOSAL_NOT_FOUND", "当前案例中找不到该复核提案。");
    validateProposalReferences(app, item, task);
    return item;
  }

  const operations = [
    scoped("evidence.search", "在案例、知识日期内检索披露证据。firstEvidenceId 可以定位到检索行已绑定的金额格，ranks 保留该格的实际检索排序。", {
      query: z.string().trim().min(1).max(250), limit: z.number().int().min(1).max(8).default(4),
    }, async ({ query, limit }, scope) => {
      const result = await app.knowledge.search({ query, limit: Math.max(4, limit), caseId: scope.caseId, asOf: scope.asOf, at: scope.at });
      const first = result.hits[0];
      const value = first && !readAmountBinding(first.evidence) && result.hits.find(({ evidence }) =>
        evidence.documentId === first.evidence.documentId && evidence.page === first.evidence.page &&
        readAmountBinding(evidence)?.contextEvidenceIds.includes(first.evidence.id));
      const hits = value ? [value, ...result.hits.filter(hit => hit.evidence.id !== value.evidence.id)] : result.hits;
      return { ...result, hits: hits.slice(0, limit), firstEvidenceId: hits[0]?.evidence.id ?? null,
        ...(value && { matchedContextEvidenceId: first.evidence.id }) };
    }),
    scoped("evidence.get", "按证据 ID 读取原文、来源版本、物理页和定位区域。", { evidenceId: id },
      ({ evidenceId }, scope) => {
        const record = app.getEvidence(evidenceId, scope);
        const url = new URL(Bun.env.WORKBENCH_PUBLIC_URL || `http://127.0.0.1:${Bun.env.PORT || 4173}/`);
        url.search = new URLSearchParams({ case: scope.caseId, asOf: scope.asOf, evidence: evidenceId,
          ...(scope.at === undefined ? {} : { at: scope.at }) }).toString();
        url.hash = "overview";
        return { ...record, workbenchUrl: url.href };
      }),
    scoped("fact.submit", "登记带明确计量口径和原文的候选观测，供人工审阅。", {
      observation: candidateObservationInput,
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
    }, standardPermission.write),
    scoped("finance.review", "计算税前利润情景，并返回各指标口径、采用状态及证据。", {}, (_, task) => {
      const { items, conflicts, ...result } = app.compute(task);
      const summary = ({ metric, status, value, unit, evidenceIds, reason }: typeof items[number]) =>
        ({ metric, label: metricLabels[metric], status, value, unit, evidenceIds, reason });
      return { ...result, items: items.map(summary), conflicts: conflicts.map(summary) };
    }),
    scoped("finance.recompute", "使用当前预览基线采用新底稿，或登记已保存底稿的后继。", {
      expectedBasis: z.string().length(64), supersedesResultId: id.optional(),
    }, ({ expectedBasis, supersedesResultId }, task) => app.save(task, expectedBasis, supersedesResultId), standardPermission.write),
    scoped("revision.preview", "比较当前知识日期和更早日期，返回新增披露及变化指标。", { before: date },
      async ({ before }, task) => {
        if (before >= task.asOf) throw new AppError(400, "DATE_ORDER", "请选择早于当前知识日期的对比日期。");
        const { before: earlier, after: later, changes, impact, ...summary } = await app.difference(task.caseId, before, task.asOf, task.at);
        const result = ({ asOf, knownSubtotal, adjustedProfit, missing }: typeof earlier) =>
          ({ asOf, knownSubtotal, adjustedProfit, missing });
        const item = ({ status, value, unit, evidenceIds, reason }: typeof earlier.items[number]) =>
          ({ status, value, unit, evidenceIds, reason });
        return {
          ...summary, before: result(earlier), after: result(later),
          changes: changes.map(change => ({ metric: change.metric, before: item(change.before), after: item(change.after) })),
          impact: { documents: impact.documents, resultIds: impact.resultIds },
        };
      }),
    scoped("ontology.propose", "提交术语映射提案。补证时沿用原提案 ID，替换已批准映射时传入 supersedes。", proposalInput.shape, (input, task) => {
      validateProposalReferences(app, input, task);
      const item = app.knowledge.propose({ ...input, caseId: task.caseId });
      return { ...item, standards: standardsForMetrics([item.concept], task.asOf) };
    }, standardPermission.write),
    scoped("ontology.assess", "检查提案的支持证据、反例和受影响数据。", { proposalId: id },
      ({ proposalId }, scope) => {
        const item = proposal(scope, proposalId);
        const assessment = app.knowledge.assess(proposalId);
        return { ...assessment, standards: standardsForMetrics([item.concept, ...assessment.metrics], scope.asOf) };
      }, standardPermission.write),
    scoped("knowledge.impact", "按披露或提案定位相关指标、证据和底稿。", {
      sourceId: id.optional(), proposalId: id.optional(),
    }, ({ sourceId, proposalId }, task) => app.impact({ ...task, sourceId, proposalId })),
    scoped("review.request", "把同案待复核提案与会话关联。", { proposalId: id }, ({ proposalId }, scope, task) => {
      if (!task) throw new AppError(422, "SCOPE_REQUIRED", "请从工作台会话发起人工复核。");
      const item = proposal(scope, proposalId);
      if (item.status === "accepted" || item.status === "rejected") throw new AppError(409, "REVIEW_FINAL", "该提案已有正式决定。");
      app.storage.writeTask({ ...task, reviewId: item.id });
      return { reviewId: item.id, state: item.status };
    }, standardPermission.write),
  ];
  const permissions = [standardPermission.read, standardPermission.write];
  const tokenConfigured = Boolean(Bun.env.MCP_TOKEN);
  const authTokens: TransportPolicy["authTokens"] = tokenConfigured
    ? { nexent: { secret: "env:MCP_TOKEN", permissions } }
    : {};
  const hosts = ["127.0.0.1", "localhost", "::1", "host.docker.internal", "mingzheng",
    ...(Bun.env.MCP_ALLOWED_HOSTS?.split(",").map(host => host.trim()).filter(Boolean) ?? [])];
  return createHttpHandler(app, {
    operations,
    allowOperations: operations.map(item => item.id),
    enableMcp: true,
    name: "mingzheng-finance",
    policy: () => ({
      authTokens,
      allowedHosts: hosts,
      allowedOrigins: [],
      maxJsonBytes: 256 * 1024,
    }),
    secrets: createSecrets({ baseDir: root }),
    ...(tokenConfigured ? {} : { authenticate: async () => ({ id: "local-mcp", permissions }) }),
  });
}
