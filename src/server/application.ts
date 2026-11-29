import { mkdir, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { applicationSettings, createApplicationModule, type ApplicationSettings } from "@themelios/application";
import { errorCode, type Selection } from "@themelios/core";
import { Installation } from "@themelios/runtime";
import { knowledgeSchemaSql, KnowledgeError, openKnowledge } from "@nous/knowledge";
import type { CaseInfo, CaseQuery, Corpus, Disclosure, Observation } from "../contracts";
import { review, compare, assessMappings } from "../finance";
import { matchesMeasurement, metricLabels } from "../finance/indicators";
import { AppError, digest, financeSchemaSql, Storage } from "./storage";
import { Nexent } from "./nexent";
import { disclosurePdfParserId, parseDisclosurePdf } from "./pdf";

export const root = resolve(import.meta.dir, "../..");
export const stateDir = resolve(root, Bun.env.STATE_DIR || ".state");

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
const embeddingBinding = "ict-embedding";

type PdfRegistration = {
  caseId?: string;
  company: string;
  ticker: string;
  period: string;
  title: string;
  publishedAt: string;
  url: string;
};

async function sourcePageCount(path: string) {
  const tool = Bun.which("pdfinfo");
  if (!tool) throw new AppError(503, "PDF_TOOLS_REQUIRED", "请安装 Poppler 后启动证据工作台。");
  const process = Bun.spawn([tool, path], { stdout: "pipe", stderr: "ignore" });
  const output = await new Response(process.stdout).text();
  const pages = Number(output.split("\n").find(line => line.startsWith("Pages:"))?.split(":")[1]?.trim());
  if (await process.exited !== 0 || !Number.isSafeInteger(pages) || pages < 1) {
    throw new AppError(422, "PDF_PAGE_COUNT", "无法确认原件的物理页数。");
  }
  return pages;
}

const application = createApplicationModule({
  id: "ict.finance",
  formatId: "ict.finance",
  resourceRoot: root,
  settings: applicationSettings,
  tasks: [],
  schemaSql: [knowledgeSchemaSql, financeSchemaSql].join("\n"),
}, async ctx => {
  const knowledge = openKnowledge<ApplicationSettings, Observation>(ctx, {
    concepts: metricLabels,
    nexus: {
      url: Bun.env.NEXUS_URL || "http://127.0.0.1:7341",
      embeddingModel: embeddingBinding,
    },
    validateObservation(observation) {
      if (observation.status === "known" && !matchesMeasurement(observation)) {
        throw new KnowledgeError("可采用金额须明确提供与指标一致的计量口径。", 422);
      }
    },
    evaluateMapping: (proposal, observations, asOf) => assessMappings([proposal], observations, asOf)[0],
  });
  const storage = new Storage(ctx.database, ctx.api.results);
  const nexent = new Nexent(storage);

  const corpus = await Bun.file(resolve(root, "data/corpus.json")).json() as Corpus;
  // Adopt original bytes before exposing the already reviewed sample locators.
  for (const item of corpus.cases) knowledge.registerCase(item);
  const pending = [...corpus.documents];
  while (pending.length) {
    const index = pending.findIndex(doc => !pending.some(other => other.id === doc.supersedes || other.id === doc.supplements));
    if (index < 0) throw new Error("样本披露的版本关系成环。");
    const [document] = pending.splice(index, 1);
    if (!document.localPath) throw new Error("样本披露缺少原件路径：" + document.id);
    const path = resolve(root, document.localPath);
    const file = Bun.file(path);
    if (!await file.exists()) throw new Error("请先运行 bun scripts/data-fetch.ts 下载样本原件：" + document.id);
    const { localPath, ...metadata } = document;
    await knowledge.registerDocument({
      document: metadata,
      bytes: await file.bytes(),
      parse: {
        parserId: "reviewed-page-locators",
        evidence: corpus.evidence.filter(evidence => evidence.documentId === document.id),
        pageCount: await sourcePageCount(path),
      },
    });
  }
  knowledge.importCorpus({ cases: [], observations: corpus.observations, proposals: corpus.proposals });

  const caseInfo = (caseId: string) => knowledge.caseInfo(caseId);
  const nexentStatus = () => ({ configured: nexent.configured, agentName: nexent.agentName, requiresReviewer: Boolean(Bun.env.REVIEWER_SECRET) });

  function compute(query: CaseQuery) {
    const item = caseInfo(query.caseId);
    const snapshot = knowledge.snapshot(query);
    const result = review({ ...query, period: item.period, scope: item.scope }, snapshot.observations, snapshot.mappings);
    const basis = digest(JSON.stringify({ snapshot: snapshot.id, result }));
    return { ...result, basis };
  }

  async function save(query: CaseQuery, expectedBasis?: string, supersedesResultId?: string) {
    const result = compute(query);
    if (expectedBasis && result.basis !== expectedBasis) throw new AppError(409, "STALE_BASIS", "计算依据已更新，请重新预览。");
    if (supersedesResultId) {
      const previous = await storage.result(supersedesResultId);
      if (!previous || previous.caseId !== query.caseId || previous.asOf > query.asOf) {
        throw new AppError(404, "RESULT_NOT_FOUND", "当前知识日期下找不到对应底稿。");
      }
    }
    const selections = new Map<string, Selection>();
    for (const id of result.evidenceIds) {
      const record = knowledge.getEvidence(id);
      if (!record) throw new AppError(409, "EVIDENCE_NOT_FOUND", "底稿所用证据已变更，请重新计算。");
      const source = record.evidence.sourceRef;
      const selection = { ref: source };
      selections.set(source, selection);
      selections.set(record.evidence.parseRef + record.evidence.locator, record.evidence.selection);
    }
    return storage.saveResult(result, [...selections.values()], supersedesResultId);
  }

  async function impact(input: CaseQuery & { sourceId?: string; proposalId?: string }) {
    const impact = knowledge.impact(input);
    const affectedIds = new Set(impact.observationIds);
    const affectedMetrics = new Set(impact.metrics);
    const resultIds = (await storage.results(input.caseId)).filter(result =>
      result.observationIds.some(id => affectedIds.has(id)) ||
      result.items.some(item => affectedMetrics.has(item.metric))).map(result => result.id);
    return { ...impact, resultIds };
  }

  async function difference(caseId: string, beforeDate: string, afterDate: string) {
    const before = compute({ caseId, asOf: beforeDate });
    const after = compute({ caseId, asOf: afterDate });
    const introduced = knowledge.snapshot({ caseId, asOf: afterDate }).documents.filter(doc => doc.publishedAt > beforeDate);
    const impacts = await Promise.all(introduced.map(doc => impact({ caseId, asOf: afterDate, sourceId: doc.id })));
    return { ...compare(before, after), before, after, impact: { documents: introduced, sources: impacts,
      resultIds: [...new Set(impacts.flatMap(item => item.resultIds))] } };
  }

  function workbench(query: CaseQuery) {
    const item = caseInfo(query.caseId);
    const snapshot = knowledge.snapshot(query);
    const dates = [...new Set(snapshot.documents.map(doc => doc.publishedAt))].sort();
    const priorAsOf = dates.at(-2) ?? dates[0] ?? query.asOf;
    return {
      case: item, asOf: query.asOf, priorAsOf, documents: snapshot.documents, result: compute(query),
      proposals: knowledge.proposals(query), candidates: knowledge.candidates(query), nexent: nexentStatus(),
    };
  }

  function getEvidence(id: string, scope?: CaseQuery) {
    const record = knowledge.getEvidence(id);
    if (!record || (scope && (record.evidence.caseId !== scope.caseId || record.document.publishedAt > scope.asOf))) {
      throw new AppError(404, "EVIDENCE_NOT_FOUND", "当前范围内找不到该证据。");
    }
    const sourceUrl = "/api/documents/" + encodeURIComponent(record.document.id) + "/pdf#page=" + record.evidence.page;
    return { ...record, sourceUrl, ...(Bun.which("pdftoppm") ? { previewUrl: "/api/evidence/" + encodeURIComponent(id) + "/page.png" } : {}) };
  }

  async function pagePreview(id: string) {
    const { evidence, document } = getEvidence(id);
    const tool = Bun.which("pdftoppm");
    if (!tool) throw new AppError(404, "PREVIEW_UNAVAILABLE", "请打开原始 PDF 查看该页。");
    const page = String(evidence.page);
    const cacheDir = resolve(stateDir, "pages");
    await mkdir(cacheDir, { recursive: true });
    const output = resolve(cacheDir, digest(JSON.stringify([evidence.sourceRef, page])));
    if (!await Bun.file(output + ".png").exists()) {
      const temporary = output + "-" + crypto.randomUUID();
      const original = await knowledge.readSource(document.id);
      const child = Bun.spawn([tool, "-png", "-scale-to", "1300", "-f", page, "-l", page, "-singlefile", "-", temporary],
        { stdin: original.body, stdout: "ignore", stderr: "ignore" });
      if (await child.exited !== 0) throw new AppError(422, "PREVIEW_UNAVAILABLE", "无法渲染此页，请打开原始 PDF。");
      await rename(temporary + ".png", output + ".png");
    }
    return Bun.file(output + ".png");
  }

  async function importPdf(bytes: Uint8Array, input: PdfRegistration) {
    const existing = input.caseId ? caseInfo(input.caseId) : knowledge.listCases().find(
      item => item.ticker === input.ticker && item.period === input.period,
    );
    if (existing && (existing.ticker !== input.ticker || existing.period !== input.period || existing.company !== input.company)) {
      throw new AppError(422, "CASE_SCOPE", "原件的主体和会计期间须与选定案例一致。");
    }
    const item: CaseInfo = existing ?? {
      id: input.ticker + "-" + input.period, company: input.company, ticker: input.ticker,
      period: input.period, scope: "合并", description: input.title,
    };
    const sha256 = digest(bytes);
    const document: Disclosure = {
      id: item.id + "-" + sha256.slice(0, 20), caseId: item.id, title: input.title,
      kind: "annual-report", publishedAt: input.publishedAt, url: input.url, sha256, period: item.period,
    };
    const parsed = await parseDisclosurePdf(bytes, {
      caseId: item.id, documentId: document.id, period: item.period, scope: item.scope,
      publishedAt: document.publishedAt, company: item.company,
    });
    const adopted = await knowledge.registerDocument({
      caseInfo: item, document, bytes, parse: {
        parserId: disclosurePdfParserId,
        pageCount: parsed.pageCount,
        evidence: parsed.evidence,
        observations: parsed.observations,
      },
    });
    return { ...adopted, caseId: item.id, asOf: document.publishedAt, documentId: document.id,
      evidenceIds: parsed.evidence.map(evidence => evidence.id), observationIds: parsed.observations.map(row => row.id) };
  }

  return {
    ...ctx.api, knowledge, storage, nexent, caseInfo, listCases: () => knowledge.listCases(), today,
    nexentStatus, compute, save, impact, difference, workbench, getEvidence, pagePreview, importPdf,
  };
});

export async function openApplication() {
  const instance = Installation.at(resolve(stateDir, "themelios"), application).instance("finance");
  try {
    await instance.locate();
  } catch (error) {
    if (errorCode(error) !== "runtime.instance_not_found") throw error;
    await instance.init();
  }
  const session = await instance.open();
  try {
    await session.configuration.set("/models/connections/ict-embedding", {
      protocol: "openai-compatible",
      baseURL: Bun.env.THEMELIOS_EMBEDDING_BASE_URL || "http://127.0.0.1:11434/v1",
      ...(Bun.env.THEMELIOS_EMBEDDING_API_KEY ? { credential: "env:THEMELIOS_EMBEDDING_API_KEY" } : {}),
    });
    await session.configuration.set("/models/bindings/" + embeddingBinding, {
      connection: "ict-embedding",
      providerModel: Bun.env.THEMELIOS_EMBEDDING_MODEL || "qwen3-embedding:0.6b",
      capabilities: {
        operations: ["embed"], inputMimeTypes: ["text/plain"], needs: ["text"],
        structuredOutput: false, streaming: false,
      },
      embeddingSpace: {
        id: embeddingBinding,
        dimensions: Number(Bun.env.THEMELIOS_EMBEDDING_DIMENSIONS || 1024),
        metric: "cosine", normalization: "l2", purposes: ["query", "document"],
      },
    });
  } catch (error) {
    await session.close();
    throw error;
  }
  return Object.assign(session.api, { close: () => session.close() });
}

export type Application = Awaited<ReturnType<typeof openApplication>>;
