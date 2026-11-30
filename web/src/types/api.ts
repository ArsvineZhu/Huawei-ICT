export type ViewId = "overview" | "compare" | "graph" | "reviews" | "agent";

export type Metric = "P" | "S_nr" | "S_pl" | "C" | "A" | "R" | "E";

export type ObservationStatus = "known" | "missing" | "partial" | "conflict" | "unreadable";

export type DecisionType = "accept" | "reject" | "request-evidence";

export type ReviewStatus = "pending" | "accepted" | "rejected" | "needs-evidence";

export interface CaseInfo {
  id: string;
  company: string;
  ticker: string;
  period: string;
  scope: string;
  description: string;
}

export interface DocumentSummary {
  id: string;
  caseId: string;
  title: string;
  kind: "annual-report" | "inquiry-response" | "correction" | "standard" | string;
  publishedAt: string;
  url: string;
  period?: string;
  supersedes?: string;
  supplements?: string;
}

export interface EvidenceIndexEntry {
  id: string;
  documentId: string;
  documentTitle: string;
  documentKind: string;
  page: number;
  printedPage?: string;
  section?: string;
  hasRegion: boolean;
}

export interface ObservationRecord {
  id: string;
  caseId: string;
  metric: Metric;
  status: ObservationStatus;
  value?: string;
  unit?: string;
  currency?: string;
  period: string;
  scope: string;
  effectiveAt: string;
  evidenceIds: string[];
  reason: string;
  measurement?: string;
}

export interface ReviewItem {
  metric: Metric;
  status: ObservationStatus;
  value?: string;
  unit?: string;
  observations: ObservationRecord[];
  observationIds: string[];
  evidenceIds: string[];
  reason: string;
}

export interface FinanceReview {
  caseId: string;
  asOf: string;
  at?: string;
  snapshotId?: string;
  basis: string;
  period?: string;
  scope: string;
  adjustmentBasis: "as-reported" | "restated";
  items: ReviewItem[];
  adjustedProfit?: string;
  knownSubtotal?: string;
  remainingTerms: string[];
  contributions: {
    subsidy?: string;
    research?: string;
    capitalization?: string;
    amortization?: string;
    total?: string;
  };
  alternateSubsidy?: {
    adjustedProfit?: string;
    knownSubtotal?: string;
    remainingTerms: string[];
    contribution?: string;
  };
  missing: { metric: Metric; status: ObservationStatus; reason: string }[];
  conflicts: ReviewItem[];
  observationIds: string[];
  evidenceIds: string[];
  contextEvidenceIds: string[];
}

export interface AssessmentCheck {
  label: string;
  passed: boolean;
}

export interface ProposalAssessment {
  verdict: "eligible" | "blocked" | string;
  metrics?: Metric[];
  checks?: AssessmentCheck[];
  options?: { decision: DecisionType; score: number }[];
}

export interface MappingProposal {
  id: string;
  caseId: string;
  term: string;
  concept: string;
  rationale: string;
  evidenceIds: string[];
  counterEvidenceIds?: string[];
  affectedObservationIds?: string[];
  supersedes?: string;
  sourceId?: string;
  effectiveFrom?: string;
  effectiveTo?: string;
  status?: ReviewStatus;
  createdAt?: string;
  reviewer?: string;
  reviewedAt?: string;
  reason?: string;
  assessment?: ProposalAssessment;
}

export interface FactCandidate {
  id: string;
  observation: ObservationRecord;
  valueEvidenceId?: string;
  submittedBy?: string;
  submittedAt: string;
  status: ReviewStatus;
  reviewer?: string;
  reviewedAt?: string;
  reason?: string;
}

export interface ReviewQueueItem {
  id: string;
  kind: "mapping" | "fact";
  createdAt: string;
  ready: boolean;
  resultIds: string[];
  blockedInputs: string[];
  scoreGap?: number;
  impactCount: number;
  uncertainty: number;
  estimatedSeconds: number;
  priority: number;
}

export interface NexentStatus {
  configured: boolean;
  agentName: string;
  requiresReviewer: boolean;
}

export interface HealthResponse {
  ok: boolean;
  nexent: NexentStatus;
  mcp?: {
    endpoint: string;
    tools: string[];
  };
}

export interface CasesResponse {
  cases: CaseInfo[];
  asOf: string;
  nexent: NexentStatus;
}

export interface WorkbenchResponse {
  case: CaseInfo;
  asOf: string;
  at?: string;
  priorAsOf: string;
  documents: DocumentSummary[];
  caseTimeline?: {
    id: string;
    title: string;
    kind: string;
    publishedAt: string;
    url: string;
  }[];
  savedCount?: number;
  evidenceIndex?: Record<string, EvidenceIndexEntry>;
  result: FinanceReview;
  proposals: MappingProposal[];
  candidates: FactCandidate[];
  reviewQueue: ReviewQueueItem[];
  nexent: NexentStatus;
}

export interface ComparisonChange {
  metric: Metric;
  before: ReviewItem;
  after: ReviewItem;
}

export interface CompareResponse {
  caseId: string;
  previousAsOf: string;
  asOf: string;
  affected: boolean;
  changes: ComparisonChange[];
  previousAdjustedProfit?: string;
  adjustedProfit?: string;
  delta?: string;
  previousKnownSubtotal?: string;
  knownSubtotal?: string;
  subtotalDelta?: string;
  addedEvidenceIds: string[];
  removedEvidenceIds: string[];
  before: FinanceReview;
  after: FinanceReview;
  evidenceIndex?: Record<string, EvidenceIndexEntry>;
  impact: {
    documents: DocumentSummary[];
    sources: {
      sourceIds: string[];
      observationIds: string[];
      metrics: Metric[];
      resultIds: string[];
      evidenceIds: string[];
    }[];
    resultIds: string[];
  };
}

export interface GraphNode {
  id: string;
  type: string;
  label: string;
  summary?: string;
  url?: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  evidenceIds: string[];
}

export interface GraphResponse {
  caseId: string;
  asOf: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface EvidenceDetailResponse {
  evidence: {
    id: string;
    caseId: string;
    documentId: string;
    page: number;
    printedPage?: string;
    section?: string;
    quote: string;
    region: [number, number, number, number] | null;
    granularity?: string;
    attributes?: Record<string, unknown>;
  };
  document: DocumentSummary;
  sourceUrl: string;
  previewUrl?: string;
}

export interface SearchHit {
  score?: number;
  title?: string;
  snippet?: string;
  document?: DocumentSummary;
  evidence?: {
    id?: string;
    evidenceId?: string;
    page?: number;
    printedPage?: string;
    section?: string;
    quote?: string;
    excerpt?: string;
  };
  id?: string;
  evidenceId?: string;
  section?: string;
  quote?: string;
  excerpt?: string;
}

export interface SearchResponse {
  mode?: string;
  reason?: string;
  hits?: SearchHit[];
  results?: SearchHit[];
}

export interface SavedResultItem {
  id: string;
  caseId: string;
  asOf: string;
  at?: string;
  snapshotId?: string;
  basis: string;
  resultRef?: unknown;
  adjustedProfit?: string;
  knownSubtotal?: string;
  adjustmentBasis: "as-reported" | "restated";
  supersedesResultId?: string | null;
  items: ReviewItem[];
  missing: { metric: Metric; status: ObservationStatus; reason: string }[];
}

export interface ReviewRecordResponse {
  kind: "mapping" | "candidate";
  stale: boolean;
  item: MappingProposal | FactCandidate;
}

export interface AgentEvent {
  type?: string;
  event?: string;
  tool?: string;
  name?: string;
  status?: string;
  ref?: string;
  source?: {
    id: string;
    title: string;
    page: number;
  };
}

export interface AgentTaskResponse {
  taskId: string;
  caseId: string;
  asOf: string;
  at?: string;
  state: "running" | "complete" | "interrupted" | "cancelled" | "conflict";
  turns: number;
  conversationId?: number;
  answer?: string;
  events: (AgentEvent | string)[];
  reviewId?: string;
  error?: string;
}
