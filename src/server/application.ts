import { mkdir, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import type { CaseQuery, Corpus, Disclosure } from "../contracts";
import { Knowledge } from "../knowledge";
import { review, compare, assessMappings } from "../finance";
import { AppError, digest, Storage } from "./storage";
import { Nexent } from "./nexent";

export const root = resolve(import.meta.dir, "../..");
export const stateDir = resolve(root, Bun.env.STATE_DIR || ".state");
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());

export async function openApplication() {
  await mkdir(stateDir, { recursive: true });
  const corpus = JSON.parse(readFileSync(resolve(root, "data/corpus.json"), "utf-8")) as Corpus;
  const knowledge = new Knowledge(resolve(stateDir, "knowledge.sqlite"), {
    evaluateMapping: (proposal, observations, asOf) => assessMappings([proposal], observations, asOf)[0],
  });
  knowledge.importCorpus(corpus);
  const storage = new Storage(resolve(stateDir, "workspace.sqlite"));
  const nexent = new Nexent(storage);
  const cases = new Map(corpus.cases.map(item => [item.id, item]));
  const trustedPdf = new Map(corpus.documents.map(document => [document.id, document] as const));
  const caseInfo = (caseId: string) => {
    const item = cases.get(caseId);
    if (!item) throw new AppError(404, "CASE_NOT_FOUND", "找不到该案例。");
    return item;
  };
  const nexentStatus = () => ({ configured: nexent.configured, agentName: nexent.agentName, requiresReviewer: Boolean(Bun.env.REVIEWER_SECRET) });
  function compute(query: CaseQuery) {
    const item = caseInfo(query.caseId);
    const snapshot = knowledge.snapshot(query);
    const result = review({ ...query, period: item.period, scope: item.scope }, snapshot.observations, snapshot.mappings);
    const basis = digest(JSON.stringify({ snapshot: snapshot.id, result }));
    return { ...result, basis };
  }
  function save(query: CaseQuery, expectedBasis?: string, supersedesResultId?: string) {
    const result = compute(query);
    if (expectedBasis && result.basis !== expectedBasis) throw new AppError(409, "STALE_BASIS", "计算依据已更新，请重新预览。");
    if (supersedesResultId) {
      const previous = storage.result(supersedesResultId);
      if (!previous || previous.caseId !== query.caseId || previous.asOf > query.asOf) {
        throw new AppError(404, "RESULT_NOT_FOUND", "当前知识日期下找不到对应底稿。");
      }
    }
    return storage.saveResult(result, supersedesResultId);
  }
  function impact(input: CaseQuery & { sourceId?: string; proposalId?: string }) {
    const impact = knowledge.impact(input);
    const affectedIds = new Set(impact.observationIds);
    const affectedMetrics = new Set(impact.metrics);
    const resultIds = storage.results(input.caseId).filter(result =>
      result.observationIds?.some((id: never) => affectedIds.has(id)) ||
      result.items?.some((item: { metric: never }) => affectedMetrics.has(item.metric))).map(result => result.id);
    return { ...impact, resultIds };
  }
  function difference(caseId: string, beforeDate: string, afterDate: string) {
    const before = compute({ caseId, asOf: beforeDate });
    const after = compute({ caseId, asOf: afterDate });
    const introduced = knowledge.snapshot({ caseId, asOf: afterDate }).documents.filter(doc => doc.publishedAt > beforeDate);
    const impacts = introduced.map(doc => impact({ caseId, asOf: afterDate, sourceId: doc.id }));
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
      proposals: knowledge.proposals({ caseId: query.caseId }), candidates: knowledge.candidates({ caseId: query.caseId }), nexent: nexentStatus(),
    };
  }
  function localPdf(document: Disclosure) {
    const original = trustedPdf.get(document.id);
    if (!original?.localPath || original.sha256 !== document.sha256) return;
    const base = resolve(root, "data") + "/";
    const path = resolve(root, original.localPath);
    if (!path.startsWith(base) || !path.toLowerCase().endsWith(".pdf")) return;
    return path;
  }
  function getEvidence(id: string, scope?: CaseQuery) {
    const record = knowledge.getEvidence(id);
    if (!record || (scope && (record.evidence.caseId !== scope.caseId || record.document.publishedAt > scope.asOf))) {
      throw new AppError(404, "EVIDENCE_NOT_FOUND", "当前范围内找不到该证据。");
    }
    const { evidence, document } = record;
    const local = localPdf(document);
    const sourceUrl = (local ? "/api/documents/" + encodeURIComponent(document.id) + "/pdf" : document.url) + "#page=" + evidence.page;
    return { ...record, sourceUrl, ...(local && Bun.which("pdftoppm") ? { previewUrl: "/api/evidence/" + encodeURIComponent(id) + "/page.png" } : {}) };
  }
  async function pagePreview(id: string) {
    const { evidence, document } = getEvidence(id);
    const path = localPdf(document);
    const tool = Bun.which("pdftoppm");
    if (!path || !tool || !await Bun.file(path).exists()) throw new AppError(404, "PREVIEW_UNAVAILABLE", "请打开原始 PDF 查看该页。");
    const page = String(evidence.page);
    const cacheDir = resolve(stateDir, "pages");
    await mkdir(cacheDir, { recursive: true });
    const output = resolve(cacheDir, digest(JSON.stringify([document.id, document.sha256, page])));
    const file = Bun.file(output + ".png");
    if (!await file.exists()) {
      const temporary = output + "-" + crypto.randomUUID();
      const child = Bun.spawn([tool, "-png", "-scale-to", "1300", "-f", page, "-l", page, "-singlefile", path, temporary],
        { stdout: "ignore", stderr: "ignore" });
      if (await child.exited !== 0) throw new AppError(422, "PREVIEW_UNAVAILABLE", "无法渲染此页，请打开原始 PDF。");
      await rename(temporary + ".png", output + ".png");
    }
    return Bun.file(output + ".png");
  }
  return { knowledge, storage, nexent, caseInfo, listCases: () => [...cases.values()], today,
    nexentStatus, compute, save, impact, difference, workbench, localPdf,
    document: (id: string) => trustedPdf.get(id), getEvidence, pagePreview };
}

export type Application = Awaited<ReturnType<typeof openApplication>>;
