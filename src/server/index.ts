import { z } from "zod";
import { resolve, sep } from "node:path";
import { errorCode } from "@themelios/core";
import { AppError, sameSecret } from "./storage";
import { KnowledgeError } from "@nous/knowledge";
import { openApplication, root } from "./application";
import { createMcpHandler } from "./mcp";
import { maxDisclosurePdfBytes, PdfParseError } from "./pdf";
import { addReferenceStandards } from "./reference-evidence";
import { caseQuery, date, decisionInput, id, observationInput, pdfRegistration, proposalInput, reviewScope, validateProposalReferences } from "./schema";

const app = await openApplication();
const mcp = createMcpHandler(app);
const reviewer = Bun.env.REVIEWER_ID || "local-reviewer";
const reviewerSecret = Bun.env.REVIEWER_SECRET || "";
const cookieName = "mingzheng_session";
const host = Bun.env.HOST || "127.0.0.1";
if (!["127.0.0.1", "::1", "localhost"].includes(host) && (!reviewerSecret || !Bun.env.MCP_TOKEN)) {
  throw new Error("Set REVIEWER_SECRET and MCP_TOKEN before binding to a non-loopback host.");
}

function cookie(request: Request) {
  return request.headers.get("Cookie")?.split(";").map(value => value.trim())
    .find(value => value.startsWith(cookieName + "="))?.slice(cookieName.length + 1) ?? "";
}
function authenticated(request: Request) {
  return !reviewerSecret || app.storage.isSession(cookie(request));
}
function requireReviewer(request: Request) {
  if (!authenticated(request)) throw new AppError(401, "REVIEWER_REQUIRED", "请先登录工作台。");
}
const json = (value: unknown, options?: ResponseInit) => Response.json(value, options);

function scopedReview(params: URLSearchParams, reviewId: string) {
  const { taskId, ...scope } = reviewScope.parse(Object.fromEntries(params));
  const missing = () => new AppError(404, "REVIEW_NOT_FOUND", "当前范围内找不到该复核记录。");
  if (taskId) {
    const task = app.storage.task(taskId);
    if (!task || task.caseId !== scope.caseId || task.asOf !== scope.asOf || task.reviewId !== reviewId) throw missing();
    const item = app.knowledge.proposals({ caseId: scope.caseId }).find(proposal => proposal.id === reviewId);
    if (!item) throw missing();
    if (scope.at !== undefined && scope.at !== task.at) throw missing();
    validateProposalReferences(app, item, { ...scope, at: task.at });
    return { kind: "mapping" as const, item, stale: false };
  }
  const historical = app.knowledge.proposals(scope).find(proposal => proposal.id === reviewId);
  if (historical) {
    if (scope.at !== undefined) return { kind: "mapping" as const, item: historical, stale: true };
    const latest = app.knowledge.proposals({ caseId: scope.caseId }).find(proposal => proposal.id === reviewId);
    const stale = latest?.revision !== historical.revision;
    return { kind: "mapping" as const, item: latest && !stale ? latest : historical, stale };
  }
  const historicalCandidate = app.knowledge.candidates(scope).find(candidate => candidate.id === reviewId);
  if (historicalCandidate) {
    if (scope.at !== undefined) return { kind: "candidate" as const, item: historicalCandidate, stale: true };
    const item = app.knowledge.candidates({ caseId: scope.caseId }).find(candidate => candidate.id === reviewId);
    if (item) return { kind: "candidate" as const, item, stale: false };
  }
  throw missing();
}

function requireReviewKind(params: URLSearchParams, reviewId: string, kind: "mapping" | "candidate") {
  const review = scopedReview(params, reviewId);
  if (review.kind !== kind) throw new AppError(404, "REVIEW_NOT_FOUND", "当前范围内找不到该复核记录。");
  if (review.stale) throw new AppError(409, "REVIEW_STALE", "提案已提交新修订，请打开该修订所在的复核范围。");
  return review;
}

async function body(request: Request) {
  try {
    return await request.json();
  } catch {
    throw new AppError(400, "BAD_JSON", "请提供有效的 JSON 请求。");
  }
}

async function fileResponse(request: Request, path: string) {
  const file = Bun.file(path);
  if (!await file.exists()) throw new AppError(404, "FILE_NOT_FOUND", "找不到本地文件。");
  return blobResponse(request, file);
}

function blobResponse(request: Request, file: Blob) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("Range") ?? "");
  if (range) {
    const [, from, to] = range;
    const start = from ? Number(from) : Math.max(0, file.size - Number(to));
    const end = from && to ? Math.min(Number(to), file.size - 1) : file.size - 1;
    if (start > end || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
      return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + file.size } });
    }
    return new Response(request.method === "HEAD" ? null : file.slice(start, end + 1), { status: 206,
      headers: { "Content-Type": file.type, "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${file.size}`, "Content-Length": String(end - start + 1) } });
  }
  return new Response(request.method === "HEAD" ? null : file, { headers: { "Content-Type": file.type, "Accept-Ranges": "bytes", "Content-Length": String(file.size) } });
}

const mcpTools = [
  "evidence_search", "evidence_get", "fact_submit", "finance_review", "finance_recompute",
  "revision_preview", "ontology_propose", "ontology_assess", "knowledge_impact", "review_request",
] as const;

const server = Bun.serve({
  hostname: host,
  port: Number(Bun.env.PORT ?? 4173),
  idleTimeout: 255,
  maxRequestBodySize: maxDisclosurePdfBytes + 64 * 1024,
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    const query = () => caseQuery.parse({ caseId: url.searchParams.get("caseId"),
      asOf: url.searchParams.get("asOf") ?? app.today(), at: url.searchParams.get("at") ?? undefined });
    try {
      if (path === "/mcp") return await mcp.fetch(request, seconds => server.timeout(request, seconds));
      if (path.startsWith("/api/") && method !== "GET" && method !== "HEAD") {
        const origin = request.headers.get("Origin");
        if (origin && origin !== url.origin) throw new AppError(403, "ORIGIN_REJECTED", "请求来源与工作台不一致。");
      }
      if (method === "GET" && path === "/api/health") return json({ ok: true, nexent: app.nexentStatus(), mcp: { endpoint: "/mcp", tools: mcpTools } });
      if (method === "GET" && path === "/api/cases") return json({ cases: app.listCases(), asOf: app.today(), nexent: app.nexentStatus() });
      if (method === "GET" && path === "/api/workbench") return json(await app.workbench(query()));
      if (method === "GET" && path === "/api/graph") return json(addReferenceStandards(app.knowledge.graph(query())));
      if (method === "GET" && path === "/api/search") return json(await app.knowledge.search({
        ...query(), query: z.string().trim().min(1).max(250).parse(url.searchParams.get("q")), limit: 8,
      }));
      if (method === "GET" && path === "/api/compare") {
        const { caseId, before, after, at } = caseQuery.omit({ asOf: true }).extend({ before: date, after: date })
          .parse(Object.fromEntries(url.searchParams));
        if (before > after) throw new AppError(400, "DATE_ORDER", "起始知识日期须早于或等于结束日期。");
        return json(await app.difference(caseId, before, after, at));
      }
      if (method === "GET" && path === "/api/results") {
        const { caseId, asOf, at } = caseQuery.partial({ asOf: true }).parse(Object.fromEntries(url.searchParams));
        app.caseInfo(caseId);
        return json({ results: await app.storage.results(caseId, { asOf, at }) });
      }
      if (method === "POST" && path === "/api/results") {
        requireReviewer(request);
        const { expectedBasis, supersedesResultId, ...scope } = caseQuery.extend({
          expectedBasis: z.string().length(64).optional(), supersedesResultId: id.optional(),
        }).parse(await body(request));
        return json(await app.save(scope, expectedBasis, supersedesResultId), { status: 201 });
      }
      const parts = path.split("/").map(decodeURIComponent);
      if (method === "GET" && parts[1] === "api" && parts[2] === "results" && parts[4] === "replay" && parts.length === 5) {
        return json(await app.replayResult(id.parse(parts[3])));
      }
      if (method === "GET" && parts[2] === "results" && parts.length === 4) {
        const result = await app.storage.result(parts[3]);
        if (!result) throw new AppError(404, "RESULT_NOT_FOUND", "找不到该底稿。");
        return json(result);
      }
      if (method === "GET" && parts[2] === "evidence" && parts.length === 4) {
        return json(app.getEvidence(parts[3], url.searchParams.has("caseId") ? query() : undefined));
      }
      if (method === "GET" && parts[2] === "evidence" && parts[4] === "page.png") {
        const file = await app.pagePreview(parts[3]);
        return new Response(file, { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" } });
      }
      if ((method === "GET" || method === "HEAD") && parts[2] === "documents" && parts[4] === "pdf") {
        const { info, body } = await app.knowledge.readSource(parts[3]);
        const headers = { "Content-Type": info.mediaType, "Content-Length": String(info.sizeBytes), "Accept-Ranges": "bytes" };
        if (method === "HEAD") {
          await body.cancel();
          return new Response(null, { headers });
        }
        if (request.headers.has("Range")) return blobResponse(request, await new Response(body, { headers }).blob());
        return new Response(body, { headers });
      }
      if (method === "GET" && path === "/api/session") return json({ authenticated: authenticated(request), reviewerId: authenticated(request) ? reviewer : null });
      if (method === "POST" && path === "/api/session") {
        const { secret } = z.object({ secret: z.string().max(1024) }).parse(await body(request));
        if (reviewerSecret && !sameSecret(secret, reviewerSecret)) throw new AppError(401, "REVIEWER_REQUIRED", "审阅密钥不正确。");
        const session = app.storage.openSession();
        const secure = url.protocol === "https:" ? "; Secure" : "";
        return json({ authenticated: true, reviewerId: reviewer }, { headers: {
          "Set-Cookie": `${cookieName}=${session.secret}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`,
        } });
      }
      if (method === "DELETE" && path === "/api/session") {
        app.storage.closeSession(cookie(request));
        return json({ authenticated: false }, { headers: { "Set-Cookie": `${cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` } });
      }
      if (method === "GET" && parts[1] === "api" && parts[2] === "reviews" && parts.length === 4) {
        requireReviewer(request);
        return json(scopedReview(url.searchParams, id.parse(parts[3])));
      }
      if (method === "POST" && parts[1] === "api" && parts[2] === "reviews" && parts.length === 5 && parts[4] === "assessment") {
        requireReviewer(request);
        requireReviewKind(url.searchParams, id.parse(parts[3]), "mapping");
        return json(app.knowledge.assess(parts[3]));
      }
      if (method === "POST" && parts[1] === "api" && parts[2] === "reviews" && parts.length === 5 && parts[4] === "decision") {
        requireReviewer(request);
        const input = decisionInput.parse(await body(request));
        requireReviewKind(url.searchParams, id.parse(parts[3]), "mapping");
        if (input.decision === "accept") app.knowledge.assess(parts[3]);
        return json(app.knowledge.decide({ id: parts[3], reviewer, ...input }));
      }
      if (method === "POST" && path === "/api/fact-candidates") {
        requireReviewer(request);
        const input = z.object({ observation: observationInput, valueEvidenceId: id.optional() }).parse(await body(request));
        return json(app.knowledge.submitCandidate({ ...input, submittedBy: reviewer }), { status: 201 });
      }
      if (method === "POST" && parts[1] === "api" && parts[2] === "fact-candidates" && parts.length === 5 && parts[4] === "decision") {
        requireReviewer(request);
        const input = decisionInput.parse(await body(request));
        requireReviewKind(url.searchParams, id.parse(parts[3]), "candidate");
        return json(app.knowledge.decideCandidate({ id: parts[3], reviewer, ...input }));
      }
      if (method === "POST" && path === "/api/reviews") {
        requireReviewer(request);
        const { caseId, asOf = app.today(), at, ...input } = proposalInput.extend(caseQuery.partial({ asOf: true }).shape).parse(await body(request));
        app.caseInfo(caseId);
        validateProposalReferences(app, input, { caseId, asOf, at });
        const proposal = app.knowledge.propose({ ...input, caseId });
        return json({ ...proposal, reviewAsOf: app.today() }, { status: 201 });
      }
      if (method === "POST" && path === "/api/knowledge/pdf") {
        requireReviewer(request);
        if (!request.headers.get("Content-Type")?.startsWith("multipart/form-data")) {
          throw new AppError(400, "PDF_FORM_REQUIRED", "请选择 PDF 原件并填写披露信息。");
        }
        const form = await request.formData();
        const pdf = form.get("pdf");
        if (!(pdf instanceof File) || !pdf.size) throw new AppError(400, "PDF_REQUIRED", "请选择 PDF 原件。");
        if (pdf.size > maxDisclosurePdfBytes) throw new AppError(413, "PDF_TOO_LARGE", "PDF 超过原件大小限制。");
        const input = pdfRegistration.parse(Object.fromEntries(form));
        return json(await app.importPdf(await pdf.bytes(), input), { status: 201 });
      }
      if (method === "POST" && path === "/api/agent/run") {
        requireReviewer(request);
        const input = caseQuery.extend({ taskId: z.uuid().optional(), newTaskId: z.uuid().optional(), query: z.string().trim().min(1).max(4000) }).parse(await body(request));
        app.caseInfo(input.caseId);
        if (input.at !== undefined) app.knowledge.snapshot(input);
        server.timeout(request, 0);
        return json(await app.nexent.run(input));
      }
      if (parts[2] === "agent" && parts[3] === "tasks" && parts[4]) {
        requireReviewer(request);
        if (method === "POST" && parts[5] === "cancel") return json(await app.nexent.cancel(parts[4]));
        if (method === "GET" && parts.length === 5) {
          const task = app.storage.task(parts[4]);
          if (!task) throw new AppError(404, "TASK_NOT_FOUND", "找不到该会话。");
          return json(app.nexent.publicTask(task));
        }
      }
      if ((method === "GET" || method === "HEAD") && !path.startsWith("/api/")) {
        const publicDir = resolve(root, "public");
        const relative = path === "/" ? "index.html" : path.replace(/^\/+/, "");
        const target = resolve(publicDir, relative);
        if (
          (target === resolve(publicDir, "index.html") || target.startsWith(publicDir + sep)) &&
          /\.(html|css|js|svg|png|woff2|json|ico|map)$/.test(target)
        ) {
          return await fileResponse(request, target);
        }
      }
      throw new AppError(404, "NOT_FOUND", "找不到该页面或操作。");
    } catch (error) {
      if (error instanceof AppError || error instanceof PdfParseError) return json({ error: { code: error.code, message: error.message } }, { status: error.status });
      if (error instanceof z.ZodError) return json({ error: { code: "BAD_INPUT", message: error.issues.map(issue => issue.path.join(".") + " " + issue.message).join(" · ") } }, { status: 400 });
      if (error instanceof KnowledgeError) return json({ error: { code: "KNOWLEDGE_REJECTED", message: error.message } }, { status: error.status });
      if (errorCode(error) === "storage.cut_invalid") return json({ error: { code: "CUT_INVALID", message: "知识提交切点无效。" } }, { status: 400 });
      if (errorCode(error) === "storage.history_unavailable") return json({ error: { code: "CUT_UNAVAILABLE", message: "该知识提交切点已不可用。" } }, { status: 410 });
      console.error(error);
      return json({ error: { code: "INTERNAL_ERROR", message: "工作台暂时无法完成该操作。" } }, { status: 500 });
    }
  },
});
console.log("明证 · 金融证据工作台 " + server.url);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    server.stop(true);
    await mcp.close();
    await app.close();
    process.exit();
  });
}
