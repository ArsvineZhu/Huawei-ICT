import { z } from "zod";

export const id = z.string().min(1).max(160);
export const date = z.iso.date();
export const caseQuery = z.object({ caseId: id, asOf: date });
export const decisionInput = z.object({
  decision: z.enum(["accept", "reject", "request-evidence"]),
  reason: z.string().trim().min(1).max(2000),
});
export const proposalInput = z.object({
  term: z.string().trim().min(1).max(180),
  concept: z.string().trim().min(1).max(180),
  rationale: z.string().trim().min(1).max(1500),
  evidenceIds: z.array(id).min(1).max(16),
  counterEvidenceIds: z.array(id).max(16).optional(),
  affectedObservationIds: z.array(id).max(24).optional(),
});
export const observationInput = z.object({
  id, caseId: id, metric: z.enum(["P", "S_nr", "C", "A", "S_pl", "R", "E"]),
  status: z.enum(["known", "missing", "partial", "conflict", "unreadable"]),
  value: z.string().regex(/^-?\d+(\.\d+)?$/).max(48).optional(),
  unit: z.enum(["元", "万元", "亿元"]).optional(),
  currency: z.literal("CNY").optional(),
  period: z.string().max(32), scope: z.string().max(120), effectiveAt: date,
  evidenceIds: z.array(id).max(24), reason: z.string().max(1500), supersedes: id.optional(),
  sourceText: z.string().max(600).optional(),
}).passthrough();
export const disclosureImport = z.object({
  documents: z.array(z.object({
    id, caseId: id, title: z.string().min(1).max(255),
    kind: z.enum(["annual-report", "inquiry-response", "correction", "standard"]),
    publishedAt: date, url: z.url({ protocol: /^https$/ }),
    sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    supersedes: id.optional(), supplements: id.optional(), period: z.string().max(32).optional(),
  })).min(1).max(16),
  evidence: z.array(z.object({
    id, caseId: id, documentId: id, page: z.number().int().positive(),
    printedPage: z.string().max(32).optional(), section: z.string().max(255),
    quote: z.string().min(1).max(6000),
    region: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable().optional(),
  })).max(500),
  observations: z.array(observationInput).max(100).default([]),
});
