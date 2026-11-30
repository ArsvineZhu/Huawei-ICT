import { expect, test } from "bun:test";
import { rankReview, selectEdits, type EditOption } from "./revision";

const option = (id: string, extra: Partial<EditOption> = {}): EditOption => ({
  id, kind: "mapping", issues: ["C"], evidenceRefs: ["original"], checks: { definition: true, locator: true, independent: true },
  ...extra,
});

test("ranks supported minimal edits and defers when the constraints fail", () => {
  const issues = [{ id: "C", necessary: true }];
  const result = selectEdits(issues, [
    option("scoped"), option("schema", { kind: "schema", independentIssuers: ["issuer"], standards: ["standard"], excludes: ["scoped"] }),
    option("no-evidence", { evidenceRefs: [] }), option("surplus", { issues: [] }),
  ]);
  expect(result.best).toEqual({ ids: ["scoped"], resolved: ["C"], score: 3.5 });
  expect(result.runnerUp?.ids).toEqual(["schema"]);
  expect(result.blocked["no-evidence"]).toBeDefined();
  expect(selectEdits(issues, [option("weak", { kind: "schema" })]).best.ids).toEqual([]);
});

test("pays once for a prerequisite shared by resolved issues", () => {
  const result = selectEdits([{ id: "C", necessary: true }, { id: "P", necessary: true }], [
    option("parent", { issues: [] }),
    option("C", { requires: ["parent"] }),
    option("P", { issues: ["P"], requires: ["parent"] }),
  ]);
  expect(result.best).toEqual({ ids: ["C", "P", "parent"], resolved: ["C", "P"], score: 7.5 });
});

test("uses real distinct results, blocked inputs, uncertainty and estimated time", () => {
  const common = { kind: "mapping" as const, createdAt: "2025-01-01", ready: true };
  const [high, low] = rankReview([
    { ...common, id: "low", kind: "fact", resultIds: [], blockedInputs: [], scoreGap: 0 },
    { ...common, id: "high", resultIds: ["1", "2", "3", "4", "1"], blockedInputs: ["C", "C"], scoreGap: 0 },
  ], { mapping: 60 });
  expect(high?.id).toBe("high");
  expect(high?.priority).toBe(14 / 60);
  expect(low?.estimatedSeconds).toBe(30);
});
