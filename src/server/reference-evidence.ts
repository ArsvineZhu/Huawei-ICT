import type { ApplicationSettings } from "@themelios/application";
import { jsonSchema } from "@themelios/core";
import type { openKnowledge } from "@nous/knowledge";
import figureData from "../../data/reviewed-figure-evidence.json";
import referenceStandards from "../../data/reference-standards.json";
import type { Evidence, Observation } from "../contracts";

type Knowledge = ReturnType<typeof openKnowledge<ApplicationSettings, Observation>>;
type FigureRegion = Omit<Evidence, "region" | "granularity" | "attributes"> & { region: number[]; attributes: unknown };

function figureRegion({ region, attributes, ...evidence }: FigureRegion): Evidence {
  const [left, top, right, bottom] = region;
  return { ...evidence, region: [left, top, right, bottom], granularity: "region", attributes: jsonSchema.parse(attributes) };
}

export async function registerReviewedFigure(knowledge: Pick<Knowledge, "registerParse">) {
  await knowledge.registerParse({
    documentId: "yonyou-inquiry-2023",
    parserId: "reviewed-figure-and-caption",
    pageCount: 46,
    evidence: figureData.map(figureRegion),
  });
  const figureRecognition = Bun.file(new URL("../../data/recognized-figure-evidence.json", import.meta.url));
  if (await figureRecognition.exists()) {
    const bytes = await figureRecognition.bytes();
    const data: { pageCount: number; evidence: FigureRegion[] } = JSON.parse(new TextDecoder().decode(bytes));
    await knowledge.registerParse({
      documentId: "yonyou-inquiry-2023",
      parserId: "figure-ocr",
      pageCount: data.pageCount,
      bytes,
      evidence: data.evidence.map(figureRegion),
    });
  }
}

export function standardsForMetrics(metrics: readonly string[], asOf: string) {
  const active = new Set(metrics);
  return referenceStandards.filter(rule => rule.effectiveFrom <= asOf && rule.metrics.some(metric => active.has(metric)));
}

type Graph = ReturnType<Knowledge["graph"]>;

export function addReferenceStandards(graph: Graph) {
  const concepts = new Set(graph.nodes.filter(node => node.type === "concept").map(node => node.id));
  const standards = standardsForMetrics([...concepts].map(id => id.slice("concept:".length)), graph.asOf);
  return {
    ...graph,
    nodes: [...graph.nodes, ...standards.map(rule => ({ id: rule.id, type: "standard", label: `${rule.title} ${rule.locator}`, summary: rule.summary, url: rule.url }))],
    edges: [...graph.edges, ...standards.flatMap(rule => rule.metrics.filter(metric => concepts.has(`concept:${metric}`)).map(metric => ({
      id: `${rule.id}:criterion:${metric}`, source: rule.id, target: `concept:${metric}`, label: "适用条款", evidenceIds: [],
    })))],
  };
}
