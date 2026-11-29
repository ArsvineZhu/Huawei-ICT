import type { Measurement, Metric, Observation } from "../contracts";
import { decimalText, parseMoney, reportedInterval, reportingScale } from "./decimal";

export const metricLabels: Record<Metric, string> = {
  P: "合并利润总额",
  S_nr: "计入非经常性损益并影响当期利润的政府补助",
  C: "当期内部研发资本化",
  A: "合并范围内全部自行研发无形资产计入当期损益的摊销",
  S_pl: "影响当期损益的政府补助",
  R: "合并营业收入",
  E: "当期费用化研发投入",
};

const measurements: Record<Metric, Measurement> = {
  P: "consolidated-profit-before-tax",
  S_nr: "nonrecurring-grants-before-tax",
  S_pl: "grants-in-profit-or-loss",
  C: "internal-development-additions",
  A: "internal-amortization-in-profit-or-loss",
  R: "consolidated-revenue",
  E: "expensed-rd-investment",
};

export function matchesMeasurement(row: Pick<Observation, "metric" | "measurement">): boolean {
  return row.measurement === measurements[row.metric];
}

export function knownCandidate(row: Observation) {
  if (row.status !== "known" || !row.value || !row.unit || row.currency !== "CNY" ||
    !row.evidenceIds.length || !matchesMeasurement(row)) return undefined;
  try {
    const yuan = decimalText(parseMoney(row.value, row.unit));
    const precision = reportingScale(row.value, row.unit);
    return { yuan, precision, interval: reportedInterval(yuan, precision, row.rounding), row };
  } catch {
    return undefined;
  }
}
