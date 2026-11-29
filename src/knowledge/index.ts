import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import type {
  CaseInfo, Corpus, Decision, Disclosure, Evidence, MappingProposal, Metric, Observation,
} from "../contracts";
import { schema } from "./schema";

export interface SnapshotQuery {
  caseId: string;
  asOf?: string;
  validAt?: string;
}

export interface SearchQuery {
  query: string;
  caseId?: string;
  sourceId?: string;
  asOf?: string;
  validAt?: string;
  limit?: number;
}

type ProposalContent = Omit<MappingProposal, "status" | "decision" | "reviewer" | "reviewedAt" | "reason"> & {
  sourceId?: string;
  effectiveFrom?: string;
  effectiveTo?: string;
  supersedes?: string;
};

export type ProposalInput = Omit<ProposalContent, "id"> & { id?: string };
export interface ReviewInput { id: string; decision: Decision; reviewer: string; reason: string }

export interface CandidateInput {
  id?: string;
  observation: Observation;
  valueEvidenceId?: string;
  submittedBy: string;
}

interface CandidateContent extends CandidateInput {
  id: string;
  submittedAt: string;
}

export interface Candidate extends CandidateContent {
  status: Proposal["status"];
  decision?: Decision;
  reviewer?: string;
  reviewedAt?: string;
  reason?: string;
}

interface AssessmentCheck {
  id: string;
  label: string;
  passed: boolean;
  refs: string[];
}

export interface Assessment {
  id: string;
  proposalId: string;
  caseId: string;
  revision: number;
  evaluatedAt: string;
  verdict: "eligible" | "blocked";
  checks: AssessmentCheck[];
  affectedObservationIds: string[];
  affectedEvidenceIds: string[];
  affectedDocumentIds: string[];
  metrics: Metric[];
  domain?: MappingDomainResult;
}

interface MappingDomainResult {
  admissible: boolean;
  options: { decision: Decision; score: number; reason: string }[];
}

export interface KnowledgeOptions {
  evaluateMapping?: (proposal: MappingProposal, observations: Observation[], asOf: string) => MappingDomainResult | undefined;
}

type HistoryEvent =
  | { type: "proposal"; at: string; revision: number; proposal: ProposalContent }
  | { type: "assessment"; at: string; revision: number; assessmentId: string; verdict: Assessment["verdict"] }
  | ({ type: "decision"; at: string; revision: number; assessmentId: string | null } & Omit<ReviewInput, "id">);

export interface Proposal extends MappingProposal {
  revision: number;
  createdAt: string;
  status: NonNullable<MappingProposal["status"]>;
  assessment: Assessment | null;
  history: HistoryEvent[];
  sourceId?: string;
  effectiveFrom?: string;
  effectiveTo?: string;
  supersedes?: string;
}

interface BodyRow { body: string }
interface EvidenceRow { evidence: string; document: string }
interface DecisionRow {
  revision: number;
  assessment_id: string | null;
  decision: Decision;
  reviewer: string;
  reason: string;
  reviewed_at: string;
}

const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
const shanghaiDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" });
const metricLabels: Record<Metric, string> = {
  P: "合并利润总额",
  S_nr: "计入非经常性损益的政府补助",
  S_pl: "计入损益的政府补助",
  C: "当期内部研发资本化增加",
  A: "当期内部研发形成资产的损益摊销",
  R: "合并营业收入",
  E: "费用化研发投入",
};

function metricForConcept(concept: string): Metric | undefined {
  return (Object.keys(metricLabels) as Metric[]).find((key) => key === concept || metricLabels[key] === concept);
}

function terms(text: string): string[] {
  return [...segmenter.segment(text.normalize("NFKC"))]
    .filter((part) => part.isWordLike)
    .map((part) => part.segment.toLowerCase());
}

function encode(value: unknown): string {
  return JSON.stringify(value, (_, item) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]));
  });
}

function hash(value: unknown): string {
  return createHash("sha256").update(encode(value)).digest("hex");
}

function unique<T extends string>(items: T[]): T[] {
  return [...new Set(items)].sort();
}

function body<T>(row: BodyRow): T {
  return JSON.parse(row.body) as T;
}

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function fromDate(value: string | undefined, endOfDay = false): string {
  if (value === undefined) return new Date().toISOString();
  if (!hasText(value)) throw new KnowledgeError("请提供有效的日期或时间");
  const dateOnly = value.length === 10;
  const date = new Date(dateOnly ? `${value}T00:00:00.000Z` : value);
  if (!Number.isFinite(date.getTime()) || (dateOnly && date.toISOString().slice(0, 10) !== value)) {
    throw new KnowledgeError("请提供有效的日期或时间");
  }
  return dateOnly
    ? new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}+08:00`).toISOString()
    : date.toISOString();
}

function dates(input: { asOf?: string; validAt?: string }) {
  const cutoff = fromDate(input.asOf, true);
  return {
    asOf: input.asOf ?? cutoff,
    validAt: input.validAt ?? input.asOf ?? cutoff,
    cutoff,
    effective: input.validAt === undefined ? cutoff : fromDate(input.validAt, true),
  };
}

function statusOf(decision?: Decision): Proposal["status"] {
  switch (decision) {
    case "accept": return "accepted";
    case "reject": return "rejected";
    case "request-evidence": return "needs-evidence";
    default: return "pending";
  }
}

function currentObservations(observations: Observation[]): Observation[] {
  const retired = new Set(observations.map((observation) => observation.supersedes).filter(Boolean));
  return observations.filter((observation) => !retired.has(observation.id));
}

function appliesAt(proposal: Proposal, effective: string): boolean {
  return (!proposal.effectiveFrom || fromDate(proposal.effectiveFrom) <= effective)
    && (!proposal.effectiveTo || effective < fromDate(proposal.effectiveTo));
}

function overlapping(a: Proposal, b: Proposal): boolean {
  return (!a.effectiveTo || !b.effectiveFrom || fromDate(b.effectiveFrom) < fromDate(a.effectiveTo))
    && (!b.effectiveTo || !a.effectiveFrom || fromDate(a.effectiveFrom) < fromDate(b.effectiveTo));
}

export class KnowledgeError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "KnowledgeError";
  }
}

export class Knowledge {
  private readonly db: Database;

  constructor(databasePath: string, private readonly options: KnowledgeOptions = {}) {
    this.db = new Database(databasePath, { strict: true });
    this.db.run("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
    this.db.exec(schema);
  }

  close() {
    this.db.close();
  }

  importCorpus(corpus: Corpus) {
    return this.db.transaction(() => {
      for (const entry of corpus.cases) {
        this.db.query("INSERT INTO k_case VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body")
          .run(entry.id, encode(entry));
      }

      let documents = 0;
      let evidence = 0;
      let observations = 0;
      let proposals = 0;

      for (const entry of corpus.documents) {
        const old = this.document(entry.id);
        if (this.identical(old, entry)) continue;
        this.db.query("INSERT INTO k_document VALUES (?, ?, ?, ?, ?, ?)")
          .run(entry.id, entry.caseId, fromDate(entry.publishedAt), entry.supersedes ?? null,
            entry.supplements ?? null, encode(entry));
        documents++;
      }

      this.validateLineage(corpus.documents, (id) => this.document(id),
        (entry) => [entry.supersedes, entry.supplements],
        (entry, previous) => entry.caseId === previous.caseId
          && fromDate(entry.publishedAt) >= fromDate(previous.publishedAt));

      for (const entry of corpus.evidence) {
        const old = this.getEvidence(entry.id)?.evidence ?? null;
        if (this.identical(old, entry)) continue;
        const document = this.document(entry.documentId);
        if (!document || document.caseId !== entry.caseId || !Number.isInteger(entry.page) || entry.page < 1
          || !hasText(entry.section) || !hasText(entry.quote)) {
          throw new KnowledgeError(`证据 ${entry.id} 的文档、页码或引文无效`);
        }
        if (entry.region && (entry.region.length !== 4
          || entry.region.some((coordinate) => !Number.isFinite(coordinate) || coordinate < 0 || coordinate > 1)
          || entry.region[0] >= entry.region[2] || entry.region[1] >= entry.region[3])) {
          throw new KnowledgeError(`证据 ${entry.id} 的页内坐标无效`);
        }
        const label = `${document.title} ${entry.section} ${this.caseInfo(entry.caseId).company}`;
        this.db.query("INSERT INTO k_evidence VALUES (?, ?, ?, ?)").run(entry.id, entry.documentId, entry.page, encode(entry));
        this.db.query("INSERT INTO k_evidence_fts VALUES (?, ?, ?)")
          .run(entry.id, terms(label).join(" "), terms(entry.quote).join(" "));
        evidence++;
      }

      for (const entry of corpus.observations) {
        const old = this.observation(entry.id);
        if (this.identical(old, entry)) continue;
        this.saveObservation(entry);
        observations++;
      }

      this.validateLineage(corpus.observations, (id) => this.observation(id), (entry) => [entry.supersedes],
        this.validObservationVersion);

      for (const entry of corpus.proposals ?? []) {
        const content = this.proposalContent(entry);
        const original = this.db.query<BodyRow, [string]>(
          "SELECT body FROM k_proposal_revision WHERE proposal_id = ? AND revision = 1",
        ).get(content.id);
        if (this.identical(original ? body<ProposalContent>(original) : null, content)) continue;
        this.saveProposal(content, 1);
        proposals++;
      }
      return { documents, evidence, observations, proposals };
    }).immediate();
  }

  getEvidence(id: string): { evidence: Evidence; document: Disclosure } | null {
    const row = this.db.query<EvidenceRow, [string]>(`
      SELECT e.body AS evidence, d.body AS document
      FROM k_evidence e JOIN k_document d ON d.id = e.document_id
      WHERE e.id = ?
    `).get(id);
    return row ? { evidence: JSON.parse(row.evidence), document: JSON.parse(row.document) } : null;
  }

  search(input: SearchQuery) {
    if (typeof input.query !== "string") throw new KnowledgeError("请提供检索词");
    if (input.caseId) this.caseInfo(input.caseId);
    const { cutoff, effective, asOf, validAt } = dates(input);
    const limit = input.limit ?? 12;
    if (!Number.isInteger(limit) || limit < 1 || limit > 40) throw new KnowledgeError("检索数量必须在 1 至 40 之间");
    const tokens = unique(terms(input.query)).slice(0, 40);
    const expression = tokens.map((token) => `"${token.replaceAll('"', '""')}"`).join(" OR ");
    const ranked = expression.length > 0;
    const rows = this.db.query<EvidenceRow & { score: number }, (string | number | null)[]>(`
      SELECT e.body AS evidence, d.body AS document,
        ${ranked ? "bm25(k_evidence_fts, 0, 3, 1)" : "0"} AS score
      FROM k_evidence e JOIN k_document d ON d.id = e.document_id
      ${ranked ? "JOIN k_evidence_fts ON k_evidence_fts.evidence_id = e.id" : ""}
      WHERE d.published_at <= ? AND d.case_id = coalesce(?, d.case_id) AND d.id = coalesce(?, d.id)
      ${ranked ? "AND k_evidence_fts MATCH ?" : ""}
      ORDER BY score, d.published_at DESC, e.page, e.id
      LIMIT ?
    `).all(cutoff, input.caseId ?? null, input.sourceId ?? null, ...(ranked ? [expression] : []), limit);

    const snapshot = input.caseId ? this.snapshot({ ...input, caseId: input.caseId }) : null;
    const caseObservations = new Map<string, Observation[]>();
    if (snapshot) caseObservations.set(snapshot.caseId, snapshot.observations);
    const hits = rows.map((row, index) => {
      const evidence = JSON.parse(row.evidence) as Evidence;
      const document = JSON.parse(row.document) as Disclosure;
      let observations = caseObservations.get(evidence.caseId);
      if (!observations) {
        observations = currentObservations(this.caseData(evidence.caseId, cutoff, effective).observations);
        caseObservations.set(evidence.caseId, observations);
      }
      const factIds = observations.filter((entry) => entry.evidenceIds.includes(evidence.id)).map((entry) => entry.id);
      const rank = index + 1;
      return { evidence, document, score: -row.score, rank, ranks: { lexical: rank }, factIds, sourceRoots: [document.id] };
    });
    return {
      mode: "lexical" as const, hits, asOf, validAt,
      snapshotId: snapshot?.id ?? null,
      warnings: [],
    };
  }

  snapshot(input: SnapshotQuery) {
    const entry = this.caseInfo(input.caseId);
    const { cutoff, effective, asOf, validAt } = dates(input);
    const data = this.caseData(input.caseId, cutoff, effective);
    const observations = currentObservations(data.observations);
    const adopted = this.proposalsAt(input.caseId, cutoff)
      .filter((proposal) => proposal.status === "accepted" && appliesAt(proposal, effective));
    const replaced = new Set(adopted.map((proposal) => proposal.supersedes).filter(Boolean));
    const mappings = adopted.filter((proposal) => !replaced.has(proposal.id)).map((proposal) => ({
      ...proposal,
      affectedObservationIds: proposal.affectedObservationIds ?? proposal.assessment?.affectedObservationIds,
    }));
    const id = `snapshot-${hash({
      caseId: input.caseId,
      documents: data.documents.map((document) => document.id),
      evidence: data.evidence.map((evidence) => evidence.id),
      observations: observations.map((observation) => observation.id),
      mappings: mappings.map((mapping) => [mapping.id, mapping.revision]),
    })}`;
    return { id, caseId: input.caseId, case: entry, asOf, validAt, ...data, observations, mappings };
  }

  graph(input: SnapshotQuery) {
    const snapshot = this.snapshot(input);
    const nodes = new Map<string, { id: string; label: string; type: string; metric?: Metric; page?: number }>();
    const edges: { id: string; source: string; target: string; label: string; evidenceIds: string[] }[] = [];
    const addNode = (id: string, label: string, type: string, detail?: { metric?: Metric; page?: number }) => {
      nodes.set(id, { id, label, type, ...detail });
    };
    const addEdge = (source: string, target: string, label: string, evidenceIds: string[] = []) => {
      edges.push({ id: `${source}:${label}:${target}`, source, target, label, evidenceIds });
    };
    const concept = (metric: string) => {
      const key = metricForConcept(metric);
      const id = `concept:${key ?? metric}`;
      addNode(id, key ? metricLabels[key] : metric, "concept");
      return id;
    };

    addNode(snapshot.case.id, snapshot.case.company, "company");
    const visibleDocuments = new Set(snapshot.documents.map((document) => document.id));
    for (const document of snapshot.documents) {
      addNode(document.id, document.title, "document");
      addEdge(snapshot.case.id, document.id, "披露");
      if (document.supersedes && visibleDocuments.has(document.supersedes)) {
        addEdge(document.id, document.supersedes, "更正");
      }
      if (document.supplements && visibleDocuments.has(document.supplements)) {
        addEdge(document.id, document.supplements, "补充");
      }
    }
    for (const evidence of snapshot.evidence) {
      addNode(evidence.id, evidence.section, "evidence", { page: evidence.page });
      addEdge(evidence.documentId, evidence.id, "原文证据", [evidence.id]);
    }
    for (const observation of snapshot.observations) {
      const metric = observation.metric;
      const label = metricLabels[metric];
      addNode(observation.id, observation.value === undefined ? label : `${label} ${observation.value} ${observation.unit ?? ""}`,
        "observation", { metric });
      addEdge(observation.id, concept(metric), "度量", observation.evidenceIds);
      for (const evidenceId of observation.evidenceIds) {
        addEdge(evidenceId, observation.id, "支持", [evidenceId]);
      }
    }
    for (const mapping of snapshot.mappings) {
      const id = `term:${mapping.id}`;
      addNode(id, mapping.term, "term");
      addEdge(id, concept(mapping.concept), "采用映射", mapping.evidenceIds);
      for (const evidenceId of mapping.evidenceIds) {
        addEdge(evidenceId, id, "映射依据", [evidenceId]);
      }
      for (const observationId of mapping.assessment?.affectedObservationIds ?? []) {
        if (nodes.has(observationId)) addEdge(id, observationId, "适用记录", mapping.evidenceIds);
      }
    }
    return { caseId: input.caseId, asOf: snapshot.asOf, validAt: snapshot.validAt,
      snapshotId: snapshot.id, nodes: [...nodes.values()], edges };
  }

  proposals(input: SnapshotQuery): Proposal[] {
    this.caseInfo(input.caseId);
    return this.proposalsAt(input.caseId, dates(input).cutoff);
  }

  candidates(input: SnapshotQuery): Candidate[] {
    this.caseInfo(input.caseId);
    const { cutoff } = dates(input);
    const rows = this.db.query<{ id: string }, [string, string]>(`
      SELECT id FROM k_candidate WHERE case_id = ? AND submitted_at <= ? ORDER BY submitted_at DESC, id
    `).all(input.caseId, cutoff);
    return rows.map(({ id }) => this.requireCandidate(id, cutoff));
  }

  submitCandidate(input: CandidateInput): Candidate {
    if (!input.observation || !hasText(input.submittedBy) || (input.id !== undefined && !hasText(input.id))) {
      throw new KnowledgeError("请提供候选观测与提交人");
    }
    return this.db.transaction(() => {
      const now = fromDate(undefined);
      const id = input.id ?? randomUUID();
      const previous = this.candidateAt(id, now);
      const entry = input.observation;
      const content = { id, observation: entry, valueEvidenceId: input.valueEvidenceId,
        submittedBy: input.submittedBy.trim() };
      if (previous) {
        const prior = { id: previous.id, observation: previous.observation, valueEvidenceId: previous.valueEvidenceId,
          submittedBy: previous.submittedBy };
        if (encode(prior) === encode(content)) return previous;
        throw new KnowledgeError("该候选观测编号已被使用", 409);
      }
      this.validateObservation(entry);
      const previousFact = entry.supersedes ? this.observation(entry.supersedes) : null;
      if (entry.supersedes && (!previousFact || !this.validObservationVersion(entry, previousFact))) {
        throw new KnowledgeError("候选引用的前一版观测无效");
      }
      if ((entry.status === "known" && (!input.valueEvidenceId || !hasText(entry.sourceText)))
        || (input.valueEvidenceId && !entry.evidenceIds.includes(input.valueEvidenceId))) {
        throw new KnowledgeError("请为候选金额指定引文证据并保留金额原文");
      }
      if (this.observation(entry.id)) throw new KnowledgeError("该观测编号已被采用，请登记新版本", 409);
      this.db.query("INSERT INTO k_candidate VALUES (?, ?, ?, ?, ?, ?)")
        .run(id, entry.id, entry.caseId, input.valueEvidenceId ?? null, now, encode({ ...content, submittedAt: now }));
      return this.requireCandidate(id, now);
    }).immediate();
  }

  decideCandidate(input: ReviewInput): Candidate {
    const { reviewer, reason } = this.reviewIdentity(input);
    return this.db.transaction(() => {
      const now = fromDate(undefined);
      const candidate = this.requireCandidate(input.id, now);
      if (candidate.status !== "pending") {
        if (candidate.decision === input.decision && candidate.reviewer === reviewer && candidate.reason === reason) {
          return candidate;
        }
        throw new KnowledgeError("该候选观测已审阅", 409);
      }
      if (input.decision === "accept") {
        const entry = candidate.observation;
        if (this.observation(entry.id)) throw new KnowledgeError("该观测已登记，请提交修订", 409);
        if (entry.supersedes && this.db.query("SELECT id FROM k_observation WHERE supersedes = ? LIMIT 1").get(entry.supersedes)) {
          throw new KnowledgeError("原观测已有更新版本，请重新提交依据", 409);
        }
        if (fromDate(entry.effectiveAt) > now || entry.evidenceIds.some((id) => {
          const cited = this.getEvidence(id);
          return !cited || fromDate(cited.document.publishedAt) > now;
        })) throw new KnowledgeError("请在引用披露发布后采用该观测", 409);
        this.saveObservation(entry);
      }
      this.db.query("INSERT INTO k_candidate_decision VALUES (?, ?, ?, ?, ?)")
        .run(input.id, now, input.decision, reviewer, reason);
      return this.requireCandidate(input.id, now);
    }).immediate();
  }

  propose(input: ProposalInput): Proposal {
    return this.db.transaction(() => {
      const content = this.proposalContent({ ...input, createdAt: undefined });
      const now = fromDate(undefined);
      const current = this.proposalAt(content.id, now);
      if (current) {
        if (current.caseId !== content.caseId) throw new KnowledgeError("该提案编号已被使用", 409);
        const previous = current.history.findLast((entry) => entry.type === "proposal")?.proposal;
        if (previous && encode({ ...previous, createdAt: undefined }) === encode(content)) return current;
        if (current.status !== "needs-evidence") {
          throw new KnowledgeError("只有待补证的提案可提交修订，其他变更请提交新提案", 409);
        }
      }
      this.saveProposal(content, (current?.revision ?? 0) + 1, now);
      return this.requireProposal(content.id, now);
    }).immediate();
  }

  assess(id: string): Assessment {
    return this.db.transaction(() => {
      const now = fromDate(undefined);
      const proposal = this.requireProposal(id, now);
      if (proposal.status !== "pending") {
        if (proposal.assessment) return proposal.assessment;
        throw new KnowledgeError("只有待审提案可提交评估", 409);
      }
      const preview = this.preview(proposal, now);
      const previous = this.findAssessment(id, proposal.revision, preview.fingerprint);
      if (previous) return previous;
      const assessment: Assessment = {
        ...preview.result,
        id: randomUUID(),
        proposalId: id,
        caseId: proposal.caseId,
        revision: proposal.revision,
        evaluatedAt: now,
        verdict: preview.result.checks.every((check) => check.passed) ? "eligible" : "blocked",
      };
      this.db.query("INSERT INTO k_assessment VALUES (?, ?, ?, ?, ?, ?)")
        .run(assessment.id, id, proposal.revision, now, preview.fingerprint, encode(assessment));
      return assessment;
    }).immediate();
  }

  decide(input: ReviewInput): Proposal {
    const { reviewer, reason } = this.reviewIdentity(input);
    return this.db.transaction(() => {
      const now = fromDate(undefined);
      const proposal = this.requireProposal(input.id, now);
      if (proposal.status !== "pending") {
        if (proposal.decision === input.decision && proposal.reviewer === reviewer && proposal.reason === reason) {
          return proposal;
        }
        throw new KnowledgeError("当前提案修订已审阅", 409);
      }

      const preview = this.preview(proposal, now);
      const assessment = this.findAssessment(input.id, proposal.revision, preview.fingerprint);
      if (input.decision === "accept" && assessment?.verdict !== "eligible") {
        throw new KnowledgeError("请先完成当前提案评估并处理未通过项", 409);
      }
      this.db.query("INSERT INTO k_decision VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(input.id, proposal.revision, assessment?.id ?? null, now, input.decision, reviewer, reason);
      return this.requireProposal(input.id, now);
    }).immediate();
  }

  impact(input: SnapshotQuery & { sourceId?: string; proposalId?: string }) {
    this.caseInfo(input.caseId);
    const { asOf, validAt, cutoff, effective } = dates(input);
    const data = this.caseData(input.caseId, cutoff, effective);
    const evidenceIds = new Set<string>();
    const sourceEvidenceIds = new Set<string>();
    const observationIds = new Set<string>();
    const proposalIds = new Set<string>();
    const sourceIds = new Set<string>();
    const caseProposals = this.proposalsAt(input.caseId, cutoff);

    if (input.sourceId) {
      const source = this.document(input.sourceId);
      if (!source || source.caseId !== input.caseId) throw new KnowledgeError("未找到该案例的披露来源", 404);
      const related = [source.id];
      while (related.length > 0) {
        const id = related.pop()!;
        if (sourceIds.has(id)) continue;
        sourceIds.add(id);
        const document = this.document(id);
        if (document?.supersedes) related.push(document.supersedes);
        if (document?.supplements) related.push(document.supplements);
      }
      for (const entry of data.evidence) {
        if (sourceIds.has(entry.documentId)) {
          sourceEvidenceIds.add(entry.id);
          evidenceIds.add(entry.id);
        }
      }
    }

    if (input.proposalId) {
      const proposal = caseProposals.find((entry) => entry.id === input.proposalId);
      if (!proposal) throw new KnowledgeError("未找到该时点的提案", 404);
      const affected = this.affected(proposal, data);
      proposalIds.add(proposal.id);
      for (const id of affected.affectedObservationIds) observationIds.add(id);
      for (const id of affected.affectedEvidenceIds) evidenceIds.add(id);
    }

    const all = !input.sourceId && !input.proposalId;
    const selected = data.observations.filter((item) =>
      all || observationIds.has(item.id) || item.evidenceIds.some((id) => sourceEvidenceIds.has(id)));
    for (const item of selected) observationIds.add(item.id);
    for (const entry of data.evidence) {
      if (!all && !evidenceIds.has(entry.id)) continue;
      evidenceIds.add(entry.id);
      sourceIds.add(entry.documentId);
    }
    for (const proposal of caseProposals) {
      if (all || proposal.evidenceIds.some((id) => evidenceIds.has(id))
        || proposal.counterEvidenceIds?.some((id) => evidenceIds.has(id))
        || proposal.affectedObservationIds?.some((id) => observationIds.has(id))) {
        proposalIds.add(proposal.id);
      }
    }
    return {
      caseId: input.caseId, asOf, validAt, sourceIds: unique([...sourceIds]),
      evidenceIds: unique([...evidenceIds]), observationIds: unique([...observationIds]),
      proposalIds: unique([...proposalIds]), metrics: unique(selected.map((item) => item.metric)),
    };
  }

  private identical<T extends { id: string }>(current: T | null, entry: T) {
    if (current === null) return false;
    if (encode(current) !== encode(entry)) throw new KnowledgeError(`编号 ${entry.id} 已用于其他内容，请登记新版本`, 409);
    return true;
  }

  private caseInfo(id: string): CaseInfo {
    const row = this.db.query<BodyRow, [string]>("SELECT body FROM k_case WHERE id = ?").get(id);
    if (!row) throw new KnowledgeError("未找到该案例", 404);
    return body<CaseInfo>(row);
  }

  private document(id: string): Disclosure | null {
    const row = this.db.query<BodyRow, [string]>("SELECT body FROM k_document WHERE id = ?").get(id);
    return row ? body<Disclosure>(row) : null;
  }

  private observation(id: string): Observation | null {
    const row = this.db.query<BodyRow, [string]>("SELECT body FROM k_observation WHERE id = ?").get(id);
    return row ? body<Observation>(row) : null;
  }

  private validObservationVersion(entry: Observation, previous: Observation) {
    return entry.caseId === previous.caseId && entry.metric === previous.metric
      && entry.period === previous.period && entry.scope === previous.scope
      && fromDate(entry.effectiveAt) >= fromDate(previous.effectiveAt);
  }

  private validateObservation(entry: Observation) {
    this.caseInfo(entry.caseId);
    fromDate(entry.effectiveAt);
    if (entry.status === "known" && (entry.evidenceIds.length === 0 || !hasText(entry.value) || !entry.unit)) {
      throw new KnowledgeError(`已知观测 ${entry.id} 缺少金额、单位或原文证据`);
    }
    for (const evidenceId of entry.evidenceIds) {
      if (this.getEvidence(evidenceId)?.evidence.caseId !== entry.caseId) {
        throw new KnowledgeError(`观测 ${entry.id} 引用了该案例以外的证据`);
      }
    }
  }

  private saveObservation(entry: Observation) {
    this.validateObservation(entry);
    this.db.query("INSERT INTO k_observation VALUES (?, ?, ?, ?, ?)")
      .run(entry.id, entry.caseId, fromDate(entry.effectiveAt), entry.supersedes ?? null, encode(entry));
    for (const evidenceId of unique(entry.evidenceIds)) {
      this.db.query("INSERT INTO k_observation_evidence VALUES (?, ?)").run(entry.id, evidenceId);
    }
  }

  private reviewIdentity(input: ReviewInput) {
    if (!hasText(input.id) || !hasText(input.reviewer) || !hasText(input.reason)
      || !["accept", "reject", "request-evidence"].includes(input.decision)) {
      throw new KnowledgeError("请选择审阅决定并填写审阅人与理由");
    }
    return { reviewer: input.reviewer.trim(), reason: input.reason.trim() };
  }

  private requireCandidate(id: string, cutoff: string): Candidate {
    const candidate = this.candidateAt(id, cutoff);
    if (!candidate) throw new KnowledgeError("未找到该时点的候选观测", 404);
    return candidate;
  }

  private candidateAt(id: string, cutoff: string): Candidate | null {
    const row = this.db.query<BodyRow & Omit<DecisionRow, "revision" | "assessment_id">,
      [string, string, string]>(`
      SELECT c.body, d.reviewed_at, d.decision, d.reviewer, d.reason
      FROM k_candidate c LEFT JOIN k_candidate_decision d ON d.candidate_id = c.id AND d.reviewed_at <= ?
      WHERE c.id = ? AND c.submitted_at <= ?
    `).get(cutoff, id, cutoff);
    return row ? { ...body<CandidateContent>(row), status: statusOf(row.decision), decision: row.decision ?? undefined,
      reviewer: row.reviewer ?? undefined, reviewedAt: row.reviewed_at ?? undefined, reason: row.reason ?? undefined } : null;
  }

  private validateLineage<T extends { id: string }>(
    entries: T[], read: (id: string) => T | null,
    parents: (entry: T) => (string | undefined)[], validLink: (entry: T, parent: T) => boolean,
  ) {
    const checked = new Set<string>();
    const active = new Set<string>();
    const visit = (entry: T) => {
      if (checked.has(entry.id)) return;
      if (active.has(entry.id)) throw new KnowledgeError(`编号 ${entry.id} 的版本引用形成循环`);
      active.add(entry.id);
      for (const id of parents(entry)) {
        if (!id) continue;
        const prior = read(id);
        if (!prior || !validLink(entry, prior)) throw new KnowledgeError(`编号 ${entry.id} 引用的版本 ${id} 无效`);
        visit(prior);
      }
      active.delete(entry.id);
      checked.add(entry.id);
    };
    for (const entry of entries) visit(entry);
  }

  private caseData(caseId: string, cutoff: string, effective: string) {
    const documents = this.db.query<BodyRow, [string, string]>(`
      SELECT body FROM k_document WHERE case_id = ? AND published_at <= ? ORDER BY published_at, id
    `).all(caseId, cutoff).map(body<Disclosure>);
    const evidence = this.db.query<BodyRow, [string, string]>(`
      SELECT e.body FROM k_evidence e JOIN k_document d ON d.id = e.document_id
      WHERE d.case_id = ? AND d.published_at <= ? ORDER BY d.published_at, d.id, e.page, e.id
    `).all(caseId, cutoff).map(body<Evidence>);
    const observations = this.db.query<BodyRow, [string, string, string, string, string]>(`
      SELECT o.body FROM k_observation o WHERE o.case_id = ? AND o.effective_at <= ?
        AND (o.effective_at <= ? OR EXISTS (
          SELECT 1 FROM k_observation_evidence oe WHERE oe.observation_id = o.id
        ))
        AND NOT EXISTS (
          SELECT 1 FROM k_observation_evidence oe JOIN k_evidence e ON e.id = oe.evidence_id
          JOIN k_document d ON d.id = e.document_id WHERE oe.observation_id = o.id AND d.published_at > ?
        )
        AND NOT EXISTS (
          SELECT 1 FROM k_candidate c JOIN k_candidate_decision d ON d.candidate_id = c.id
          WHERE c.observation_id = o.id AND d.decision = 'accept' AND d.reviewed_at > ?
        )
      ORDER BY o.effective_at, o.id
    `).all(caseId, effective, cutoff, cutoff, cutoff).map(body<Observation>);
    return { documents, evidence, observations };
  }

  private proposalContent(input: ProposalInput): ProposalContent {
    if (!hasText(input.caseId) || !hasText(input.term) || !hasText(input.concept) || !hasText(input.rationale)
      || (input.id !== undefined && !hasText(input.id))) {
      throw new KnowledgeError("请填写提案对应的案例、原文术语、目标概念和理由");
    }
    this.caseInfo(input.caseId);
    const copyIds = (ids: string[]) => {
      if (!Array.isArray(ids) || !ids.every(hasText)) throw new KnowledgeError("提案的引用编号无效");
      return unique(ids);
    };
    const evidenceIds = copyIds(input.evidenceIds);
    const counterEvidenceIds = input.counterEvidenceIds === undefined ? undefined : copyIds(input.counterEvidenceIds);
    const affectedObservationIds = input.affectedObservationIds === undefined ? undefined : copyIds(input.affectedObservationIds);
    for (const evidenceId of [...evidenceIds, ...(counterEvidenceIds ?? [])]) {
      if (this.getEvidence(evidenceId)?.evidence.caseId !== input.caseId) {
        throw new KnowledgeError(`证据 ${evidenceId} 不属于该案例`);
      }
    }
    for (const observationId of affectedObservationIds ?? []) {
      if (this.observation(observationId)?.caseId !== input.caseId) {
        throw new KnowledgeError(`观测 ${observationId} 不属于该案例`);
      }
    }
    if (input.sourceId !== undefined && this.document(input.sourceId)?.caseId !== input.caseId) {
      throw new KnowledgeError("提案披露来源不属于该案例");
    }
    const effectiveFrom = input.effectiveFrom === undefined ? undefined : fromDate(input.effectiveFrom);
    const effectiveTo = input.effectiveTo === undefined ? undefined : fromDate(input.effectiveTo);
    if (effectiveFrom && effectiveTo && effectiveFrom >= effectiveTo) throw new KnowledgeError("映射有效期间无效");
    const createdAt = input.createdAt === undefined ? undefined : fromDate(input.createdAt);
    return {
      id: input.id ?? randomUUID(), caseId: input.caseId, term: input.term.trim(),
      concept: metricForConcept(input.concept.trim()) ?? input.concept.trim(),
      rationale: input.rationale.trim(), evidenceIds, counterEvidenceIds, affectedObservationIds,
      sourceId: input.sourceId, effectiveFrom, effectiveTo, supersedes: input.supersedes, createdAt,
    };
  }

  private saveProposal(content: ProposalContent, revision: number, now = fromDate(undefined)) {
    const createdAt = revision === 1 ? content.createdAt ?? now : now;
    if (revision === 1) {
      this.db.query("INSERT INTO k_proposal VALUES (?, ?, ?)").run(content.id, content.caseId, createdAt);
    }
    this.db.query("INSERT INTO k_proposal_revision VALUES (?, ?, ?, ?)").run(content.id, revision, createdAt, encode(content));
  }

  private proposalsAt(caseId: string, cutoff: string): Proposal[] {
    const rows = this.db.query<{ id: string }, [string, string]>(`
      SELECT id FROM k_proposal WHERE case_id = ? AND created_at <= ? ORDER BY created_at DESC, id
    `).all(caseId, cutoff);
    return rows.map(({ id }) => this.requireProposal(id, cutoff));
  }

  private requireProposal(id: string, cutoff: string): Proposal {
    const proposal = this.proposalAt(id, cutoff);
    if (!proposal) throw new KnowledgeError("未找到该时点的提案", 404);
    return proposal;
  }

  private proposalAt(id: string, cutoff: string): Proposal | null {
    const revisions = this.db.query<BodyRow & { revision: number; created_at: string }, [string, string]>(`
      SELECT body, revision, created_at FROM k_proposal_revision
      WHERE proposal_id = ? AND created_at <= ? ORDER BY revision
    `).all(id, cutoff);
    const current = revisions.at(-1);
    if (!current) return null;
    const history: HistoryEvent[] = revisions.map((row) => (
      { type: "proposal", revision: row.revision, at: row.created_at, proposal: body<ProposalContent>(row) }
    ));

    const assessments = this.db.query<BodyRow, [string, string]>(`
      SELECT body FROM k_assessment WHERE proposal_id = ? AND evaluated_at <= ? ORDER BY evaluated_at, rowid
    `).all(id, cutoff).map(body<Assessment>);
    for (const assessment of assessments) {
      history.push({ type: "assessment", at: assessment.evaluatedAt, revision: assessment.revision,
        assessmentId: assessment.id, verdict: assessment.verdict });
    }

    const decisions = this.db.query<DecisionRow, [string, string]>(`
      SELECT revision, assessment_id, reviewed_at, decision, reviewer, reason
      FROM k_decision WHERE proposal_id = ? AND reviewed_at <= ? ORDER BY revision
    `).all(id, cutoff);
    for (const decision of decisions) {
      history.push({ type: "decision", at: decision.reviewed_at, revision: decision.revision,
        assessmentId: decision.assessment_id, decision: decision.decision, reviewer: decision.reviewer,
        reason: decision.reason });
    }
    history.sort((left, right) => left.revision - right.revision || left.at.localeCompare(right.at));
    const review = decisions.find((decision) => decision.revision === current.revision);
    const assessment = review?.assessment_id
      ? assessments.find((item) => item.id === review.assessment_id)
      : assessments.findLast((item) => item.revision === current.revision);
    return {
      ...body<ProposalContent>(current), revision: current.revision, createdAt: revisions[0]!.created_at,
      status: statusOf(review?.decision), decision: review?.decision, reviewer: review?.reviewer,
      reviewedAt: review?.reviewed_at, reason: review?.reason, assessment: assessment ?? null, history,
    };
  }

  private findAssessment(proposalId: string, revision: number, fingerprint: string): Assessment | null {
    const row = this.db.query<BodyRow, [string, number, string]>(`
      SELECT body FROM k_assessment WHERE proposal_id = ? AND revision = ? AND fingerprint = ?
    `).get(proposalId, revision, fingerprint);
    return row ? body<Assessment>(row) : null;
  }

  private affected(proposal: Proposal, data: { evidence: Evidence[]; observations: Observation[] }) {
    const explicitlyAffected = new Set(proposal.affectedObservationIds ?? []);
    const evidenceIds = new Set([...proposal.evidenceIds, ...(proposal.counterEvidenceIds ?? [])]);
    const metric = metricForConcept(proposal.concept);
    const observations = data.observations.filter((observation) => explicitlyAffected.has(observation.id)
      || (observation.requiresMappingId === proposal.id)
      || (proposal.affectedObservationIds === undefined && observation.metric === metric
        && observation.evidenceIds.some((id) => evidenceIds.has(id))));
    for (const observation of observations) {
      for (const evidenceId of observation.evidenceIds) evidenceIds.add(evidenceId);
    }
    const affectedEvidence = data.evidence.filter((entry) => evidenceIds.has(entry.id));
    return {
      affectedObservationIds: unique(observations.map((observation) => observation.id)),
      affectedEvidenceIds: unique(affectedEvidence.map((evidence) => evidence.id)),
      affectedDocumentIds: unique(affectedEvidence.map((evidence) => evidence.documentId)),
      metrics: unique(observations.map((observation) => observation.metric)),
    };
  }

  private preview(proposal: Proposal, now: string) {
    const caseData = this.caseData(proposal.caseId, now, now);
    const data = { ...caseData, observations: currentObservations(caseData.observations) };
    const affected = this.affected(proposal, data);
    const visibleEvidence = new Map(data.evidence.map((entry) => [entry.id, entry]));
    const previous = this.proposalsAt(proposal.caseId, now)
      .filter((entry) => entry.status === "accepted" && entry.term === proposal.term);
    const predecessor = previous.find((entry) => entry.id === proposal.supersedes);
    const reviewedAncestors = new Set<string>();
    for (let current = predecessor; current; current = previous.find((entry) => entry.id === current?.supersedes)) {
      if (reviewedAncestors.has(current.id)) break;
      reviewedAncestors.add(current.id);
    }
    const conflicts = previous.filter((entry) => !reviewedAncestors.has(entry.id) && overlapping(proposal, entry));
    const counterEvidence = proposal.counterEvidenceIds ?? [];
    const affectedObservations = proposal.affectedObservationIds ?? [];
    const metric = metricForConcept(proposal.concept);
    const checks: AssessmentCheck[] = [
      { id: "evidence", label: "原文证据可查", refs: proposal.evidenceIds,
        passed: proposal.evidenceIds.length > 0 && proposal.evidenceIds.every((id) => visibleEvidence.has(id)) },
      { id: "counter-evidence", label: "反向证据已纳入审阅", refs: counterEvidence,
        passed: counterEvidence.every((id) => visibleEvidence.has(id)) },
      { id: "concept", label: "目标概念与指标目录一致", refs: metric ? [metric] : [],
        passed: metric !== undefined },
      { id: "affected", label: "关联观测可追溯", refs: affectedObservations,
        passed: affectedObservations.every((id) => affected.affectedObservationIds.includes(id)) },
      { id: "active-mapping", label: "有效期间内的映射关系明确", refs: conflicts.map((entry) => entry.id),
        passed: conflicts.length === 0 && (proposal.supersedes === undefined || predecessor !== undefined) },
    ];
    if (proposal.sourceId) {
      const source = proposal.sourceId;
      checks.push({ id: "source", label: "披露来源与提案引文对应", refs: [source],
        passed: [...proposal.evidenceIds, ...counterEvidence]
          .some((evidenceId) => visibleEvidence.get(evidenceId)?.documentId === source) });
    }
    const domain = this.options.evaluateMapping?.({
      ...proposal,
      affectedObservationIds: proposal.affectedObservationIds ?? affected.affectedObservationIds,
    }, data.observations, shanghaiDay.format(new Date(now)));
    if (this.options.evaluateMapping) {
      checks.push({ id: "finance-scope", label: "披露范围及计量口径满足指标定义",
        refs: affected.affectedObservationIds, passed: domain?.admissible === true });
    }
    const result = { checks, ...affected, domain };
    return { result, fingerprint: hash({ result, prior: previous.map((entry) => [entry.id, entry.revision]) }) };
  }
}
