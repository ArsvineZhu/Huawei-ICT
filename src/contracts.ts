import type {
  CaseInfo, Disclosure as KnowledgeDisclosure, EvidenceInput, MappingProposal,
  Observation as KnowledgeObservation,
} from "@nous/knowledge";
import type { CommitPoint } from "@themelios/core";

export type { CaseInfo, Decision, MappingProposal, ObservationStatus } from "@nous/knowledge";

export type Metric = "P" | "S_nr" | "S_pl" | "C" | "A" | "R" | "E";
export type Measurement =
  | "consolidated-profit-before-tax" | "nonrecurring-grants-before-tax" | "grants-in-profit-or-loss"
  | "internal-development-additions" | "internal-amortization-in-profit-or-loss"
  | "consolidated-revenue" | "expensed-rd-investment"
  | "broad-capitalized-rd" | "refundable-research-payments" | "intangible-transfers"
  | "cumulative-project-amortization" | "mixed-intangible-amortization" | "disclosure-gap";
export interface Disclosure extends KnowledgeDisclosure {
  localPath?: string;
}

export type Evidence = EvidenceInput;

export interface Observation extends KnowledgeObservation {
  metric: Metric;
  unit?: "元" | "万元" | "亿元";
  currency?: "CNY";
  measurement?: Measurement;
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
  at?: CommitPoint;
  period?: string;
  scope?: string;
  adjustmentBasis?: "as-reported" | "restated";
}
