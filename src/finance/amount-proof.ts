import { KnowledgeError, type CandidateEvidenceContext } from "@nous/knowledge";
import { z } from "zod";
import type { Corpus, Evidence, Observation } from "../contracts";
import { decimalText, parseMoney } from "./decimal";
import { matchesMeasurement } from "./indicators";

const amountBinding = z.object({
  caseId: z.string(), metric: z.string(), measurement: z.string(), period: z.string(), scope: z.string(),
  currency: z.literal("CNY"), unit: z.enum(["元", "万元", "亿元"]), sourceText: z.string(),
  adjustmentBasis: z.enum(["as-reported", "restated"]), rounding: z.enum(["nearest", "truncate", "unspecified"]),
});
type AmountBinding = z.infer<typeof amountBinding>;
const amountAttributes = z.object({
  financeAmount: amountBinding.extend({ contextEvidenceIds: z.array(z.string()) }),
});

export function readAmountBinding(evidence: Evidence) {
  return amountAttributes.safeParse(evidence.attributes).data?.financeAmount;
}

const numericToken = /(?<![\d.,])[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\d.,])/g;
const normalizeNumberGlyphs = (text: string) => text.normalize("NFKC").replaceAll("−", "-");

function printedToken(sourceText?: string) {
  const token = normalizeNumberGlyphs(sourceText ?? "").trim();
  const found = [...token.matchAll(numericToken)];
  return found.length === 1 && found[0][0] === token ? token : undefined;
}

function containsAmount(evidence: Evidence, printed: string) {
  return [...normalizeNumberGlyphs(evidence.quote).matchAll(numericToken)]
    .filter(([token]) => token === printed).length === 1;
}

function yuan(value: string, unit: AmountBinding["unit"]) {
  try {
    return decimalText(parseMoney(value, unit));
  } catch {
    return undefined;
  }
}

function bindingFromObservation(observation: Observation, evidence: Evidence): AmountBinding | undefined {
  if (observation.status !== "known" || !observation.value || !matchesMeasurement(observation) ||
      evidence.caseId !== observation.caseId) return;
  const sourceText = printedToken(observation.sourceText);
  if (!sourceText || !containsAmount(evidence, sourceText)) return;
  const result = amountBinding.safeParse({
    ...observation, sourceText, adjustmentBasis: observation.adjustmentBasis ?? "as-reported",
    rounding: observation.rounding ?? "unspecified",
  });
  if (!result.success) return;
  const sourceValue = yuan(sourceText.replaceAll(",", ""), result.data.unit);
  if (sourceValue === undefined || sourceValue !== yuan(observation.value, result.data.unit)) return;
  return result.data;
}

export function attachAmountBinding(evidence: Evidence, observation: Observation): Evidence {
  const binding = bindingFromObservation(observation, evidence);
  if (!binding) throw new KnowledgeError("无法把识别出的金额绑定到披露数值。", 422);
  const attributes = evidence.attributes;
  const existing = attributes && typeof attributes === "object" && !Array.isArray(attributes) ? attributes : {};
  const contextEvidenceIds = observation.evidenceIds.filter(id => id !== evidence.id);
  return { ...evidence, attributes: { ...existing, financeAmount: { ...binding, contextEvidenceIds } } };
}

export function createCandidateValidator(corpus: Pick<Corpus, "evidence" | "observations">) {
  const evidenceById = new Map(corpus.evidence.map((evidence) => [evidence.id, evidence]));
  const curated = new Map<string, AmountBinding[]>();
  for (const observation of corpus.observations) {
    for (const id of observation.evidenceIds) {
      const evidence = evidenceById.get(id);
      const binding = evidence && bindingFromObservation(observation, evidence);
      if (!binding) continue;
      const existing = curated.get(id) ?? [];
      existing.push(binding);
      curated.set(id, existing);
    }
  }

  return (observation: Observation, context: CandidateEvidenceContext<Observation>) => {
    if (context.evidence.some(({ document }) => document.publishedAt > observation.effectiveAt)) {
      throw new KnowledgeError("观测生效日期须在引用披露发布当日或之后。", 422);
    }
    if (observation.status !== "known") {
      if (context.superseded?.status === "known") {
        throw new KnowledgeError("已采用金额的修订须提供经过核对的新金额。", 422);
      }
      return;
    }
    const cited = context.evidence.find(({ evidence }) => evidence.id === context.valueEvidenceId)?.evidence;
    const printed = printedToken(observation.sourceText);
    if (!cited || !printed || !containsAmount(cited, printed)) {
      throw new KnowledgeError("金额原文须与所选证据中唯一对应的数值一致。", 422);
    }
    const source = readAmountBinding(cited);
    const facts = [...(curated.get(cited.id) ?? [])];
    if (source) {
      if (!source.contextEvidenceIds.every(id => context.evidence.some(({ evidence }) =>
        evidence.id === id && evidence.documentId === cited.documentId))) {
        throw new KnowledgeError("请同时引用金额格、列头、单位和期间证据。", 422);
      }
      facts.push(source);
    }
    const binding = facts.find((source) => source.caseId === observation.caseId && source.metric === observation.metric &&
      source.measurement === observation.measurement && source.period === observation.period && source.scope === observation.scope &&
      source.currency === observation.currency && source.unit === observation.unit && source.sourceText === printed &&
      source.adjustmentBasis === (observation.adjustmentBasis ?? "as-reported") &&
      source.rounding === (observation.rounding ?? "unspecified"));
    if (!binding) {
      throw new KnowledgeError("所选证据须绑定同一指标、期间、报表范围、计量口径和单位。", 422);
    }
    if (!observation.value || yuan(observation.value, binding.unit) !== yuan(printed.replaceAll(",", ""), binding.unit)) {
      throw new KnowledgeError("录入金额须按原件单位与证据中的金额一致。", 422);
    }
  };
}
