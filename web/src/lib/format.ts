import type {
  EvidenceIndexEntry,
  FactCandidate,
  FinanceReview,
  MappingProposal,
  Metric,
  ObservationStatus,
  ReviewStatus,
} from "../types/api";

export const METRIC_LABELS: Record<Metric, string> = {
  P: "披露利润总额",
  S_nr: "非经常性政府补助",
  C: "内部研发资本化新增",
  A: "自行开发资产本期摊销",
  S_pl: "本期计入损益政府补助",
  E: "费用化研发投入",
  R: "营业收入",
};

export const FORMULA_METRICS: Metric[] = ["P", "S_nr", "C", "A"];

export const DOCUMENT_KIND_LABELS: Record<string, string> = {
  "annual-report": "年度报告",
  "inquiry-response": "问询回复",
  correction: "更正披露",
  standard: "会计准则",
};

export const SHORT_KIND_LABELS: Record<string, string> = {
  "annual-report": "年报",
  "inquiry-response": "专项说明",
  correction: "更正披露",
  standard: "准则",
};

export type StatusTone = "success" | "warning" | "danger" | "neutral";

export const STATUS_META: Record<ObservationStatus | ReviewStatus, { label: string; tone: StatusTone }> = {
  known: { label: "已采用", tone: "success" },
  missing: { label: "待补证", tone: "warning" },
  partial: { label: "部分披露", tone: "warning" },
  conflict: { label: "存在冲突", tone: "danger" },
  unreadable: { label: "待核验", tone: "warning" },
  pending: { label: "待复核", tone: "warning" },
  accepted: { label: "已批准", tone: "success" },
  rejected: { label: "已驳回", tone: "danger" },
  "needs-evidence": { label: "要求补证", tone: "warning" },
};

export function metricName(metric: string): string {
  return METRIC_LABELS[metric as Metric] ?? metric;
}

export function displayDate(value?: string): string {
  return String(value ?? "").slice(0, 10);
}

export function displayPeriod(period?: string): string {
  if (!period) return "";
  return /^\d{4}$/.test(period) ? `${period} 年度` : period;
}

function groupDigits(integerPart: string): string {
  return integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function formatMoney(
  value: string | number | undefined | null,
  unit = "元",
  compact = false,
): { number: string; unit: string; isNegative: boolean } {
  if (value === undefined || value === null || value === "") {
    return { number: "—", unit: "", isNegative: false };
  }
  const raw = String(value).trim();
  const isNegative = raw.startsWith("-");

  if (compact && unit === "元" && /^-?\d+(\.\d+)?$/.test(raw)) {
    const [integer, fraction = ""] = (isNegative ? raw.slice(1) : raw).split(".");
    if (BigInt(integer) >= 10000n) {
      const cents = BigInt(integer) * 100n + BigInt(fraction.padEnd(2, "0").slice(0, 2));
      const rounded = (cents + 5000n) / 10000n;
      const scaledInt = groupDigits(String(rounded / 100n));
      const scaledDec = String(rounded % 100n).padStart(2, "0");
      return {
        number: `${isNegative ? "−" : ""}${scaledInt}.${scaledDec}`,
        unit: "万元",
        isNegative,
      };
    }
  }

  const normalized = raw.replace(/^-/, "−");
  const [integer, fraction] = normalized.split(".");
  return {
    number: groupDigits(integer) + (fraction ? `.${fraction}` : ""),
    unit,
    isNegative,
  };
}

export function formatMoneyText(value: string | number | undefined | null, unit = "元", compact = false): string {
  const formatted = formatMoney(value, unit, compact);
  return formatted.unit ? `${formatted.number} ${formatted.unit}` : formatted.number;
}

/** Format raw ungrouped numbers inside graph labels like `-910002991 元` */
export function formatLabelNumbers(label: string): string {
  return label.replace(/(^|\s)(-?)(\d{5,})(\.\d+)?(?=\s*(?:元|万元|亿元|$))/g, (_match, prefix, sign, intPart, frac = "") => {
    const formattedSign = sign === "-" ? "−" : "";
    return `${prefix}${formattedSign}${groupDigits(intPart)}${frac}`;
  });
}

export function resultSummary(result: Pick<FinanceReview, "adjustedProfit" | "knownSubtotal">): {
  value?: string;
  label: string;
  full: boolean;
} {
  if (result.adjustedProfit !== undefined) {
    return { value: result.adjustedProfit, label: "税前利润情景", full: true };
  }
  if (result.knownSubtotal !== undefined) {
    return { value: result.knownSubtotal, label: "已知税前小计", full: false };
  }
  return { value: undefined, label: "税前利润情景", full: false };
}

export function formatEvidenceChipLabel(
  evidenceId: string,
  index?: Record<string, EvidenceIndexEntry>,
  fallbackIndex?: number,
): string {
  const meta = index?.[evidenceId];
  if (meta) {
    const shortKind = SHORT_KIND_LABELS[meta.documentKind] ?? "披露";
    return `${shortKind} 第 ${meta.page} 页`;
  }
  return fallbackIndex !== undefined ? `证据 ${fallbackIndex + 1}` : "查看证据";
}

export function formatEvidenceDetailTitle(
  evidenceId: string,
  index?: Record<string, EvidenceIndexEntry>,
): string {
  const meta = index?.[evidenceId];
  if (!meta) return `证据 ${evidenceId}`;
  return `${meta.documentTitle} 第 ${meta.page} 页${meta.section ? `（${meta.section}）` : ""}`;
}

export type UnifiedReviewRecord =
  | (MappingProposal & { kind: "mapping" })
  | (MappingProposal & { kind: "candidate"; observation: FactCandidate["observation"] });

export function toUnifiedReviewRecords(
  proposals: MappingProposal[],
  candidates: FactCandidate[],
  queueOrder: { id: string; kind: "mapping" | "fact" }[],
): UnifiedReviewRecord[] {
  const mappedProposals: UnifiedReviewRecord[] = proposals.map((item) => ({
    ...item,
    kind: "mapping",
  }));
  const mappedCandidates: UnifiedReviewRecord[] = candidates.map((candidate) => ({
    id: candidate.id,
    caseId: candidate.observation.caseId,
    kind: "candidate",
    term: metricName(candidate.observation.metric),
    concept:
      candidate.observation.value === undefined
        ? "待核验金额"
        : formatMoneyText(candidate.observation.value, candidate.observation.unit ?? "元", false),
    rationale: candidate.observation.reason,
    evidenceIds: [...new Set([candidate.valueEvidenceId, ...candidate.observation.evidenceIds].filter((x): x is string => Boolean(x)))],
    status: candidate.status,
    createdAt: candidate.submittedAt,
    reviewer: candidate.reviewer,
    reviewedAt: candidate.reviewedAt,
    reason: candidate.reason,
    observation: candidate.observation,
  }));
  const positions = new Map(queueOrder.map((entry, idx) => [`${entry.kind}:${entry.id}`, idx]));
  return [...mappedProposals, ...mappedCandidates].sort((a, b) => {
    const keyA = `${a.kind === "candidate" ? "fact" : "mapping"}:${a.id}`;
    const keyB = `${b.kind === "candidate" ? "fact" : "mapping"}:${b.id}`;
    return (positions.get(keyA) ?? positions.size) - (positions.get(keyB) ?? positions.size);
  });
}

export function safeExternalUrl(value?: string): string {
  if (!value) return "";
  try {
    const url = new URL(value, window.location.origin);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}
