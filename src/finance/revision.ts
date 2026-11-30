export type EditKind = "fact" | "link" | "mapping" | "schema";

export interface RevisionIssue {
  id: string;
  necessary: boolean;
}

export interface EditOption {
  id: string;
  kind: EditKind;
  issues: readonly string[];
  evidenceRefs: readonly string[];
  checks: { definition: boolean; locator: boolean; independent: boolean };
  independentIssuers?: readonly string[];
  standards?: readonly string[];
  requires?: readonly string[];
  excludes?: readonly string[];
  constraintKeys?: readonly string[];
  blockedReasons?: readonly string[];
}

interface Plan { ids: string[]; resolved: string[]; score: number }

export const selectionConfig = Object.freeze({
  necessaryWeight: 3, otherWeight: 1, editPenalty: 0.5, schemaPenalty: 2,
  exactLimit: 12, beamWidth: 32,
  costs: Object.freeze({ fact: 30, link: 45, mapping: 90, schema: 120 }),
});

const unique = (ids: readonly string[]) => [...new Set(ids)].sort();
const comparePlans = (a: Plan, b: Plan) =>
  b.score - a.score || a.ids.length - b.ids.length || a.ids.join("\0").localeCompare(b.ids.join("\0"));

function connectedComponents(edits: EditOption[]) {
  const parent = new Map(edits.map(({ id }) => [id, id]));
  const owners = new Map<string, string>();
  function find(id: string): string {
    const next = parent.get(id)!;
    if (next === id) return id;
    const root = find(next);
    parent.set(id, root);
    return root;
  }
  for (const edit of edits) {
    const edges = [...edit.issues.map(id => "issue:" + id),
      ...(edit.constraintKeys ?? []).map(id => "constraint:" + id),
      ...[edit.id, ...(edit.requires ?? []), ...(edit.excludes ?? [])].map(id => "edit:" + id)];
    for (const key of edges) {
      const owner = owners.get(key);
      if (owner === undefined) owners.set(key, edit.id);
      else parent.set(find(edit.id), find(owner));
    }
  }
  const groups = new Map<string, EditOption[]>();
  for (const edit of edits) {
    const root = find(edit.id);
    const group = groups.get(root) ?? [];
    group.push(edit);
    groups.set(root, group);
  }
  return [...groups.values()];
}

export function selectEdits(issues: readonly RevisionIssue[], options: readonly EditOption[], config = selectionConfig) {
  const weights = new Map(issues.map(issue => [issue.id, issue.necessary ? config.necessaryWeight : config.otherWeight]));
  const byId = new Map(options.map(edit => [edit.id, edit]));
  if (byId.size !== options.length || weights.size !== issues.length) throw new Error("Repeated revision ID");
  const blocked: Record<string, string[]> = {};
  const ordered: EditOption[] = [];
  const visited = new Set<string>();
  const active = new Set<string>();

  function visit(edit: EditOption): boolean {
    if (visited.has(edit.id)) return !(edit.id in blocked);
    if (active.has(edit.id)) return false;
    active.add(edit.id);
    const reasons = [...(edit.blockedReasons ?? [])];
    if (!edit.evidenceRefs.length || !edit.checks.locator || !edit.checks.definition) reasons.push("missing-verified-evidence");
    if (edit.kind === "schema" && new Set(edit.independentIssuers ?? []).size < 2 &&
        !(edit.independentIssuers?.length && edit.standards?.length)) reasons.push("needs-independent-disclosures-or-standard");
    if (edit.issues.some(id => !weights.has(id))) reasons.push("unknown-issue");
    for (const dependency of unique(edit.requires ?? [])) {
      const required = byId.get(dependency);
      if (!required || !visit(required)) reasons.push("unavailable-prerequisite:" + dependency);
    }
    if (reasons.length) blocked[edit.id] = unique(reasons);
    else ordered.push(edit);
    active.delete(edit.id);
    visited.add(edit.id);
    return reasons.length === 0;
  }
  for (const edit of [...options].sort((a, b) => a.id.localeCompare(b.id))) visit(edit);

  function evaluate(edits: EditOption[]): Plan {
    const resolved = unique(edits.flatMap(edit => edit.issues));
    const score = resolved.reduce((total, id) => total + weights.get(id)!, 0) +
      edits.reduce((total, edit) => total + 0.5 * Number(edit.checks.definition) + 0.25 * Number(edit.checks.locator) +
        0.25 * Number(edit.checks.independent) - config.editPenalty - (edit.kind === "schema" ? config.schemaPenalty : 0), 0);
    return { ids: unique(edits.map(({ id }) => id)), resolved, score };
  }

  let method: "exact" | "beam" = "exact";
  const parts = connectedComponents(ordered).map((group) => {
    const beam = group.length > config.exactLimit;
    if (beam) method = "beam";
    let candidates: EditOption[][] = [[]];
    for (const edit of group) {
      const next = [...candidates];
      for (const existing of candidates) {
        if ((edit.requires ?? []).every(required => existing.some(entry => entry.id === required)) &&
          !existing.some(entry => edit.excludes?.includes(entry.id) || entry.excludes?.includes(edit.id))) {
          next.push([...existing, edit]);
        }
      }
      candidates = beam ? next.sort((a, b) => comparePlans(evaluate(a), evaluate(b))).slice(0, config.beamWidth) : next;
    }
    const plans = candidates.flatMap((edits) => {
      const plan = evaluate(edits);
      const minimal = edits.every(edit => edits.some(other => other.requires?.includes(edit.id)) ||
        edit.issues.some(issue => edits.every(other => other.id === edit.id || !other.issues.includes(issue))));
      return minimal ? [plan] : [];
    });
    return [...plans, evaluate([])].sort(comparePlans).filter((plan, index, rows) =>
      index === 0 || plan.ids.join("\0") !== rows[index - 1].ids.join("\0")).slice(0, 2);
  });
  const merge = (plans: Plan[]): Plan => ({
    ids: unique(plans.flatMap(({ ids }) => ids)), resolved: unique(plans.flatMap(({ resolved }) => resolved)),
    score: plans.reduce((sum, { score }) => sum + score, 0),
  });
  const best = merge(parts.map(([plan]) => plan));
  const runnerUp = parts.flatMap(([, alternative], index) =>
    alternative ? [merge(parts.map(([plan], position) => index === position ? alternative : plan))] : []).sort(comparePlans)[0];
  return { best, runnerUp, method, blocked };
}

export interface ReviewWork {
  id: string;
  kind: EditKind;
  createdAt: string;
  ready: boolean;
  resultIds: readonly string[];
  blockedInputs: readonly string[];
  scoreGap?: number;
}

export type ReviewStrategy = "cost-impact" | "impact" | "uncertainty";

export function rankReview(items: readonly ReviewWork[], observedCosts: Partial<Record<EditKind, number>> = {},
  strategy: ReviewStrategy = "cost-impact") {
  return items.map((item) => {
    const impactCount = new Set(item.resultIds).size;
    const blockedInputs = unique(item.blockedInputs);
    const uncertainty = item.scoreGap === undefined ? 0 : 1 / (1 + Math.max(0, item.scoreGap));
    const estimatedSeconds = Math.max(30, observedCosts[item.kind] ?? selectionConfig.costs[item.kind]);
    const impact = 1 + Math.min(impactCount, 10) + 2 * blockedInputs.length;
    const priority = strategy === "impact" ? impact : strategy === "uncertainty" ? uncertainty
      : impact * (1 + uncertainty) / estimatedSeconds;
    return { ...item, blockedInputs, impactCount, uncertainty, estimatedSeconds, priority };
  }).sort((a, b) => Number(b.ready) - Number(a.ready) || b.priority - a.priority ||
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
