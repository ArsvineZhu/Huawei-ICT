import React, { useEffect, useState } from "react";
import { CheckCircle, MagnifyingGlass, PaperPlaneRight, Sparkle, StopCircle, Wrench } from "@phosphor-icons/react";
import { api, errorMessage } from "../lib/api";
import { displayPeriod, formatEvidenceChipLabel } from "../lib/format";
import { MarkdownContent } from "../lib/markdown";
import type { AgentEvent, AgentTaskResponse, HealthResponse, SearchHit, WorkbenchResponse } from "../types/api";
import { EvidenceChip } from "./EvidenceChip";
import { StatusBadge } from "./StatusBadge";

interface AgentViewProps {
  data: WorkbenchResponse;
  health: HealthResponse | null;
  agentRun?: AgentTaskResponse;
  onUpdateAgentRun: (run?: AgentTaskResponse) => void;
  onOpenEvidence: (evidenceId: string, scope?: { caseId: string; asOf: string; at?: string }) => void;
  onJumpToReview: (reviewId: string) => void;
  onRequireReviewerLogin: (resume: () => void) => Promise<boolean>;
  onNotify: (msg: string) => void;
}

function quickPromptsForCase(caseId: string, company: string, period: string): string[] {
  if (caseId === "yonyou-2023") {
    return [
      "为什么四个项目的累计摊销无法填入全量当期摊销？请给出证据原页和底稿依据。",
      "对比 2024 年 3 月 30 日与 2024 年 7 月 11 日之间新增披露的证据及影响。",
      "查询合并利润表的本期利润总额及 PDF 物理页码。",
    ];
  }
  if (caseId === "king-friend-2023") {
    return [
      "解释两处研发资本化披露金额的差额原因与适用口径，并对争议口径发起人工复核。",
      "核查非经常性政府补助与当期内部研发资本化新增的原页位置。",
    ];
  }
  if (caseId === "asic-2019") {
    return [
      "回查 2019 年更正后利润总额与 2020 年报补充披露的研发费用化追溯口径。",
      "当前还有哪些公式分项缺少独立取数？需要补充哪些材料？",
    ];
  }
  return [
    `请核查 ${company} ${displayPeriod(period)} 合并利润表中的利润总额及 PDF 物理页码。`,
    `当前 ${company} ${displayPeriod(period)} 税前利润情景还有哪些缺项或待补证依据？`,
  ];
}

export function AgentView({
  data,
  health,
  agentRun,
  onUpdateAgentRun,
  onOpenEvidence,
  onJumpToReview,
  onRequireReviewerLogin,
  onNotify,
}: AgentViewProps) {
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [runError, setRunError] = useState("");

  // Local Sandbox verification state (works even before Nexent northbound API is configured)
  const [sandboxQuery, setSandboxQuery] = useState("利润总额");
  const [sandboxLoading, setSandboxLoading] = useState(false);
  const [sandboxMode, setSandboxMode] = useState("");
  const [sandboxHits, setSandboxHits] = useState<SearchHit[]>([]);
  const [sandboxError, setSandboxError] = useState("");

  const taskStorageKey = `mingzheng-task:${data.case.id}:${data.asOf}`;
  const configured = Boolean(data.nexent?.configured);
  const prompts = quickPromptsForCase(data.case.id, data.case.company, data.case.period);

  useEffect(() => {
    setRunError("");
    if (!configured) return;
    let storedId: string | null = null;
    try {
      storedId = sessionStorage.getItem(taskStorageKey);
    } catch {
      return;
    }
    if (!storedId) return;
    let mounted = true;
    api
      .agentTask(storedId)
      .then((task) => {
        if (!mounted || task.caseId !== data.case.id || task.asOf !== data.asOf) return;
        onUpdateAgentRun(task);
        setPending(task.state === "running");
      })
      .catch(() => {
        // Ignore stale stored task
      });
    return () => {
      mounted = false;
    };
  }, [data.case.id, data.asOf, configured]);

  useEffect(() => {
    if (!pending || !agentRun?.taskId) return;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const task = await api.agentTask(agentRun.taskId);
        if (!active) return;
        if (task.state !== "running") {
          onUpdateAgentRun(task);
          setPending(false);
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 1800);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [pending, agentRun?.taskId]);

  async function handleRunSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!query.trim() || pending || !configured) return;
    const authorized = await onRequireReviewerLogin(() => void handleRunSubmit());
    if (!authorized) return;

    const existingTaskId = agentRun?.taskId;
    const newTaskId = existingTaskId ? undefined : crypto.randomUUID();
    const activeTaskId = existingTaskId ?? newTaskId!;
    try {
      sessionStorage.setItem(taskStorageKey, activeTaskId);
    } catch {
      // Ignore storage disabled
    }

    setPending(true);
    setRunError("");
    try {
      const result = await api.runAgent({
        caseId: data.case.id,
        asOf: data.asOf,
        query: query.trim(),
        taskId: existingTaskId,
        newTaskId,
      });
      onUpdateAgentRun(result);
    } catch (err) {
      setRunError(errorMessage(err));
      const stored = await api.agentTask(activeTaskId).catch(() => null);
      if (stored) onUpdateAgentRun(stored);
    } finally {
      setPending(false);
    }
  }

  async function handleStop() {
    if (!agentRun?.taskId) return;
    try {
      await api.cancelAgent(agentRun.taskId);
      onNotify("已向 Nexent 发送停止指令。");
    } catch (err) {
      onNotify(errorMessage(err));
    }
  }

  async function runLocalSandbox(e: React.FormEvent) {
    e.preventDefault();
    if (!sandboxQuery.trim()) return;
    setSandboxLoading(true);
    setSandboxError("");
    try {
      const res = await api.search(data.case.id, data.asOf, sandboxQuery.trim());
      setSandboxMode(res.mode ?? "lexical");
      setSandboxHits(res.hits ?? res.results ?? []);
    } catch (err) {
      setSandboxError(errorMessage(err));
    } finally {
      setSandboxLoading(false);
    }
  }

  const readSources = (agentRun?.events ?? [])
    .filter((ev): ev is AgentEvent => typeof ev === "object" && ev !== null && ev.type === "mcp_call" && ev.tool === "evidence_get" && Boolean(ev.source?.id))
    .map((ev) => ev.source!);

  const mcpTools = health?.mcp?.tools ?? [
    "evidence_search",
    "evidence_get",
    "fact_submit",
    "finance_review",
    "finance_recompute",
    "revision_preview",
    "ontology_propose",
    "ontology_assess",
    "knowledge_impact",
    "review_request",
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="text-[14px] font-semibold text-[var(--accent)]">
            {data.case.company}（{data.case.ticker}）
          </div>
          <h1 className="text-[length:var(--text-h1)] font-bold tracking-tight text-[var(--text-primary)]">
            明证智能体协作台
          </h1>
          <p className="text-[14px] text-[var(--text-secondary)]">
            基于 ModelEngine Nexent 与 MCP 知识工具执行多步查证、口径比对与人机协同提案
          </p>
        </div>
        <StatusBadge
          status={configured ? "accepted" : "pending"}
          labelOverride={configured ? "Nexent 北向服务已连接" : "本地 MCP 就绪，北向待配置"}
        />
      </div>

      {/* Prompt Starters & Main Runner */}
      <section className="hig-card p-5 space-y-4">
        <div className="space-y-2">
          <div className="text-[13px] font-semibold text-[var(--text-secondary)]">当前案例推荐问法</div>
          <div className="flex flex-wrap gap-2">
            {prompts.map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => setQuery(sample)}
                className="hig-transition text-left rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 py-2 text-[13px] text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                {sample}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleRunSubmit} className="space-y-3">
          <label className="block space-y-1.5">
            <span className="block text-[14px] font-semibold text-[var(--text-primary)]">审查指令</span>
            <textarea
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleRunSubmit();
                }
              }}
              maxLength={4000}
              required
              placeholder="输入需要核验的披露科目、时间对比问题或口径争议"
              className="hig-textarea"
            />
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={!configured || pending || !query.trim()}
              className="hig-transition touch-target inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 min-h-[44px] text-[14px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
            >
              <PaperPlaneRight size={17} weight="fill" aria-hidden="true" />
              <span>{pending ? "Agent 查证中" : "发送给 Nexent Agent"}</span>
            </button>

            {pending ? (
              <button
                type="button"
                onClick={handleStop}
                className="hig-transition touch-target inline-flex items-center gap-1.5 rounded-xl border border-[var(--status-danger-fg)]/40 bg-[var(--status-danger-bg)] px-4 min-h-[44px] text-[14px] font-semibold text-[var(--status-danger-fg)]"
              >
                <StopCircle size={17} aria-hidden="true" />
                <span>停止本轮</span>
              </button>
            ) : null}

            {!configured ? (
              <span className="text-[13px] text-[var(--text-secondary)]">
                请在环境变量中设置 <code className="font-mono">NEXENT_API_KEY</code> 与 <code className="font-mono">NEXENT_API_BASE</code> 后启用远程对话。
              </span>
            ) : null}
          </div>
        </form>
      </section>

      {/* Run Output */}
      {runError ? (
        <p role="alert" className="rounded-xl border border-[var(--status-danger-fg)] bg-[var(--status-danger-bg)] px-4 py-3 text-[14px] text-[var(--status-danger-fg)]">
          {runError}
        </p>
      ) : null}

      {agentRun ? (
        <section aria-live="polite" className="hig-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-2">
              <Sparkle size={18} weight="fill" className="text-[var(--accent)]" aria-hidden="true" />
              <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">本轮审查答复</h2>
            </div>
            <span className="font-mono text-[12px] text-[var(--text-secondary)]">
              任务 {agentRun.taskId}
            </span>
          </div>

          {agentRun.answer ? (
            <MarkdownContent
              text={agentRun.answer}
              onOpenEvidence={(evId) =>
                onOpenEvidence(evId, { caseId: agentRun.caseId, asOf: agentRun.asOf, at: agentRun.at })
              }
            />
          ) : (
            <p className="text-[14px] text-[var(--text-secondary)]">
              {agentRun.error || "Agent 本轮未生成文字答复。"}
            </p>
          )}

          {readSources.length > 0 ? (
            <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">本轮已回读原件证据</h3>
              <div className="flex flex-wrap gap-2">
                {readSources.map((src) => (
                  <EvidenceChip
                    key={src.id}
                    evidenceId={src.id}
                    label={`${src.title} 第 ${src.page} 页`}
                    onOpen={(id) =>
                      onOpenEvidence(id, { caseId: agentRun.caseId, asOf: agentRun.asOf, at: agentRun.at })
                    }
                  />
                ))}
              </div>
            </div>
          ) : null}

          {agentRun.reviewId ? (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => onJumpToReview(agentRun.reviewId!)}
                className="hig-transition rounded-xl bg-[var(--accent)] px-4 min-h-[40px] text-[14px] font-semibold text-[var(--accent-fg)]"
              >
                前往人工复核（{agentRun.reviewId}）
              </button>
            </div>
          ) : null}

          {agentRun.events.length > 0 ? (
            <details className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3.5">
              <summary className="cursor-pointer text-[13px] font-semibold text-[var(--text-primary)]">
                MCP 调用与运行轨迹（{agentRun.events.length} 步）
              </summary>
              <ul className="mt-3 space-y-1.5 font-mono text-[12px] text-[var(--text-secondary)]">
                {agentRun.events.map((ev, idx) => (
                  <li key={idx} className="rounded-lg bg-[var(--bg-surface)] px-3 py-1.5 border border-[var(--border-subtle)]">
                    {typeof ev === "string"
                      ? ev
                      : [ev.type ?? ev.event, ev.tool ?? ev.name, ev.status, ev.ref].filter(Boolean).join(" / ")}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
      ) : null}

      {/* Local MCP Capabilities & Interactive Evidence Sandbox */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="hig-card p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Wrench size={18} className="text-[var(--accent)]" aria-hidden="true" />
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
              本地 MCP 服务与 Skill 挂载清单
            </h2>
          </div>
          <p className="text-[13px] text-[var(--text-secondary)]">
            工作台与 Nexent 共享同一份 Nous 知识切点与精确十进制金融计算引擎（端点：<code className="font-mono">{health?.mcp?.endpoint ?? "/mcp"}</code>）。
          </p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {mcpTools.map((tool) => (
              <span
                key={tool}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-2.5 py-1 font-mono text-[12px] text-[var(--text-primary)]"
              >
                <CheckCircle size={13} weight="fill" className="text-[var(--status-success-fg)]" aria-hidden="true" />
                {tool}
              </span>
            ))}
          </div>
        </section>

        <section className="hig-card p-5 space-y-3">
          <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
            本地知识库检索自检沙盒
          </h2>
          <p className="text-[13px] text-[var(--text-secondary)]">
            无需等待远程大模型即可即时验证当前知识截止日内的检索召回与原页定位。
          </p>
          <form onSubmit={runLocalSandbox} className="flex flex-col sm:flex-row gap-2">
            <input
              type="search"
              value={sandboxQuery}
              onChange={(e) => setSandboxQuery(e.target.value)}
              placeholder="输入关键词，例如 累计摊销、利润总额"
              aria-label="知识库沙盒检索关键词"
              className="hig-input flex-1"
            />
            <button
              type="submit"
              disabled={sandboxLoading}
              className="hig-transition touch-target inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-4 min-h-[40px] text-[13px] font-semibold hover:bg-[var(--bg-hover)]"
            >
              <MagnifyingGlass size={15} aria-hidden="true" />
              <span>{sandboxLoading ? "检索中" : "试检索"}</span>
            </button>
          </form>

          {sandboxError ? (
            <p className="text-[13px] text-[var(--status-danger-fg)]">{sandboxError}</p>
          ) : null}

          {sandboxHits.length > 0 ? (
            <div className="space-y-2 pt-1">
              <div className="text-[12px] text-[var(--text-secondary)]">
                检索模式：{sandboxMode || "lexical"}（命中 {sandboxHits.length} 条）
              </div>
              <ul className="space-y-2 max-h-[240px] overflow-y-auto">
                {sandboxHits.slice(0, 4).map((hit, idx) => {
                  const evId = hit.evidence?.evidenceId ?? hit.evidence?.id ?? hit.evidenceId ?? hit.id ?? "";
                  const quote = hit.evidence?.quote ?? hit.quote ?? hit.snippet ?? "";
                  const section = hit.evidence?.section ?? hit.section ?? hit.document?.title ?? "披露段落";
                  return (
                    <li
                      key={evId || idx}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="text-[13px] font-semibold text-[var(--text-primary)]">{section}</div>
                        <p className="text-[13px] text-[var(--text-secondary)] line-clamp-2">{quote}</p>
                      </div>
                      {evId ? (
                        <EvidenceChip
                          evidenceId={evId}
                          label={formatEvidenceChipLabel(evId, data.evidenceIndex)}
                          onOpen={(id) => onOpenEvidence(id)}
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
