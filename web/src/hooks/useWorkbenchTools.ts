import { useEffect, useRef } from "react";
import { useWebMCP } from "use-webmcp-tool";
import { api, errorMessage } from "../lib/api";
import { resultSummary } from "../lib/format";
import { removeWebMcpMirror, upsertWebMcpMirror } from "../lib/webmcp";
import type { CaseInfo, ViewId, WorkbenchResponse } from "../types/api";

interface UseWorkbenchToolsParams {
  view: ViewId;
  agentMode: boolean;
  cases: CaseInfo[];
  data: WorkbenchResponse | null;
  onNavigate: (update: { view?: ViewId; caseId?: string; asOf?: string; agentMode?: boolean }) => void;
  onOpenEvidence: (evidenceId: string) => void;
  onSaveDraft: () => Promise<{ id?: string; error?: string }>;
}

const VALID_VIEWS: ViewId[] = ["overview", "compare", "graph", "reviews", "agent"];

function useMirroredWebMcpTool<TArgs extends Record<string, unknown>>(config: {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    consequentialHint?: boolean;
    untrustedContentHint?: boolean;
  };
  enabled?: boolean;
  execute: (args: TArgs, context: { signal: AbortSignal }) => Promise<unknown> | unknown;
}) {
  const executeRef = useRef(config.execute);
  executeRef.current = config.execute;

  const { supported, registered } = useWebMCP({
    name: config.name,
    description: config.description,
    inputSchema: config.inputSchema as never,
    annotations: config.annotations,
    enabled: config.enabled ?? true,
    execute: (args: TArgs, ctx: { signal: AbortSignal }) => executeRef.current(args, ctx),
  });

  useEffect(() => {
    if (config.enabled === false) {
      removeWebMcpMirror(config.name);
      return;
    }
    upsertWebMcpMirror({
      name: config.name,
      description: config.description,
      inputSchema: config.inputSchema,
      annotations: config.annotations,
      supported,
      registered,
      execute: (args, ctx) => executeRef.current(args as TArgs, ctx),
    });
    return () => removeWebMcpMirror(config.name);
  }, [config.name, config.description, config.enabled, supported, registered]);
}

export function useWorkbenchTools({
  view,
  agentMode,
  cases,
  data,
  onNavigate,
  onOpenEvidence,
  onSaveDraft,
}: UseWorkbenchToolsParams): void {
  useMirroredWebMcpTool({
    name: "mingzheng_get_workbench_state",
    description:
      "Read the current financial disclosure review state, profit scenario figures, missing metrics, pending review queue, and saved draft count.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    execute() {
      if (!data) return { error: "Workbench data is still loading." };
      const summary = resultSummary(data.result);
      return {
        view,
        agentMode,
        case: data.case,
        asOf: data.asOf,
        at: data.at,
        priorAsOf: data.priorAsOf,
        summary,
        formula: "P* = P - S_nr - C + A",
        items: data.result.items.map((item) => ({
          metric: item.metric,
          status: item.status,
          value: item.value ?? null,
          unit: item.unit ?? null,
          evidenceIds: item.evidenceIds,
          reason: item.reason,
        })),
        missing: data.result.missing,
        reviewQueue: data.reviewQueue,
        savedCount: data.savedCount ?? 0,
      };
    },
  });

  useMirroredWebMcpTool<{ view?: string; caseId?: string; asOf?: string; agentMode?: boolean }>({
    name: "mingzheng_select_scope",
    description: "Switch the active workspace view, company case, knowledge cutoff date, or Agent Mode.",
    inputSchema: {
      type: "object",
      properties: {
        view: { type: "string", enum: VALID_VIEWS, description: "Target workbench section." },
        caseId: { type: "string", description: "Case identifier such as yonyou-2023 or king-friend-2023." },
        asOf: { type: "string", description: "ISO disclosure cutoff date (YYYY-MM-DD)." },
        agentMode: { type: "boolean", description: "Enable or disable low-noise Agent Mode." },
      },
    },
    annotations: { readOnlyHint: false },
    execute(args) {
      if (args.view && !VALID_VIEWS.includes(args.view as ViewId)) {
        return { error: `Invalid view "${args.view}".`, availableViews: VALID_VIEWS };
      }
      if (args.caseId && !cases.some((c) => c.id === args.caseId)) {
        return {
          error: `Unknown caseId "${args.caseId}".`,
          availableCases: cases.map((c) => ({ id: c.id, company: c.company, period: c.period })),
        };
      }
      if (args.asOf && !/^\d{4}-\d{2}-\d{2}$/.test(args.asOf)) {
        return { error: "Cutoff date asOf must follow YYYY-MM-DD." };
      }
      onNavigate({
        ...(args.view ? { view: args.view as ViewId } : {}),
        ...(args.caseId ? { caseId: args.caseId } : {}),
        ...(args.asOf ? { asOf: args.asOf } : {}),
        ...(typeof args.agentMode === "boolean" ? { agentMode: args.agentMode } : {}),
      });
      return { ok: true, applied: args };
    },
  });

  useMirroredWebMcpTool<{ query?: string }>({
    name: "mingzheng_search_evidence",
    description: "Search disclosure evidence passages within the currently active company case and cutoff date.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords, financial line item, or figure description." },
      },
      required: ["query"],
    },
    annotations: { readOnlyHint: true },
    async execute(args, { signal }) {
      const q = typeof args.query === "string" ? args.query.trim() : "";
      if (!q) return { error: "Provide a non-empty search query." };
      if (!data) return { error: "No active case loaded." };
      try {
        return await api.search(data.case.id, data.asOf, q, signal);
      } catch (error) {
        if (signal.aborted) throw error;
        return { error: errorMessage(error) };
      }
    },
  });

  useMirroredWebMcpTool<{ evidenceId?: string }>({
    name: "mingzheng_open_evidence",
    description: "Open the source evidence sheet for a specific evidence ID and return its verbatim quote and PDF physical page.",
    inputSchema: {
      type: "object",
      properties: {
        evidenceId: { type: "string", description: "Identifier of the evidence item to inspect." },
      },
      required: ["evidenceId"],
    },
    annotations: { readOnlyHint: true },
    async execute(args, { signal }) {
      const evidenceId = typeof args.evidenceId === "string" ? args.evidenceId.trim() : "";
      if (!evidenceId) return { error: "Provide an evidenceId." };
      if (!data) return { error: "No active case loaded." };
      try {
        const detail = await api.evidence(evidenceId, { caseId: data.case.id, asOf: data.asOf, at: data.at }, signal);
        onOpenEvidence(evidenceId);
        return detail;
      } catch (error) {
        if (signal.aborted) throw error;
        return { error: errorMessage(error) };
      }
    },
  });

  useMirroredWebMcpTool<{ before?: string; after?: string; navigate?: boolean }>({
    name: "mingzheng_compare_cutoffs",
    description: "Compare profit metrics and newly introduced disclosures between two disclosure cutoff dates for the current case.",
    inputSchema: {
      type: "object",
      properties: {
        before: { type: "string", description: "Baseline cutoff date (YYYY-MM-DD)." },
        after: { type: "string", description: "Review cutoff date (YYYY-MM-DD)." },
        navigate: { type: "boolean", default: false, description: "Whether to switch the UI to the compare view." },
      },
      required: ["before", "after"],
    },
    annotations: { readOnlyHint: true },
    async execute(args, { signal }) {
      if (!data) return { error: "No active case loaded." };
      const before = typeof args.before === "string" ? args.before : "";
      const after = typeof args.after === "string" ? args.after : "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(before) || !/^\d{4}-\d{2}-\d{2}$/.test(after)) {
        return { error: "Both before and after must follow YYYY-MM-DD." };
      }
      if (before > after) {
        return { error: "Baseline date must be earlier than or equal to review date." };
      }
      try {
        const result = await api.compare(data.case.id, before, after, signal);
        if (args.navigate) onNavigate({ view: "compare", asOf: after });
        return {
          caseId: result.caseId,
          previousAsOf: result.previousAsOf,
          asOf: result.asOf,
          affected: result.affected,
          subtotalDelta: result.subtotalDelta ?? null,
          delta: result.delta ?? null,
          changes: result.changes.map((c) => ({
            metric: c.metric,
            beforeStatus: c.before.status,
            afterStatus: c.after.status,
            beforeValue: c.before.value ?? null,
            afterValue: c.after.value ?? null,
          })),
          addedDocuments: result.impact.documents.map((d) => ({ id: d.id, title: d.title, publishedAt: d.publishedAt })),
        };
      } catch (error) {
        if (signal.aborted) throw error;
        return { error: errorMessage(error) };
      }
    },
  });

  useMirroredWebMcpTool<{ nodeId?: string }>({
    name: "mingzheng_inspect_graph",
    description: "Inspect the provenance graph of disclosures, evidence passages, observations, accounting concepts, and standards.",
    inputSchema: {
      type: "object",
      properties: {
        nodeId: { type: "string", description: "Optional node ID to filter connected edges." },
      },
    },
    annotations: { readOnlyHint: true },
    async execute(args, { signal }) {
      if (!data) return { error: "No active case loaded." };
      try {
        const graph = await api.graph(data.case.id, data.asOf, signal);
        if (args.nodeId) {
          const node = graph.nodes.find((n) => n.id === args.nodeId);
          if (!node) {
            return {
              error: `Node "${args.nodeId}" not found.`,
              sampleNodeIds: graph.nodes.slice(0, 12).map((n) => ({ id: n.id, label: n.label })),
            };
          }
          const edges = graph.edges.filter((e) => e.source === node.id || e.target === node.id);
          return { node, edges };
        }
        return {
          caseId: graph.caseId,
          asOf: graph.asOf,
          nodeCount: graph.nodes.length,
          edgeCount: graph.edges.length,
          nodes: graph.nodes,
        };
      } catch (error) {
        if (signal.aborted) throw error;
        return { error: errorMessage(error) };
      }
    },
  });

  useMirroredWebMcpTool({
    name: "mingzheng_save_draft",
    description: "Persist the current verifiable calculation basis as an immutable saved draft bound to source PDF evidence.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: false, consequentialHint: true, untrustedContentHint: false },
    async execute(_args, { signal }) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (!data) return { error: "No active case loaded." };
      return await onSaveDraft();
    },
  });
}
