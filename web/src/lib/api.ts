import type {
  AgentTaskResponse,
  CasesResponse,
  CompareResponse,
  DecisionType,
  EvidenceDetailResponse,
  GraphResponse,
  HealthResponse,
  MappingProposal,
  ProposalAssessment,
  ReviewRecordResponse,
  SavedResultItem,
  SearchResponse,
  WorkbenchResponse,
} from "../types/api";

export class ApiError extends Error {
  code?: string;
  status: number;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type RequestOptions = {
  params?: Record<string, string | number | undefined | null>;
  body?: unknown;
  signal?: AbortSignal;
};

function buildUrl(path: string, params?: Record<string, string | number | undefined | null>): string {
  if (!params) return `/api${path}`;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, String(value));
    }
  }
  const qs = query.toString();
  return `/api${path}${qs ? `?${qs}` : ""}`;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { params, body, signal } = options;
  const isForm = body instanceof FormData;
  const response = await fetch(buildUrl(path, params), {
    signal,
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          ...(isForm
            ? { body }
            : {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
              }),
        }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const errMsg = payload?.error?.message ?? `请求失败（HTTP ${response.status}）`;
    throw new ApiError(errMsg, response.status, payload?.error?.code);
  }
  if (payload == null) {
    throw new ApiError("服务未返回可解析的数据", response.status);
  }
  return payload as T;
}

export const api = {
  health: (signal?: AbortSignal) => apiRequest<HealthResponse>("/health", { signal }),
  cases: (signal?: AbortSignal) => apiRequest<CasesResponse>("/cases", { signal }),
  workbench: (caseId: string, asOf?: string, signal?: AbortSignal) =>
    apiRequest<WorkbenchResponse>("/workbench", { params: { caseId, asOf }, signal }),
  compare: (caseId: string, before: string, after: string, signal?: AbortSignal) =>
    apiRequest<CompareResponse>("/compare", { params: { caseId, before, after }, signal }),
  graph: (caseId: string, asOf: string, signal?: AbortSignal) =>
    apiRequest<GraphResponse>("/graph", { params: { caseId, asOf }, signal }),
  search: (caseId: string, asOf: string, query: string, signal?: AbortSignal) =>
    apiRequest<SearchResponse>("/search", { params: { caseId, asOf, q: query }, signal }),
  evidence: (id: string, scope?: { caseId?: string; asOf?: string; at?: string }, signal?: AbortSignal) =>
    apiRequest<EvidenceDetailResponse>(`/evidence/${encodeURIComponent(id)}`, { params: scope, signal }),
  results: (caseId: string, signal?: AbortSignal) =>
    apiRequest<{ results: SavedResultItem[] }>("/results", { params: { caseId }, signal }),
  result: (id: string, replay = false, signal?: AbortSignal) =>
    apiRequest<SavedResultItem>(`/results/${encodeURIComponent(id)}${replay ? "/replay" : ""}`, { signal }),
  saveResult: (body: { caseId: string; asOf: string; expectedBasis: string; supersedesResultId?: string }, signal?: AbortSignal) =>
    apiRequest<{ id?: string; resultId?: string; result?: { id?: string } }>("/results", { body, signal }),
  sessionStatus: (signal?: AbortSignal) =>
    apiRequest<{ authenticated: boolean; reviewerId: string | null }>("/session", { signal }),
  login: (secret: string) =>
    apiRequest<{ authenticated: boolean; reviewerId: string | null }>("/session", { body: { secret } }),
  review: (id: string, scope: { caseId: string; asOf: string; taskId?: string }, signal?: AbortSignal) =>
    apiRequest<ReviewRecordResponse>(`/reviews/${encodeURIComponent(id)}`, { params: scope, signal }),
  assessReview: (id: string, scope: { caseId: string; asOf: string; taskId?: string }) =>
    apiRequest<ProposalAssessment>(`/reviews/${encodeURIComponent(id)}/assessment`, { params: scope, body: {} }),
  decideReview: (
    kind: "mapping" | "candidate",
    id: string,
    scope: { caseId: string; asOf: string; taskId?: string },
    body: { decision: DecisionType; reason: string },
  ) =>
    apiRequest<unknown>(`/${kind === "candidate" ? "fact-candidates" : "reviews"}/${encodeURIComponent(id)}/decision`, {
      params: scope,
      body,
    }),
  createProposal: (body: {
    caseId: string;
    asOf: string;
    supersedes?: string;
    term: string;
    concept: string;
    rationale: string;
    evidenceIds: string[];
    counterEvidenceIds?: string[];
    affectedObservationIds?: string[];
    sourceId?: string;
    effectiveFrom?: string;
    effectiveTo?: string;
  }) => apiRequest<MappingProposal & { reviewAsOf: string }>("/reviews", { body }),
  importPdf: (formData: FormData, signal?: AbortSignal) =>
    apiRequest<{ caseId: string; asOf: string; documentId: string }>("/knowledge/pdf", { body: formData, signal }),
  runAgent: (body: { caseId: string; asOf: string; query: string; taskId?: string; newTaskId?: string }, signal?: AbortSignal) =>
    apiRequest<AgentTaskResponse>("/agent/run", { body, signal }),
  agentTask: (taskId: string, signal?: AbortSignal) =>
    apiRequest<AgentTaskResponse>(`/agent/tasks/${encodeURIComponent(taskId)}`, { signal }),
  cancelAgent: (taskId: string) =>
    apiRequest<AgentTaskResponse>(`/agent/tasks/${encodeURIComponent(taskId)}/cancel`, { body: {} }),
};

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "操作未完成，请稍后重试。";
}
