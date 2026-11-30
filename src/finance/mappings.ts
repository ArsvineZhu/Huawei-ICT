import type { MappingProposal, Metric, Observation } from "../contracts";
import { intersectReported } from "./decimal";
import { knownCandidate, matchesMeasurement } from "./indicators";
import { selectEdits } from "./revision";

const closeMeasures = {
  C: new Set(["broad-capitalized-rd", "refundable-research-payments", "intangible-transfers"]),
  A: new Set(["cumulative-project-amortization", "mixed-intangible-amortization", "intangible-transfers", "disclosure-gap"]),
};

function testsFor(proposal: MappingProposal, observations: Observation[]) {
  const candidates = observations.filter((row) => row.caseId === proposal.caseId &&
    proposal.affectedObservationIds?.includes(row.id));
  const affectedMetrics = [...new Set(candidates.map((row) => row.metric))];
  const measurements = [...new Set(candidates.flatMap((row) => row.measurement ? [row.measurement] : []))];
  const metric = proposal.concept as Metric;
  const sameConcept = candidates.filter((row) => row.metric === metric);
  const compatible = sameConcept.flatMap((row) => {
    const entry = matchesMeasurement(row) ? knownCandidate(row) : undefined;
    return entry ? [entry] : [];
  });
  const accessibleEvidence = new Set(candidates.flatMap((row) => row.evidenceIds));
  const hasEvidence = proposal.evidenceIds.some((id) => accessibleEvidence.has(id));
  const close = metric === "A" || metric === "C" ? closeMeasures[metric] : undefined;
  const counterexamples = candidates.filter((row) => row.measurement && close?.has(row.measurement));
  return { candidates, affectedMetrics, measurements, compatible, hasEvidence, counterexamples };
}

export function assessMappings(proposals: MappingProposal[], observations: Observation[], asOf: string) {
  const cutoff = asOf.slice(0, 10);
  const visible = observations.filter((row) => row.effectiveAt.slice(0, 10) <= cutoff);
  return proposals.filter((proposal) => !proposal.createdAt || proposal.createdAt.slice(0, 10) <= cutoff).map((proposal) => {
    const { candidates, affectedMetrics, measurements, compatible, hasEvidence, counterexamples } = testsFor(proposal, visible);
    const reviewOptions = [{
      decision: "request-evidence" as const,
      score: compatible.length ? 0.5 : 2,
      reason: "保留现有取数，等待补足当期和完整范围的证据。",
    }];
    const options: { decision: "accept" | "reject" | "request-evidence"; score: number; reason: string }[] = [...reviewOptions];
    const correctScope = compatible.length > 0 && candidates.length === compatible.length && !counterexamples.length &&
      new Set(compatible.map(({ row }) => [row.scope, row.period, row.adjustmentBasis ?? "as-reported"].join("|"))).size === 1 &&
      !!intersectReported(compatible.map(({ interval }) => interval));
    const choice = selectEdits([{ id: proposal.id, necessary: true }], [{
      id: proposal.id, kind: "mapping", issues: [proposal.id], evidenceRefs: proposal.evidenceIds,
      checks: { definition: correctScope, locator: hasEvidence, independent: false },
    }]);
    if (choice.best.ids.includes(proposal.id)) {
      options.push({
        decision: "accept", score: choice.best.score,
        reason: "同一期间和合并范围下可回查金额，候选的计量属性满足该指标。",
      });
    }
    if (hasEvidence && counterexamples.length) {
      options.push({
        decision: "reject", score: compatible.length ? 3.5 : 1.5,
        reason: "候选中的合计包含近似口径。直接映射会混入合作款、滚动表转出或累计摊销。",
      });
    }
    options.sort((a, b) => b.score - a.score || a.decision.localeCompare(b.decision));
    return {
      id: proposal.id,
      caseId: proposal.caseId,
      affectedObservationIds: candidates.map((row) => row.id),
      affectedMetrics,
      measurements,
      admissible: options.some((option) => option.decision === "accept"),
      options: options.slice(0, 2),
    };
  });
}
