import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { decimalText, parseMoney } from "../src/finance/decimal";
import { matchesMeasurement } from "../src/finance/indicators";
import { rankReview, selectEdits, selectionConfig, type EditKind, type EditOption, type ReviewStrategy } from "../src/finance/revision";
import type { Measurement } from "../src/contracts";
import { z } from "zod";

const metric = z.enum(["P", "S_nr", "S_pl", "C", "A"]);
const source = z.object({
  id: z.string(), issuer: z.string(), year: z.number().int(), publishedAt: z.iso.date(), url: z.url(),
  file: z.string(), sha256: z.hex().length(64), pages: z.number().int().positive(),
});
const locator = z.object({ sourceId: z.string(), page: z.number().int().positive(), caption: z.string().min(1) });
const normalizedValue = z.string().regex(/^-?\d+(\.\d+)?$/);
const kind = z.enum(["fact", "link", "mapping", "schema"]);
const candidate = z.object({
  id: z.string(), kind, role: z.string(), year: z.number().int(), scope: z.enum(["consolidated", "parent", "partial"]),
  value: normalizedValue, unit: z.enum(["元", "万元", "亿元"]), locators: z.array(locator).min(1),
});
const task = z.object({
  id: z.string(), issuer: z.string(), year: z.number().int(), asOf: z.iso.date(), metric,
  candidates: z.array(candidate),
});
const gold = z.object({
  taskId: z.string(), reviewer: z.string(), reason: z.string().min(1), locators: z.array(locator).min(1),
  response: z.discriminatedUnion("status", [
    z.object({ status: z.literal("adopt"), value: normalizedValue, kind: kind.optional() }),
    z.object({ status: z.literal("defer") }),
  ]),
});
const split = z.object({ issuer: z.string(), years: z.array(z.number().int()).min(1) });
const manifest = z.object({
  id: z.string(), dev: z.array(split), holdout: z.array(split), sources: z.array(source),
});
type Task = z.infer<typeof task>;
type Candidate = z.infer<typeof candidate>;
type Gold = z.infer<typeof gold>;
type Locator = z.infer<typeof locator>;

const config = {
  id: "revision-budget-2026-11-a",
  annotationBudgets: [0, 5, 10, 20],
  decisionBudgets: [0, 5, 10, 20],
  minuteBudgets: [10, 20, 40],
  annotationSeed: 648737,
  randomSeeds: [113, 727, 1741, 5189, 8219],
  resamplingSeed: 9749,
  resamples: 1000,
  annotationBoost: 0.6,
  queueTrainingBudget: 0,
  selector: selectionConfig,
} as const;

function rng(seed: number) {
  let state = seed >>> 0;
  return () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

function shuffle<T>(items: readonly T[], random: () => number) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

const dictionary: Record<Task["metric"], readonly string[]> = {
  P: ["利润总额", "税前利润", "净利润"],
  S_nr: ["计入当期损益的政府补助", "政府补助", "其他收益"],
  S_pl: ["计入当期损益的政府补助", "政府补助", "补助"],
  C: ["研发投入资本化", "内部开发支出", "资本化", "开发支出"],
  A: ["摊销", "无形资产", "累计摊销"],
};
const necessary = (code: Task["metric"]) => code !== "S_pl";
const caption = (value: string) => value.normalize("NFKC").replace(/\s+/g, "");
const possible = (row: Candidate) => decimalText(parseMoney(row.value, row.unit));
const signature = (question: Task, row: Candidate) =>
  [question.metric, ...row.locators.map(item => caption(item.caption)).sort()].join("\0");

function lexical(question: Task, row: Candidate, learned: ReadonlyMap<string, number>) {
  const aliases = dictionary[question.metric];
  const announced = row.locators.map(item => caption(item.caption));
  const match = aliases.findIndex(term => announced.some(name => name.includes(caption(term))));
  const signal = match < 0 ? 0 : 1 - match / aliases.length;
  return signal + config.annotationBoost * (learned.get(signature(question, row)) ?? 0);
}

function agreesOnLocation(a: Locator, b: Locator) {
  return a.sourceId === b.sourceId && a.page === b.page && caption(a.caption) === caption(b.caption);
}

function isCorrect(row: Candidate | undefined, label: Gold) {
  if (label.response.status === "defer") return !row;
  return row !== undefined && possible(row) === label.response.value &&
    (label.response.kind === undefined || row.kind === label.response.kind) &&
    label.locators.every(expected => row.locators.some(actual => agreesOnLocation(actual, expected)));
}

function train(examples: { question: Task; row: Candidate; accepted: boolean }[]) {
  const counts = new Map<string, [number, number]>();
  for (const { question, row, accepted } of examples) {
    const key = signature(question, row);
    const [balance, total] = counts.get(key) ?? [0, 0];
    counts.set(key, [balance + (accepted ? 1 : -1), total + 1]);
  }
  return new Map([...counts].map(([key, [balance, total]]) => [key, balance / total]));
}

function annotations(questions: Task[], labels: ReadonlyMap<string, Gold>) {
  const random = rng(config.annotationSeed);
  const issuers = [...new Set(questions.map(q => q.issuer))].sort();
  const groups = shuffle(issuers, random).map(issuer => shuffle(questions.filter(q => q.issuer === issuer).flatMap(question => {
    const label = labels.get(question.id)!;
    return question.candidates.map(row => ({ question, row, accepted: isCorrect(row, label) }));
  }), random));
  return Array.from({ length: Math.max(...groups.map(group => group.length), 0) }, (_, i) =>
    groups.flatMap(group => group[i] ? [group[i]] : [])).flat();
}

function predict(question: Task, learned: ReadonlyMap<string, number>, sources: ReadonlyMap<string, z.infer<typeof source>>,
  omitTableContext = false) {
  const order = [...question.candidates].sort((a, b) => lexical(question, b, learned) - lexical(question, a, learned) ||
    a.locators[0].page - b.locators[0].page || a.id.localeCompare(b.id));
  const options = order.map((row): EditOption => ({
    id: row.id, kind: row.kind, issues: [question.id],
    evidenceRefs: row.locators.map(item => item.sourceId + ":" + item.page),
    checks: {
      definition: !omitTableContext && matchesMeasurement({ metric: question.metric, measurement: row.role as Measurement }),
      locator: !omitTableContext && row.scope === "consolidated" && row.year === question.year && row.locators.every(item =>
        sources.get(item.sourceId)!.issuer === question.issuer && sources.get(item.sourceId)!.publishedAt <= question.asOf),
      independent: new Set(row.locators.map(item => sources.get(item.sourceId)!.sha256)).size > 1,
    },
    excludes: order.filter(other => other.id !== row.id).map(other => other.id),
  }));
  const selection = selectEdits([{ id: question.id, necessary: necessary(question.metric) }], options);
  return {
    exactDictionary: order.find(row => row.locators.some(item => dictionary[question.metric].includes(caption(item.caption)))),
    fixed: order[0],
    constraintsOnly: order.find(item => !(item.id in selection.blocked)),
    constrained: order.find(item => item.id === selection.best.ids[0]),
    scoreGap: selection.runnerUp ? selection.best.score - selection.runnerUp.score : undefined,
    blocked: selection.blocked,
  };
}

function tally(rows: { task: Task; label: Gold; answer?: Candidate }[]) {
  return {
    questions: rows.length,
    issuers: new Set(rows.map(({ task }) => task.issuer)).size,
    answerable: rows.filter(({ label }) => label.response.status === "adopt").length,
    assigned: rows.filter(({ answer }) => answer !== undefined).length,
    exactAndSupported: rows.filter(({ label, answer }) => isCorrect(answer, label)).length,
    unsupportedAdoptions: rows.filter(({ label, answer }) => answer !== undefined && !isCorrect(answer, label)).length,
    correctDefers: rows.filter(({ label, answer }) => answer === undefined && label.response.status === "defer").length,
  };
}

const [arg, output, ...flags] = Bun.argv.slice(2);
if (!arg || !output || flags.some(flag => flag !== "--fetch" && flag !== "--sensitivity")) {
  throw new Error("Usage: bun scripts/evaluate-revisions.ts INPUT_DIR RUN_DIR [--fetch] [--sensitivity]");
}
const inputDir = resolve(arg);
const outputDir = resolve(output);
const data = manifest.parse(await Bun.file(join(inputDir, "manifest.json")).json());
const questions = z.array(task).parse(await Bun.file(join(inputDir, "candidate-edits.json")).json());
const labels = z.array(gold).parse(await Bun.file(join(inputDir, "labels.json")).json());
const bySource = new Map(data.sources.map(file => [file.id, file]));
const byGold = new Map(labels.map(item => [item.taskId, item]));
const byQuestion = new Map(questions.map(item => [item.id, item]));
const devIssuers = new Map(data.dev.map(item => [item.issuer, item.years]));
const holdoutIssuers = new Map(data.holdout.map(item => [item.issuer, item.years]));
if ([...devIssuers.keys()].some(issuer => holdoutIssuers.has(issuer))) throw new Error("Issuer leakage across splits");
if (byQuestion.size !== questions.length || byGold.size !== labels.length || bySource.size !== data.sources.length ||
    byQuestion.size !== byGold.size || [...byQuestion.keys()].some(id => !byGold.has(id))) throw new Error("Invalid IDs or missing gold");
const splitFor = (issuer: string) => devIssuers.has(issuer) ? "dev" : holdoutIssuers.has(issuer) ? "holdout" : undefined;
const digests = new Map<string, string>();
for (const file of data.sources) {
  const path = join(inputDir, file.file);
  const original = Bun.file(path);
  const download = !(await original.exists()) && flags.includes("--fetch");
  const bytes = download ? await (async () => {
    const response = await fetch(file.url, { signal: AbortSignal.timeout(75_000) });
    if (!response.ok) throw new Error("Could not fetch " + file.id + ": HTTP " + response.status);
    return new Uint8Array(await response.arrayBuffer());
  })() : await original.bytes();
  if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== file.sha256) throw new Error("Source hash mismatch: " + file.id);
  if (download) {
    await mkdir(dirname(path), { recursive: true });
    await Bun.write(path, bytes);
  }
  const group = splitFor(file.issuer);
  if (!group) throw new Error("Out-of-split source " + file.id);
  const previous = digests.get(file.sha256);
  if (previous !== undefined && previous !== group) throw new Error("A source digest appears in both splits");
  digests.set(file.sha256, group);
}
function validateLocator(item: Locator, question: Task) {
  const file = bySource.get(item.sourceId);
  if (!file || splitFor(file.issuer) !== splitFor(question.issuer) || file.issuer !== question.issuer ||
      item.page > file.pages || file.publishedAt > question.asOf) throw new Error("Out-of-scope locator: " + question.id);
}
for (const question of questions) {
  if (!(devIssuers.get(question.issuer) ?? holdoutIssuers.get(question.issuer))?.includes(question.year)) {
    throw new Error("Out-of-split question " + question.id);
  }
  if (new Set(question.candidates.map(row => row.id)).size !== question.candidates.length) throw new Error("Repeated candidate " + question.id);
  for (const item of [...question.candidates.flatMap(row => row.locators), ...byGold.get(question.id)!.locators]) validateLocator(item, question);
}

const dev = questions.filter(issue => splitFor(issue.issuer) === "dev");
const holdout = questions.filter(issue => splitFor(issue.issuer) === "holdout");
if (!dev.length || !holdout.length) throw new Error("Both issuer splits need evaluated questions");
const examples = annotations(dev, byGold);
const predictions: unknown[] = [];
const errors: unknown[] = [];
const annotationRuns = config.annotationBudgets.map(budget => {
  const selected = examples.slice(0, budget);
  const learned = train(selected);
  const inSplit = (subset: Task[], method: "fixed" | "constrained") => {
    const rows = subset.map(task => ({ task, label: byGold.get(task.id)!, answer: predict(task, learned, bySource)[method] }));
    for (const row of rows) {
      const recorded = { split: splitFor(row.task.issuer), questionId: row.task.id, issuer: row.task.issuer, method,
        annotationBudget: budget, predicted: row.answer ?? { status: "defer" }, correct: isCorrect(row.answer, row.label) };
      predictions.push(recorded);
      if (!recorded.correct) errors.push({ ...recorded, expected: row.label });
    }
    return tally(rows);
  };
  return { requested: budget, used: selected.length, examples: selected.map(({ question, row }) => [question.id, row.id]),
    dev: { dictionary: inSplit(dev, "fixed"), constrained: inSplit(dev, "constrained") },
    holdout: { dictionary: inSplit(holdout, "fixed"), constrained: inSplit(holdout, "constrained") } };
});

const queueLearned = train(examples.slice(0, config.queueTrainingBudget));
const jsonLines = (rows: unknown[]) => rows.map(row => JSON.stringify(row) + "\n").join("");
if (flags.includes("--sensitivity")) {
  const checks = ["exactDictionary", "fixed", "constraintsOnly", "constrained"] as const;
  const sensitivityErrors: unknown[] = [];
  const tableReadouts = [false, true].map(omitted => {
    const scored = holdout.map(task => ({
      task, label: byGold.get(task.id)!, prediction: predict(task, queueLearned, bySource, omitted),
    }));
    const results = Object.fromEntries(checks.map(method => {
      const rows = scored.map(row => ({ ...row, answer: row.prediction[method] }));
      for (const row of rows) {
        if (!isCorrect(row.answer, row.label)) sensitivityErrors.push({
          omitted, method, task: row.task.id, prediction: row.answer ?? { status: "defer" }, expected: row.label,
        });
      }
      return [method, tally(rows)];
    }));
    return { omitted, results };
  });
  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    Bun.write(join(outputDir, "sensitivity.json"), JSON.stringify({
      sourceManifest: data.id, config, tableReadouts,
      perturbation: "Drop typed row role and column period/scope for every candidate in all four methods; keep original amount, short caption and physical locator. Use zero dev labels. No PDFs or primary scores modified.",
      methods: {
        exactDictionary: "Exact match of a normalized caption to a fixed seed alias; defer if no candidate matches.",
        fixed: "Nearest caption match in the shared pool, lexical rank without finance constraints.",
        constraintsOnly: "Use the first lexically ordered option passing all hard constraints; defer if none.",
        constrained: "Select the highest-scoring admissible edit plan with the live selector; defer if none.",
      },
    }, null, 2) + "\n"),
    Bun.write(join(outputDir, "sensitivity-errors.jsonl"), jsonLines(sensitivityErrors)),
  ]);
}
const rows = holdout.map(task => {
  const result = predict(task, queueLearned, bySource);
  const label = byGold.get(task.id)!;
  const oracle = label.response.status === "adopt" ? task.candidates.find(option => isCorrect(option, label)) : undefined;
  const key = task.issuer + ":" + task.year;
  return { task, label, oracle, ...result, work: {
    id: task.id, kind: result.fixed?.kind ?? "fact", createdAt: task.asOf, ready: task.candidates.length > 0,
    resultIds: necessary(task.metric) ? [key] : [],
    blockedInputs: necessary(task.metric) && !result.constrained ? [key + ":" + task.metric] : [],
    scoreGap: result.scoreGap,
  } };
});
const byWork = new Map(rows.map(row => [row.task.id, row]));
const initial = rows.map(row => ({ task: row.task, label: row.label, answer: row.fixed }));
const reviewEvents: unknown[] = [];
function replay(strategy: ReviewStrategy | "random", seed: number, budgets: { decisions?: number; seconds?: number }) {
  const remaining = rows.map(({ work }) => work).filter(work => work.ready);
  const random = rng(seed);
  const randomIds = strategy === "random" ? shuffle(remaining.map(item => item.id), random) : [];
  const coveredResults = new Set<string>();
  const decisions = new Map<string, Candidate | undefined>();
  let elapsed = 0;
  while (remaining.length && decisions.size < (budgets.decisions ?? Infinity)) {
    const ranked = rankReview(remaining.map(item => ({
      ...item, resultIds: item.resultIds.filter(id => !coveredResults.has(id)),
    })), {}, strategy === "random" ? "cost-impact" : strategy);
    const selected = (strategy === "random" ? randomIds.flatMap(id => ranked.filter(item => item.id === id)) : ranked)
      .find(item => elapsed + item.estimatedSeconds <= (budgets.seconds ?? Infinity));
    if (!selected) break;
    remaining.splice(remaining.findIndex(item => item.id === selected.id), 1);
    const row = byWork.get(selected.id)!;
    if (row.label.response.status === "defer" || row.oracle) decisions.set(row.task.id, row.oracle);
    else decisions.set(row.task.id, row.fixed);
    for (const id of selected.resultIds) coveredResults.add(id);
    elapsed += selected.estimatedSeconds;
    reviewEvents.push({ kind: "simulated", strategy, seed, budgets, elapsed, taskId: row.task.id,
      shown: row.fixed?.id ?? null, decision: decisions.get(row.task.id)?.id ?? "defer", estimate: selected.estimatedSeconds });
  }
  const resolved = initial.map(row => ({ ...row, answer: decisions.has(row.task.id) ? decisions.get(row.task.id) : row.answer }));
  const corrected = resolved.filter((row, i) => isCorrect(row.answer, row.label) && !isCorrect(initial[i].answer, row.label)).length;
  return { strategy, seed, ...budgets, used: decisions.size, elapsedEstimatedSeconds: elapsed, corrected,
    saturated: remaining.length === 0, estimatedSecondsPerCorrection: corrected ? elapsed / corrected : null, ...tally(resolved) };
}
const methods: ReviewStrategy[] = ["uncertainty", "impact", "cost-impact"];
const budgetSets = [...config.decisionBudgets.map(decisions => ({ decisions })),
  ...config.minuteBudgets.map(minutes => ({ seconds: 60 * minutes }))];
const reviewRuns = budgetSets.flatMap(budget => [
  ...methods.map(method => replay(method, 0, budget)),
  ...config.randomSeeds.map(seed => replay("random", seed, budget)),
]);
const perIssuer = [...new Set(holdout.map(row => row.issuer))].map(issuer => {
  const sample = rows.filter(row => row.task.issuer === issuer);
  const counts = Object.fromEntries((["fixed", "constrained"] as const).map(method =>
    [method, sample.filter(row => isCorrect(row[method], row.label)).length])) as Record<"fixed" | "constrained", number>;
  return { issuer, questions: sample.length, ...counts };
});
const bootstrap = rng(config.resamplingSeed);
const sampled = Array.from({ length: config.resamples }, () => {
  const sample = perIssuer.map(() => perIssuer[Math.floor(bootstrap() * perIssuer.length)]);
  return sample.reduce((sum, row) => sum + row.constrained - row.fixed, 0) /
    sample.reduce((sum, row) => sum + row.questions, 0);
}).sort((a, b) => a - b);
const report = {
  config, sourceManifest: data.id, split: { dev: data.dev, holdout: data.holdout }, perIssuer,
  documentCoverage: { planned: data.dev.concat(data.holdout).reduce((n, row) => n + row.years.length, 0),
    acquired: data.sources.map(row => ({ issuer: row.issuer, year: row.year, sha256: row.sha256, url: row.url })),
    scoredIssuerYears: [...new Set(questions.map(row => row.issuer + ":" + row.year))].sort() },
  candidateCoverage: { answerable: rows.filter(row => row.label.response.status === "adopt").length,
    withCorrectSupportedOption: rows.filter(row => !!row.oracle).length },
  annotationRuns, reviewRuns,
  pairedIssuerBootstrap: { comparison: "constrained-minus-dictionary", annotationBudget: config.queueTrainingBudget,
    issuerCount: perIssuer.length, interval: [sampled[Math.floor(sampled.length * 0.025)], sampled[Math.floor(sampled.length * 0.975)]] },
  assumptions: {
    labels: "Original disclosures read with physical-page locators. Reviewer classifications are source annotations; no human timing.",
    candidates: "Fixed pool of original-disclosure rows with coarse typed context; no model generated this pool.",
    costs: "After initial dictionary adoption, a recorded answer simulates each allowed review decision. Costs use fixed defaults; the document-level dependency set is modeled per issuer-year.",
  },
};
if (!flags.includes("--sensitivity")) {
  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    Bun.write(join(outputDir, "metrics.json"), JSON.stringify(report, null, 2) + "\n"),
    Bun.write(join(outputDir, "predictions.jsonl"), jsonLines(predictions)),
    Bun.write(join(outputDir, "errors.jsonl"), jsonLines(errors)),
    Bun.write(join(outputDir, "review-events.jsonl"), jsonLines(reviewEvents)),
  ]);
}
console.log(JSON.stringify({ id: data.id, dev: dev.length, holdout: holdout.length, coverage: report.candidateCoverage, outputDir }, null, 2));
