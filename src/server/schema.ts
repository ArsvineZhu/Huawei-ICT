import { z } from "zod";
import { matchesMeasurement } from "../finance/indicators";

export const id = z.string().min(1).max(160);
export const date = z.iso.date();
export const caseQuery = z.object({ caseId: id, asOf: date });
export const decisionInput = z.object({
  decision: z.enum(["accept", "reject", "request-evidence"]),
  reason: z.string().trim().min(1).max(2000),
});
export const proposalInput = z.object({
  id: id.optional(),
  term: z.string().trim().min(1).max(180),
  concept: z.string().trim().min(1).max(180),
  rationale: z.string().trim().min(1).max(1500),
  evidenceIds: z.array(id).min(1).max(16),
  counterEvidenceIds: z.array(id).max(16).optional(),
  affectedObservationIds: z.array(id).max(24).optional(),
});
const observation = z.strictObject({
  id, caseId: id, metric: z.enum(["P", "S_nr", "C", "A", "S_pl", "R", "E"]),
  status: z.enum(["known", "missing", "partial", "conflict", "unreadable"]),
  value: z.string().regex(/^-?\d+(\.\d+)?$/).max(48).optional(),
  unit: z.enum(["元", "万元", "亿元"]).optional(),
  currency: z.literal("CNY").optional(),
  period: z.string().max(32), scope: z.string().max(120), effectiveAt: date,
  evidenceIds: z.array(id).max(24), reason: z.string().max(1500), supersedes: id.optional(),
  sourceText: z.string().max(600).optional(),
  measurement: z.enum([
    "consolidated-profit-before-tax", "nonrecurring-grants-before-tax", "grants-in-profit-or-loss",
    "internal-development-additions", "internal-amortization-in-profit-or-loss", "consolidated-revenue",
    "expensed-rd-investment", "broad-capitalized-rd", "refundable-research-payments", "intangible-transfers",
    "cumulative-project-amortization", "mixed-intangible-amortization", "disclosure-gap",
  ]).optional(),
  rounding: z.enum(["nearest", "truncate", "unspecified"]).optional(),
  scopeDetail: z.string().max(600).optional(),
  adjustmentBasis: z.enum(["as-reported", "restated"]).optional(),
  requiresMappingId: id.optional(),
});

type AmountInput = Pick<z.infer<typeof observation>, "status" | "metric" | "measurement" | "value" | "unit" | "currency" | "evidenceIds">;

function checkKnownAmount(row: AmountInput, context: z.RefinementCtx) {
  if (row.status !== "known") return;
  if (!matchesMeasurement(row)) context.addIssue({ code: "custom", path: ["measurement"], message: "请明确指定与指标相符的计量口径。" });
  if (row.value === undefined || !row.unit || !row.currency || !row.evidenceIds.length) {
    context.addIssue({ code: "custom", path: ["value"], message: "已知金额须包含数值、单位、币种和证据。" });
  }
}

export const observationInput = observation.superRefine(checkKnownAmount);
export const candidateObservationInput = observation.omit({ caseId: true }).superRefine(checkKnownAmount);

export const pdfRegistration = z.object({
  caseId: id.optional(),
  company: z.string().trim().min(1).max(120),
  ticker: z.string().trim().regex(/^\d{6}$/),
  period: z.string().regex(/^\d{4}$/),
  title: z.string().trim().min(1).max(255),
  publishedAt: date,
  url: z.url({ protocol: /^https$/ }),
});
