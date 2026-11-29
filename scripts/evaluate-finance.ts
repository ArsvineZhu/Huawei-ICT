import { writeFile } from "node:fs/promises";
import { assessMappings, compare, review, type ReviewItem } from "../src/finance";
import { decimalText, parseMoney } from "../src/finance/decimal";
import corpusJson from "../data/corpus.json";
import type { Corpus, Measurement, Metric, Observation } from "../src/contracts";

const corpus = corpusJson as Corpus;
const publicLabels: Array<{
  id: string; caseId: string; asOf: string; metric: Metric; gold: { status: string; value?: string };
  lexicalOrder: string[]; labelEvidence: string[];
}> = [
  { id: "yonyou-profit", caseId: "yonyou-2023", asOf: "2024-03-30", metric: "P",
    gold: { status: "known", value: "-910002991" }, lexicalOrder: ["y-P"], labelEvidence: ["y-p", "y-p-headers"] },
  { id: "yonyou-nonrecurring-grant", caseId: "yonyou-2023", asOf: "2024-03-30", metric: "S_nr",
    gold: { status: "known", value: "133671722" }, lexicalOrder: ["y-Spl", "y-Snr"], labelEvidence: ["y-nr", "y-grants"] },
  { id: "yonyou-grants-in-profit-or-loss", caseId: "yonyou-2023", asOf: "2024-03-30", metric: "S_pl",
    gold: { status: "known", value: "393109808" }, lexicalOrder: ["y-Snr", "y-Spl"], labelEvidence: ["y-nr", "y-grants"] },
  { id: "yonyou-research-additions", caseId: "yonyou-2023", asOf: "2024-03-30", metric: "C",
    gold: { status: "known", value: "1610305306" }, lexicalOrder: ["y-C"], labelEvidence: ["y-c", "y-c-detail"] },
  { id: "yonyou-amortization-before-response", caseId: "yonyou-2023", asOf: "2024-03-30", metric: "A",
    gold: { status: "missing" }, lexicalOrder: ["y-A-annual", "y-A-transfer"], labelEvidence: ["y-a-mixed", "y-a-transfer"] },
  { id: "yonyou-amortization-after-response", caseId: "yonyou-2023", asOf: "2024-07-11", metric: "A",
    gold: { status: "partial" }, lexicalOrder: ["y-A-q", "y-A-transfer", "y-A-annual"], labelEvidence: ["y-a-q", "y-a-mixed"] },
  { id: "king-friend-capitalization", caseId: "king-friend-2023", asOf: "2024-06-22", metric: "C",
    gold: { status: "known", value: "218347192.61" }, lexicalOrder: ["k-C-broad", "k-C", "k-C-reply"], labelEvidence: ["k-c", "k-c-broad", "k-c-reply"] },
  { id: "king-friend-amortization", caseId: "king-friend-2023", asOf: "2024-06-22", metric: "A",
    gold: { status: "missing" }, lexicalOrder: ["k-A"], labelEvidence: ["k-a-mixed", "k-a-transfer"] },
];

function simplified({ status, value }: Pick<ReviewItem, "status" | "value">) {
  return value === undefined ? { status } : { status, value };
}

const rows = new Map(corpus.observations.map((row) => [row.id, row]));
const publicResults = publicLabels.map((label) => {
  const input = label.lexicalOrder.map((id) => rows.get(id)!);
  const first = input[0]!;
  const lexical = first.value && first.unit
    ? { status: "known", value: decimalText(parseMoney(first.value, first.unit)) } : { status: "missing" };
  const result = review(label, input);
  const constrained = simplified(result.items.find((item) => item.metric === label.metric)!);
  return { ...label, lexical, constrained };
});

function summary(method: "lexical" | "constrained") {
  const correct = (result: (typeof publicResults)[number]) =>
    result[method].status === result.gold.status &&
    ("value" in result[method] ? result[method].value : undefined) === result.gold.value;
  const answerable = publicResults.filter(({ gold }) => gold.status === "known");
  const answered = publicResults.filter((row) => row[method].status === "known");
  return {
    exact: publicResults.filter(correct).length,
    evaluated: publicResults.length,
    answerable: answerable.length,
    answered: answered.length,
    correctAnswered: answered.filter(correct).length,
    unsupportedAnswers: answered.filter(({ gold }) => gold.status !== "known").length,
  };
}

const fixtureCase = "synthetic-2023";
const date = "2024-08-01";
const fixtureMeasurements: Record<Metric, Measurement> = {
  P: "consolidated-profit-before-tax",
  S_nr: "nonrecurring-grants-before-tax",
  S_pl: "grants-in-profit-or-loss",
  C: "internal-development-additions",
  A: "internal-amortization-in-profit-or-loss",
  R: "consolidated-revenue",
  E: "expensed-rd-investment",
};
const fixture = (metric: Metric, value: string, extra: Partial<Observation> = {}): Observation => ({
  id: `synthetic-${metric}`, caseId: fixtureCase, metric, value, status: "known", unit: "万元",
  currency: "CNY", scope: "合并", period: "2023", effectiveAt: date, evidenceIds: [`synthetic-${metric}`],
  measurement: fixtureMeasurements[metric], reason: "手制金额", ...extra,
});
const p = fixture("P", "100");
const s = fixture("S_nr", "10");
const spl = fixture("S_pl", "15");
const c = fixture("C", "20");
const a = fixture("A", "5");
const inspect = (...rows: Observation[]) => review({ caseId: fixtureCase, asOf: date }, rows);
const full = inspect(p, s, c, a, spl);
const absent = inspect(p, s, c);
const correction = fixture("P", "80", { id: "synthetic-P-correction", effectiveAt: "2024-08-02", supersedes: p.id });
const replay = review({ caseId: fixtureCase, asOf: "2024-08-02" }, [p, s, c, a, correction]);
const rivalry = fixture("C", "21", { id: "synthetic-C-rival" });
const coarse = fixture("C", "20", { id: "synthetic-C-coarse", rounding: "nearest" });
const detailed = fixture("C", "200001.25", { id: "synthetic-C-precise", unit: "元" });
const beforeY = review({ caseId: "yonyou-2023", asOf: "2024-07-10" }, corpus.observations);
const afterY = review({ caseId: "yonyou-2023", asOf: "2024-07-11" }, corpus.observations);
const beforeK = review({ caseId: "king-friend-2023", asOf: "2024-06-21" }, corpus.observations);
const afterK = review({ caseId: "king-friend-2023", asOf: "2024-06-22" }, corpus.observations);
const beforeAsic = review({ caseId: "asic-2019", asOf: "2021-04-28" }, corpus.observations);
const afterAsic = review({ caseId: "asic-2019", asOf: "2021-09-06" }, corpus.observations);
const checks = [
  { id: "exact-decimal-formula", passed: full.adjustedProfit === "750000" && full.alternateSubsidy?.adjustedProfit === "700000" },
  { id: "separate-contributions", passed: full.contributions.subsidy === "-100000" && full.contributions.research === "-150000" },
  { id: "missing-amortization", passed: absent.adjustedProfit === undefined && absent.knownSubtotal === "700000" &&
    absent.remainingTerms.join() === "+ A" },
  { id: "blank-is-not-zero", passed: inspect(p, s, c, fixture("A", "", { status: "missing" })).adjustedProfit === undefined },
  { id: "explicit-capitalization-zero", passed: inspect(p, s, fixture("C", "0.00"), a).adjustedProfit === "950000" },
  { id: "period-scope-currency-constraints", passed:
    [fixture("A", "5", { period: "2022" }), fixture("A", "5", { scope: "母公司" }),
      fixture("A", "5", { currency: undefined })].every((row) => inspect(p, s, c, row).adjustedProfit === undefined) },
  { id: "separate-restated-and-original-bases", passed: inspect(p, s, c, a, {
    ...p, id: "synthetic-P-restated", adjustmentBasis: "restated", value: "80", supersedes: p.id,
  }).adjustedProfit === undefined },
  { id: "compatible-rounding", passed: inspect(p, s, coarse, detailed, a).adjustedProfit === "749998.75" },
  { id: "conflicting-amounts", passed: inspect(p, s, c, rivalry, a).conflicts.some((row) => row.metric === "C") },
  { id: "exclude-transfer", passed: inspect(p, s, c, fixture("A", "5", {
    measurement: "intangible-transfers",
  })).adjustedProfit === undefined },
  { id: "unknown-measurement-stays-unavailable", passed: inspect(p, s, c, fixture("A", "5", {
    measurement: undefined,
  })).items.find(({ metric }) => metric === "A")?.status === "missing" },
  { id: "date-and-explicit-correction", passed: inspect(p, s, c, a, correction).adjustedProfit === "750000" &&
    replay.adjustedProfit === "550000" && compare(full, replay).delta === "-200000" },
  { id: "big-decimal-and-negative-profit", passed: inspect(fixture("P", "-9007199254740992.01", { unit: "元" }), s, c, a)
    .adjustedProfit === "-9007199254990992.01" },
];

function replayCheck(before: ReturnType<typeof review>, after: ReturnType<typeof review>, metric: Metric, beforeStatus: string, afterStatus: string, evidenceId: string) {
  const change = compare(before, after);
  return {
    caseId: change.caseId,
    earlierAsOf: change.previousAsOf,
    laterAsOf: change.asOf,
    metric,
    expectedEarlierStatus: beforeStatus,
    expectedLaterStatus: afterStatus,
    expectedNewEvidence: evidenceId,
    subtotalDelta: change.subtotalDelta,
    passed: change.affected && change.subtotalDelta === "0" && change.addedEvidenceIds.includes(evidenceId) &&
      change.changes.some((row) => row.metric === metric && row.before.status === beforeStatus && row.after.status === afterStatus),
  };
}

const publicReplays = [
  replayCheck(beforeY, afterY, "A", "missing", "partial", "y-a-q"),
  replayCheck(beforeK, afterK, "C", "known", "known", "k-c-reply"),
  replayCheck(beforeAsic, afterAsic, "C", "missing", "partial", "asic-2019-adjustment-rd"),
];

const mappingLabels: Record<string, string> = {
  "king-c-cooperation": "reject",
  "king-c-internal": "accept",
  "yonyou-a-coverage": "request-evidence",
};
const mappingResults = assessMappings(corpus.proposals ?? [], corpus.observations, "2024-07-11").map((mapping) => ({
  id: mapping.id,
  expected: mappingLabels[mapping.id],
  selected: mapping.options[0]?.decision,
  alternatives: mapping.options,
}));

const output = {
  publicFieldTrial: {
    title: "公开材料字段核对",
    scope: "两家发行人、八个字段—时点组合。以手工排序模拟近词匹配，候选来自同一批人工标注的公开披露，人工标签与系统取数共用原件。该试验是已知案例上的机制演示。",
    baseline: "取既定近词顺序的首条数字，按其披露单位换算。",
    constrained: "先按选定日期、合并范围、期间、计量口径和采用状态筛选，再换算。",
    results: { lexical: summary("lexical"), constrained: summary("constrained") },
    rows: publicResults,
  },
  publicMappingTrial: {
    scope: "三条手工提出并标注的公开材料映射候选，与字段试验使用同一批披露。",
    evaluated: mappingResults.length,
    correct: mappingResults.filter(({ selected, expected }) => selected === expected).length,
    rows: mappingResults,
  },
  publicDisclosureReplay: {
    scope: "按实际披露日期回放三家公司案例。每组预先指定输入状态、应新增的证据和已知小计变动。",
    evaluated: publicReplays.length,
    passed: publicReplays.filter(({ passed }) => passed).length,
    rows: publicReplays,
  },
  syntheticRegressions: {
    scope: "人工构造的回归输入，独立于公开材料试验。",
    passed: checks.filter(({ passed }) => passed).length,
    evaluated: checks.length,
    rows: checks,
  },
};
const json = JSON.stringify(output, null, 2) + "\n";
if (process.argv.includes("--write")) await writeFile(new URL("../data/evaluation.json", import.meta.url), json);
console.log(json.trim());
if ([...checks, ...publicReplays].some(({ passed }) => !passed)) process.exitCode = 1;
