import { useCallback, useEffect, useRef, useState } from "react";
import { AgentModeBar } from "./components/AgentModeBar";
import { AgentView } from "./components/AgentView";
import { AppShell } from "./components/AppShell";
import { CompareView } from "./components/CompareView";
import { EvidenceSheet, type EvidenceSheetContext } from "./components/EvidenceSheet";
import { GraphView } from "./components/GraphView";
import { ImportSheet } from "./components/ImportSheet";
import { OverviewView } from "./components/OverviewView";
import { ReviewsView } from "./components/ReviewsView";
import { SavedResultsSheet } from "./components/SavedResultsSheet";
import { SearchSheet } from "./components/SearchSheet";
import { SessionDialog } from "./components/SessionDialog";
import { useWorkbenchTools } from "./hooks/useWorkbenchTools";
import { api, errorMessage } from "./lib/api";
import { displayDate, toUnifiedReviewRecords } from "./lib/format";
import { useColorScheme } from "./lib/theme";
import type {
  AgentTaskResponse,
  CaseInfo,
  HealthResponse,
  NexentStatus,
  ViewId,
  WorkbenchResponse,
} from "./types/api";

const VALID_VIEWS = new Set<ViewId>(["overview", "compare", "graph", "reviews", "agent"]);

interface RouteState {
  view: ViewId;
  caseId: string;
  asOf: string;
  agentMode: boolean;
}

type ActiveSheet =
  | { type: "evidence"; id: string; context?: EvidenceSheetContext; scope?: { caseId?: string; asOf?: string; at?: string } }
  | { type: "search" }
  | { type: "import" }
  | { type: "saved-results" };

function readRoute(): RouteState {
  const params = new URLSearchParams(window.location.search);
  const hash = window.location.hash.slice(1) as ViewId;
  return {
    view: VALID_VIEWS.has(hash) ? hash : "overview",
    caseId: params.get("case") ?? "",
    asOf: params.get("asOf") ?? "",
    agentMode: params.get("agent") === "1",
  };
}

function buildRouteUrl(route: RouteState): string {
  const params = new URLSearchParams();
  if (route.caseId) params.set("case", route.caseId);
  if (route.asOf) params.set("asOf", route.asOf);
  if (route.agentMode) params.set("agent", "1");
  const qs = params.toString();
  return `${window.location.pathname}${qs ? `?${qs}` : ""}#${route.view}`;
}

export function App() {
  const { preference, systemDark, setPreference } = useColorScheme();
  const [route, setRoute] = useState<RouteState>(() => readRoute());
  const [cases, setCases] = useState<CaseInfo[]>([]);
  const [nexent, setNexent] = useState<NexentStatus | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [data, setData] = useState<WorkbenchResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const [savingDraft, setSavingDraft] = useState(false);
  const [agentRun, setAgentRun] = useState<AgentTaskResponse | undefined>(undefined);
  const [notice, setNotice] = useState<string>("");

  const [sheetStack, setSheetStack] = useState<ActiveSheet[]>([]);
  const [loginOpen, setLoginOpen] = useState(false);
  const pendingResumeRef = useRef<(() => void) | null>(null);
  const noticeTimerRef = useRef<number | undefined>(undefined);
  const loadGenRef = useRef(0);

  const notify = useCallback((text: string) => {
    setNotice(text);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(""), 3500);
  }, []);

  // Sync <html data-agent-mode>
  useEffect(() => {
    document.documentElement.dataset.agentMode = route.agentMode ? "true" : "false";
  }, [route.agentMode]);

  // Global keyboard shortcuts (Cmd/Ctrl+K Search, Alt+A Agent Mode)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSheetStack([{ type: "search" }]);
      } else if (e.altKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        navigate({ agentMode: !route.agentMode });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [route.agentMode]);

  // Listen to browser history navigation
  useEffect(() => {
    const sync = () => {
      if (window.location.hash === "#main-content") return;
      setSheetStack([]);
      setRoute(readRoute());
    };
    window.addEventListener("popstate", sync);
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("hashchange", sync);
    };
  }, []);

  const navigate = useCallback(
    (update: Partial<RouteState>, replace = false) => {
      setRoute((prev) => {
        const next = { ...prev, ...update };
        if (next.caseId !== prev.caseId || next.asOf !== prev.asOf) {
          setAgentRun(undefined);
        }
        const url = buildRouteUrl(next);
        window.history[replace ? "replaceState" : "pushState"](null, "", url);
        return next;
      });
    },
    [],
  );

  const loadWorkbench = useCallback(
    async (caseList: CaseInfo[], targetCaseId: string, targetAsOf: string) => {
      const resolvedCaseId = caseList.some((c) => c.id === targetCaseId) ? targetCaseId : caseList[0]?.id;
      if (!resolvedCaseId) {
        setData(null);
        setLoading(false);
        return;
      }
      const generation = ++loadGenRef.current;
      setLoading(true);
      setError("");
      try {
        const res = await api.workbench(resolvedCaseId, targetAsOf || undefined);
        if (generation !== loadGenRef.current) return;
        setData(res);
        setNexent(res.nexent);
        const canonicalAsOf = displayDate(res.asOf);
        setRoute((prev) => {
          if (prev.caseId === res.case.id && prev.asOf === canonicalAsOf) return prev;
          const synced = { ...prev, caseId: res.case.id, asOf: canonicalAsOf };
          window.history.replaceState(null, "", buildRouteUrl(synced));
          return synced;
        });
      } catch (err) {
        if (generation === loadGenRef.current) {
          setError(errorMessage(err));
        }
      } finally {
        if (generation === loadGenRef.current) {
          setLoading(false);
        }
      }
    },
    [],
  );

  // Initial load + deep link evidence support
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialEvidence = params.get("evidence");
    const initialAt = params.get("at") ?? undefined;
    const initialCase = params.get("case") ?? "";

    Promise.all([api.cases(), api.health().catch(() => null)])
      .then(async ([casesPayload, healthPayload]) => {
        setCases(casesPayload.cases);
        setNexent(casesPayload.nexent);
        if (healthPayload) setHealth(healthPayload);
        await loadWorkbench(casesPayload.cases, route.caseId, route.asOf);
        if (initialEvidence && (!initialCase || initialCase === (route.caseId || casesPayload.cases[0]?.id))) {
          setSheetStack([
            {
              type: "evidence",
              id: initialEvidence,
              scope: { caseId: initialCase || casesPayload.cases[0]?.id, asOf: route.asOf || undefined, at: initialAt },
            },
          ]);
        }
      })
      .catch((err) => {
        setError(errorMessage(err));
        setLoading(false);
      });
  }, []);

  // Reload workbench whenever caseId or asOf route changes after initial cases fetch
  const prevKeyRef = useRef<string>("");
  useEffect(() => {
    if (!cases.length) return;
    const key = `${route.caseId}|${route.asOf}`;
    if (prevKeyRef.current && prevKeyRef.current !== key) {
      void loadWorkbench(cases, route.caseId, route.asOf);
    }
    prevKeyRef.current = key;
  }, [cases, route.caseId, route.asOf, loadWorkbench]);

  const requireReviewerLogin = useCallback(
    async (resume: () => void): Promise<boolean> => {
      if (!nexent?.requiresReviewer) return true;
      try {
        const session = await api.sessionStatus();
        if (session.authenticated) return true;
        pendingResumeRef.current = resume;
        setLoginOpen(true);
        return false;
      } catch (err) {
        notify(errorMessage(err));
        return false;
      }
    },
    [nexent?.requiresReviewer, notify],
  );

  const handleSaveDraft = useCallback(async (): Promise<{ id?: string; error?: string }> => {
    if (!data) return { error: "尚未加载案例数据" };
    const ok = await requireReviewerLogin(() => void handleSaveDraft());
    if (!ok) return { error: "等待审阅者验证" };
    setSavingDraft(true);
    try {
      const saved = await api.saveResult({
        caseId: data.case.id,
        asOf: data.asOf,
        expectedBasis: data.result.basis,
      });
      const id = saved.resultId ?? saved.id ?? saved.result?.id;
      notify(id ? `底稿已保存（${id}）` : "底稿已保存。");
      await loadWorkbench(cases, data.case.id, data.asOf);
      return { id };
    } catch (err) {
      const msg = errorMessage(err);
      notify(msg);
      return { error: msg };
    } finally {
      setSavingDraft(false);
    }
  }, [data, cases, loadWorkbench, notify, requireReviewerLogin]);

  const openEvidence = useCallback(
    (id: string, context?: EvidenceSheetContext, scope?: { caseId?: string; asOf?: string; at?: string }) => {
      const resolvedScope = scope ?? (data ? { caseId: data.case.id, asOf: data.asOf, at: data.at } : undefined);
      setSheetStack((prev) => [...prev, { type: "evidence", id, context, scope: resolvedScope }]);
    },
    [data],
  );

  // Register lifecycle-bound WebMCP tools
  useWorkbenchTools({
    view: route.view,
    agentMode: route.agentMode,
    cases,
    data,
    onNavigate: (update) => navigate(update),
    onOpenEvidence: (evId) => openEvidence(evId),
    onSaveDraft: handleSaveDraft,
  });

  const pendingCount = data
    ? toUnifiedReviewRecords(data.proposals, data.candidates, data.reviewQueue).filter(
        (r) => (r.status ?? "pending") === "pending",
      ).length
    : 0;

  const topSheet = sheetStack[sheetStack.length - 1];

  return (
    <>
      <AppShell
        view={route.view}
        cases={cases}
        data={data}
        nexent={nexent}
        pendingCount={pendingCount}
        agentMode={route.agentMode}
        themePreference={preference}
        systemDark={systemDark}
        onChangeTheme={setPreference}
        onToggleAgentMode={() => navigate({ agentMode: !route.agentMode })}
        onSelectView={(view) => {
          setSheetStack([]);
          navigate({ view });
        }}
        onSelectCase={(caseId) => {
          setSheetStack([]);
          navigate({ caseId, asOf: "" });
        }}
        onSelectAsOf={(asOf) => {
          setSheetStack([]);
          navigate({ asOf });
        }}
        onOpenSearch={() => setSheetStack([{ type: "search" }])}
        onOpenImport={() => setSheetStack([{ type: "import" }])}
      >
        {route.agentMode && data ? (
          <AgentModeBar view={route.view} data={data} onExit={() => navigate({ agentMode: false })} />
        ) : null}

        {loading ? (
          <div className="hig-card p-12 text-center text-[15px] text-[var(--text-secondary)]" role="status">
            正在读取上市公司披露资料与知识快照…
          </div>
        ) : error ? (
          <div className="hig-card p-10 text-center space-y-4">
            <p role="alert" className="text-[15px] text-[var(--status-danger-fg)]">{error}</p>
            <button
              type="button"
              onClick={() => void loadWorkbench(cases, route.caseId, route.asOf)}
              className="rounded-xl bg-[var(--accent)] px-4 min-h-[40px] text-[14px] font-semibold text-[var(--accent-fg)]"
            >
              重新加载
            </button>
          </div>
        ) : !data ? (
          <div className="hig-card p-10 text-center text-[15px] text-[var(--text-secondary)]">
            工作区暂无可审查案例，请点击右上角「导入年报」。
          </div>
        ) : (
          <>
            {route.view === "overview" ? (
              <OverviewView
                data={data}
                saving={savingDraft}
                onSaveDraft={() => void handleSaveDraft()}
                onOpenSavedResults={() => setSheetStack([{ type: "saved-results" }])}
                onOpenEvidence={(id, context) => openEvidence(id, context)}
                onNavigateCompare={() => navigate({ view: "compare" })}
                onSelectAsOf={(asOf) => navigate({ asOf })}
              />
            ) : null}

            {route.view === "compare" ? (
              <CompareView data={data} onOpenEvidence={(id) => openEvidence(id)} />
            ) : null}

            {route.view === "graph" ? (
              <GraphView data={data} onOpenEvidence={(id) => openEvidence(id)} />
            ) : null}

            {route.view === "reviews" ? (
              <ReviewsView
                data={data}
                activeAgentRun={agentRun}
                onOpenEvidence={(id) => openEvidence(id)}
                onRefreshWorkbench={() => loadWorkbench(cases, data.case.id, data.asOf)}
                onNotify={notify}
                onRequireReviewerLogin={requireReviewerLogin}
              />
            ) : null}

            {route.view === "agent" ? (
              <AgentView
                data={data}
                health={health}
                agentRun={agentRun}
                onUpdateAgentRun={setAgentRun}
                onOpenEvidence={(id, scope) => openEvidence(id, undefined, scope)}
                onJumpToReview={() => navigate({ view: "reviews" })}
                onRequireReviewerLogin={requireReviewerLogin}
                onNotify={notify}
              />
            ) : null}
          </>
        )}
      </AppShell>

      {/* Stacked Sheets / Drawers */}
      <EvidenceSheet
        open={topSheet?.type === "evidence"}
        evidenceId={topSheet?.type === "evidence" ? topSheet.id : ""}
        context={topSheet?.type === "evidence" ? topSheet.context : undefined}
        scope={topSheet?.type === "evidence" ? topSheet.scope : undefined}
        evidenceIndex={data?.evidenceIndex}
        canGoBack={sheetStack.length > 1}
        onBack={() => setSheetStack((prev) => prev.slice(0, -1))}
        onClose={() => setSheetStack([])}
        onSwitchEvidence={(id) => {
          setSheetStack((prev) => {
            const copy = [...prev];
            const last = copy[copy.length - 1];
            if (last?.type === "evidence") {
              copy[copy.length - 1] = { ...last, id };
            }
            return copy;
          });
        }}
      />

      <SearchSheet
        open={topSheet?.type === "search"}
        caseId={data?.case.id ?? ""}
        asOf={data?.asOf ?? ""}
        evidenceIndex={data?.evidenceIndex}
        onClose={() => setSheetStack([])}
        onOpenEvidence={(id) => openEvidence(id)}
      />

      <ImportSheet
        open={topSheet?.type === "import"}
        onClose={() => setSheetStack([])}
        onRequireReviewerLogin={requireReviewerLogin}
        onImported={async ({ caseId, asOf }) => {
          const updated = await api.cases();
          setCases(updated.cases);
          navigate({ caseId, asOf: displayDate(asOf), view: "overview" });
          await loadWorkbench(updated.cases, caseId, displayDate(asOf));
          notify("年度报告已导入并提取合并利润总额。");
        }}
      />

      <SavedResultsSheet
        open={topSheet?.type === "saved-results"}
        caseId={data?.case.id ?? ""}
        evidenceIndex={data?.evidenceIndex}
        onClose={() => setSheetStack([])}
        onOpenEvidence={(id) => openEvidence(id)}
      />

      <SessionDialog
        open={loginOpen}
        onClose={() => {
          setLoginOpen(false);
          pendingResumeRef.current = null;
        }}
        onAuthenticated={() => {
          setLoginOpen(false);
          const resume = pendingResumeRef.current;
          pendingResumeRef.current = null;
          resume?.();
        }}
      />

      {/* Polite live toast notice */}
      {notice ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-6 right-5 z-50 max-w-[380px] rounded-xl bg-[var(--text-primary)] text-[var(--bg-surface)] px-4 py-3 text-[14px] font-medium shadow-[var(--shadow-lg)]"
        >
          {notice}
        </div>
      ) : null}
    </>
  );
}
