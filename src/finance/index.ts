import type { CaseQuery, MappingProposal, Metric, Observation, ObservationStatus } from "../contracts";
import { addMoney, compareMoney, intersectReported, negateMoney } from "./decimal";
import { knownCandidate } from "./indicators";

const metrics: Metric[] = ["P", "S_nr", "C", "A", "S_pl", "R", "E"];
const required: Metric[] = ["P", "S_nr", "C", "A"];

const remainingTerm: Record<Metric, string> = {
  P: "+ P", S_nr: "− S_nr", S_pl: "− S_pl", C: "− C", A: "+ A", R: "R", E: "E",
};

export interface ReviewItem {
  metric: Metric;
  status: ObservationStatus;
  value?: string;
  unit?: "元";
  observations: Observation[];
  observationIds: string[];
  evidenceIds: string[];
  reason: string;
}

export interface FinanceReview {
  caseId: string;
  asOf: string;
  period?: string;
  scope: string;
  adjustmentBasis: "as-reported" | "restated";
  items: ReviewItem[];
  adjustedProfit?: string;
  knownSubtotal?: string;
  remainingTerms: string[];
  contributions: { subsidy?: string; research?: string; capitalization?: string; amortization?: string; total?: string };
  alternateSubsidy?: { adjustedProfit?: string; knownSubtotal?: string; remainingTerms: string[]; contribution?: string };
  missing: { metric: Metric; status: ObservationStatus; reason: string }[];
  conflicts: ReviewItem[];
  observationIds: string[];
  evidenceIds: string[];
  contextEvidenceIds: string[];
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function disclosureCutoff(date: string): number {
  return Date.parse(date.length === 10 ? `${date}T23:59:59.999+08:00` : date);
}

function isAvailable(date: string, asOf: string): boolean {
  const instant = date.length === 10 ? `${date}T00:00:00+08:00` : date;
  return Date.parse(instant) <= disclosureCutoff(asOf);
}

function scopeKey(scope: string): string {
  if (scope === "合并" || scope === "合并报表" || scope === "合并口径" || scope === "consolidated") return "合并";
  if (scope === "母公司" || scope === "母公司报表" || scope === "parent") return "母公司";
  return scope;
}

function periodFor(query: CaseQuery, observations: Observation[]): string | undefined {
  const caseYear = query.caseId.split("-").at(-1);
  if (query.period) return query.period;
  if (caseYear?.length === 4 && /^\d+$/.test(caseYear)) return caseYear;
  const periods = unique(observations.map((row) => row.period));
  return periods.length === 1 ? periods[0] : undefined;
}

function canUseMapping(row: Observation, mappings: MappingProposal[], asOf: string): boolean {
  if (!row.requiresMappingId) return true;
  return mappings.some((mapping) =>
    mapping.id === row.requiresMappingId &&
    mapping.caseId === row.caseId &&
    mapping.status === "accepted" &&
    !!mapping.reviewedAt &&
    isAvailable(mapping.reviewedAt, asOf) &&
    mapping.concept === row.metric &&
    !!mapping.affectedObservationIds?.includes(row.id));
}

function populatedItem(metric: Metric, observations: Observation[], relevant: Observation[]) {
  return {
    metric,
    observations,
    observationIds: unique(relevant.map((row) => row.id)),
    evidenceIds: unique(relevant.flatMap((row) => row.evidenceIds)),
  };
}

function select(metric: Metric, observations: Observation[]): ReviewItem {
  const candidates = observations.flatMap((row) => {
    const candidate = knownCandidate(row);
    return candidate ? [candidate] : [];
  }).sort((a, b) => b.precision - a.precision || a.row.id.localeCompare(b.row.id));
  const suitable = candidates.map((candidate) => candidate.row);

  const conflict = observations.filter((row) => row.status === "conflict");
  if (conflict.length) return {
    ...populatedItem(metric, observations, [...suitable, ...conflict]),
    status: "conflict",
    reason: unique(conflict.map((row) => row.reason)).join(" "),
  };

  const [winner] = candidates;
  if (winner) {
    const interval = intersectReported(candidates.map((candidate) => candidate.interval));
    if (!interval) return {
      ...populatedItem(metric, observations, suitable),
      status: "conflict",
      reason: "同一期间和披露口径的金额不一致，披露精度范围无交集，需要回查原表或更正。",
    };
    const [lower, upper] = interval;
    const center = candidates.find((candidate) => compareMoney(candidate.yuan, lower) >= 0 &&
      compareMoney(candidate.yuan, upper) <= 0) ?? winner;
    return {
      ...populatedItem(metric, observations, suitable),
      status: "known",
      value: center.yuan,
      unit: "元",
      reason: unique(suitable.map((row) => row.reason)).join(" "),
    };
  }

  const has = (status: ObservationStatus) => observations.some((row) => row.status === status);
  const status = has("partial") ? "partial" : has("unreadable") ? "unreadable" : "missing";
  const reason = observations.length
    ? unique(observations.map((row) => row.reason)).join(" ")
    : "截至该日期，尚无同一会计期间、报表范围和计量口径的可用披露。";
  return { ...populatedItem(metric, observations, observations), status, reason };
}

export function review(query: CaseQuery, observations: Observation[], mappings: MappingProposal[] = []): FinanceReview {
  if (!Number.isFinite(disclosureCutoff(query.asOf))) throw new Error("Invalid disclosure cutoff");
  const released = observations.filter((row) => row.caseId === query.caseId &&
    isAvailable(row.effectiveAt, query.asOf) && canUseMapping(row, mappings, query.asOf));
  const period = periodFor(query, released);
  const scope = scopeKey(query.scope ?? "合并");
  const basisOf = (row: Observation) => row.adjustmentBasis ?? "as-reported";
  const matching = released.filter((row) => row.period === period && scopeKey(row.scope) === scope &&
    (!query.adjustmentBasis || basisOf(row) === query.adjustmentBasis));
  const matchingIds = new Map(matching.map((row) => [row.id, row]));
  const replaced = new Set(matching.flatMap((row) => {
    const old = row.supersedes && matchingIds.get(row.supersedes);
    return old && old.metric === row.metric && old.effectiveAt <= row.effectiveAt ? [old.id] : [];
  }));
  const visible = matching.filter((row) => !replaced.has(row.id));
  const adjustmentBasis = query.adjustmentBasis ?? (visible.some((row) => basisOf(row) === "restated") ? "restated" : "as-reported");
  const active = visible.filter((row) => basisOf(row) === adjustmentBasis)
    .sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt) || a.id.localeCompare(b.id));
  const items = metrics.map((metric) => select(metric, active.filter((row) => row.metric === metric)));
  const amounts = new Map(items.filter((item) => item.status === "known").map((item) => [item.metric, item.value!]));
  const p = amounts.get("P");
  const snr = amounts.get("S_nr");
  const spl = amounts.get("S_pl");
  const c = amounts.get("C");
  const a = amounts.get("A");
  const subsidy = snr === undefined ? undefined : negateMoney(snr);
  const capitalization = c === undefined ? undefined : negateMoney(c);
  const research = capitalization !== undefined && a !== undefined ? addMoney([capitalization, a]) : undefined;
  const total = subsidy !== undefined && research !== undefined ? addMoney([subsidy, research]) : undefined;
  const knownParts = [p, subsidy, capitalization, a].filter((amount): amount is string => amount !== undefined);
  const knownSubtotal = knownParts.length ? addMoney(knownParts) : undefined;
  const missing = items.filter((item) => required.includes(item.metric) && item.status !== "known")
    .map(({ metric, status, reason }) => ({ metric, status, reason }));
  const contribution = spl === undefined ? undefined : negateMoney(spl);
  const altTerms = (["P", "S_pl", "C", "A"] as Metric[]).filter((metric) => !amounts.has(metric));
  const altKnown = [p, contribution, capitalization, a].filter((amount): amount is string => amount !== undefined);
  const alternateSubsidy = spl === undefined ? undefined : {
    contribution,
    knownSubtotal: addMoney(altKnown),
    adjustedProfit: altTerms.length === 0 ? addMoney(altKnown) : undefined,
    remainingTerms: altTerms.map((metric) => remainingTerm[metric]),
  };
  return {
    caseId: query.caseId,
    asOf: query.asOf,
    period,
    scope,
    adjustmentBasis,
    items,
    adjustedProfit: missing.length === 0 ? knownSubtotal : undefined,
    knownSubtotal,
    remainingTerms: missing.map(({ metric }) => remainingTerm[metric]),
    contributions: { subsidy, research, capitalization, amortization: a, total },
    alternateSubsidy,
    missing,
    conflicts: items.filter((item) => item.status === "conflict"),
    observationIds: unique(items.flatMap((item) => item.observationIds)),
    evidenceIds: unique(items.flatMap((item) => item.evidenceIds)),
    contextEvidenceIds: unique(active.flatMap((row) => row.evidenceIds)),
  };
}

export function compare(previous: FinanceReview, next: FinanceReview) {
  if (previous.caseId !== next.caseId || previous.period !== next.period || previous.scope !== next.scope) {
    throw new Error("Finance reviews belong to different reporting scopes");
  }
  const changes = metrics.flatMap((metric) => {
    const before = previous.items.find((row) => row.metric === metric)!;
    const after = next.items.find((row) => row.metric === metric)!;
    const same = before.status === after.status && before.value === after.value &&
      before.reason === after.reason && before.observationIds.join("|") === after.observationIds.join("|") &&
      before.evidenceIds.join("|") === after.evidenceIds.join("|") &&
      before.observations.map(({ id }) => id).join("|") === after.observations.map(({ id }) => id).join("|");
    return same ? [] : [{ metric, before, after }];
  });
  const difference = (values: string[], baseline: string[]) => values.filter((value) => !baseline.includes(value));
  return {
    caseId: next.caseId,
    previousAsOf: previous.asOf,
    asOf: next.asOf,
    affected: changes.length > 0,
    changes,
    previousAdjustedProfit: previous.adjustedProfit,
    adjustedProfit: next.adjustedProfit,
    delta: previous.adjustedProfit === undefined || next.adjustedProfit === undefined
      ? undefined : addMoney([next.adjustedProfit, negateMoney(previous.adjustedProfit)]),
    previousKnownSubtotal: previous.knownSubtotal,
    knownSubtotal: next.knownSubtotal,
    subtotalDelta: previous.knownSubtotal === undefined || next.knownSubtotal === undefined
      ? undefined : addMoney([next.knownSubtotal, negateMoney(previous.knownSubtotal)]),
    addedEvidenceIds: difference(next.contextEvidenceIds, previous.contextEvidenceIds),
    removedEvidenceIds: difference(previous.contextEvidenceIds, next.contextEvidenceIds),
  };
}

export { assessMappings } from "./mappings";
