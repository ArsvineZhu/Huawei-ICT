export type Metric = "P" | "S_nr" | "S_pl" | "C" | "A" | "R" | "E";
export type Measurement =
  | "consolidated-profit-before-tax" | "nonrecurring-grants-before-tax" | "grants-in-profit-or-loss"
  | "internal-development-additions" | "internal-amortization-in-profit-or-loss"
  | "consolidated-revenue" | "expensed-rd-investment"
  | "broad-capitalized-rd" | "refundable-research-payments" | "intangible-transfers"
  | "cumulative-project-amortization" | "mixed-intangible-amortization" | "disclosure-gap";
export type ObservationStatus = "known" | "missing" | "partial" | "conflict" | "unreadable";
export type Decision = "accept" | "reject" | "request-evidence";

export interface CaseInfo {
  id: string;
  company: string;
  ticker: string;
  period: string;
  scope: string;
  description: string;
}

export interface Disclosure {
  id: string;
  caseId: string;
  title: string;
  kind: "annual-report" | "inquiry-response" | "correction" | "standard";
  publishedAt: string;
  url: string;
  localPath?: string;
  sha256?: string;
  supersedes?: string;
  supplements?: string;
  period?: string;
}

export interface Evidence {
  id: string;
  caseId: string;
  documentId: string;
  page: number;
  printedPage?: string;
  section: string;
  quote: string;
  region?: [number, number, number, number] | null;
}

export interface Observation {
  id: string;
  caseId: string;
  metric: Metric;
  status: ObservationStatus;
  value?: string;
  unit?: "元" | "万元" | "亿元";
  currency?: "CNY";
  period: string;
  scope: string;
  effectiveAt: string;
  evidenceIds: string[];
  reason: string;
  supersedes?: string;
  sourceText?: string;
  rounding?: "nearest" | "truncate" | "unspecified";
  measurement?: Measurement;
  scopeDetail?: string;
  adjustmentBasis?: "as-reported" | "restated";
  requiresMappingId?: string;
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
  createdAt?: string;
  status?: "pending" | "accepted" | "rejected" | "needs-evidence";
  decision?: Decision;
  reviewer?: string;
  reviewedAt?: string;
  reason?: string;
}

export interface Corpus {
  cases: CaseInfo[];
  documents: Disclosure[];
  evidence: Evidence[];
  observations: Observation[];
  proposals?: MappingProposal[];
}

export interface CaseQuery {
  caseId: string;
  asOf: string;
  period?: string;
  scope?: string;
  adjustmentBasis?: "as-reported" | "restated";
}
