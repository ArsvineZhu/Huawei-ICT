import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle, Clock, Scales, ShieldCheck } from "@phosphor-icons/react";
import { api, ApiError, errorMessage } from "../lib/api";
import {
  displayDate,
  metricName,
  toUnifiedReviewRecords,
  type UnifiedReviewRecord,
} from "../lib/format";
import type {
  AgentTaskResponse,
  DecisionType,
  ProposalAssessment,
  ReviewQueueItem,
  WorkbenchResponse,
} from "../types/api";
import { EvidenceChip } from "./EvidenceChip";
import { StatusBadge } from "./StatusBadge";

interface ReviewsViewProps {
  data: WorkbenchResponse;
  activeAgentRun?: AgentTaskResponse;
  onOpenEvidence: (evidenceId: string) => void;
  onRefreshWorkbench: () => Promise<void>;
  onNotify: (message: string) => void;
  onRequireReviewerLogin: (resume: () => void) => Promise<boolean>;
}

export function ReviewsView({
  data,
  activeAgentRun,
  onOpenEvidence,
  onRefreshWorkbench,
  onNotify,
  onRequireReviewerLogin,
}: ReviewsViewProps) {
  const [filter, setFilter] = useState<"pending" | "all">("pending");
  const [selectedId, setSelectedId] = useState<string>("");
  const [staleWarning, setStaleWarning] = useState<boolean>(false);
  const [assessment, setAssessment] = useState<ProposalAssessment | null>(null);
  const [assessing, setAssessing] = useState(false);
  const [reason, setReason] = useState("");
  const [inlineSecret, setInlineSecret] = useState("");
  const [needInlineSecret, setNeedInlineSecret] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  // Successor mapping form state
  const [succConcept, setSuccConcept] = useState("");
  const [succRationale, setSuccRationale] = useState("");
  const [succEvidenceIds, setSuccEvidenceIds] = useState("");
  const [succCounterIds, setSuccCounterIds] = useState("");
  const [succSourceId, setSuccSourceId] = useState("");
  const [succFrom, setSuccFrom] = useState("");
  const [succTo, setSuccTo] = useState("");
  const [succError, setSuccError] = useState("");
  const [succSubmitting, setSuccSubmitting] = useState(false);

  const records = useMemo(
    () => toUnifiedReviewRecords(data.proposals, data.candidates, data.reviewQueue),
    [data.proposals, data.candidates, data.reviewQueue],
  );

  const queueById = useMemo(() => {
    const map = new Map<string, ReviewQueueItem>();
    for (const q of data.reviewQueue) map.set(q.id, q);
    return map;
  }, [data.reviewQueue]);

  const visibleRecords = useMemo(
    () => records.filter((r) => filter === "all" || (r.status ?? "pending") === "pending"),
    [records, filter],
  );

  useEffect(() => {
    if (!visibleRecords.length) {
      setSelectedId("");
      return;
    }
    if (!selectedId || !visibleRecords.some((r) => r.id === selectedId)) {
      const linked = activeAgentRun?.reviewId;
      const target =
        (linked && visibleRecords.find((r) => r.id === linked)?.id) || visibleRecords[0].id;
      setSelectedId(target);
    }
  }, [visibleRecords, selectedId, activeAgentRun?.reviewId]);

  const activeRecord: UnifiedReviewRecord | undefined = visibleRecords.find((r) => r.id === selectedId);
  const activeQueueMeta = activeRecord ? queueById.get(activeRecord.id) : undefined;

  useEffect(() => {
    if (!activeRecord) return;
    setAssessment(activeRecord.assessment ?? null);
    setReason("");
    setFormError("");
    setStaleWarning(false);
    setNeedInlineSecret(false);
    setSuccConcept(activeRecord.concept);
    setSuccRationale("");
    setSuccEvidenceIds(activeRecord.evidenceIds.join("\n"));
    setSuccCounterIds((activeRecord.counterEvidenceIds ?? []).join("\n"));
    setSuccSourceId(activeRecord.sourceId ?? "");
    setSuccFrom(displayDate(activeRecord.effectiveFrom));
    setSuccTo(displayDate(activeRecord.effectiveTo));
    setSuccError("");

    let mounted = true;
    const scope = {
      caseId: data.case.id,
      asOf: data.asOf,
      ...(activeAgentRun?.reviewId === activeRecord.id ? { taskId: activeAgentRun.taskId } : {}),
    };
    api
      .review(activeRecord.id, scope)
      .then((res) => {
        if (!mounted) return;
        setStaleWarning(res.stale);
        if (res.kind === "mapping" && "assessment" in res.item && res.item.assessment) {
          setAssessment(res.item.assessment);
        }
      })
      .catch(() => {
        // Reviewer auth may be required on first check; inline prompt handles it on action
      });
    return () => {
      mounted = false;
    };
  }, [activeRecord?.id, data.case.id, data.asOf]);

  async function handleAssess() {
    if (!activeRecord || activeRecord.kind === "candidate") return;
    const authorized = await onRequireReviewerLogin(() => void handleAssess());
    if (!authorized) return;
    setAssessing(true);
    setFormError("");
    try {
      const scope = {
        caseId: data.case.id,
        asOf: data.asOf,
        ...(activeAgentRun?.reviewId === activeRecord.id ? { taskId: activeAgentRun.taskId } : {}),
      };
      const res = await api.assessReview(activeRecord.id, scope);
      setAssessment(res);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setAssessing(false);
    }
  }

  async function submitDecision(decision: DecisionType) {
    if (!activeRecord) return;
    if (!reason.trim()) {
      setFormError("请填写复核理由。");
      return;
    }
    setSubmitting(true);
    setFormError("");
    try {
      if (inlineSecret.trim()) {
        await api.login(inlineSecret.trim());
      } else {
        const authorized = await onRequireReviewerLogin(() => void submitDecision(decision));
        if (!authorized) {
          setSubmitting(false);
          return;
        }
      }
      const scope = {
        caseId: data.case.id,
        asOf: data.asOf,
        ...(activeAgentRun?.reviewId === activeRecord.id ? { taskId: activeAgentRun.taskId } : {}),
      };
      await api.decideReview(activeRecord.kind, activeRecord.id, scope, {
        decision,
        reason: reason.trim(),
      });
      setFilter("all");
      await onRefreshWorkbench();
      onNotify("复核签核决定已记录，知识状态已更新。");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setNeedInlineSecret(true);
      }
      setFormError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSuccessorSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRecord) return;
    const authorized = await onRequireReviewerLogin(() => void handleSuccessorSubmit(e));
    if (!authorized) return;

    const parseIds = (raw: string) =>
      raw
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);

    setSuccSubmitting(true);
    setSuccError("");
    try {
      const created = await api.createProposal({
        caseId: data.case.id,
        asOf: data.asOf,
        supersedes: activeRecord.id,
        term: activeRecord.term,
        concept: succConcept.trim(),
        rationale: succRationale.trim(),
        evidenceIds: parseIds(succEvidenceIds),
        counterEvidenceIds: parseIds(succCounterIds),
        affectedObservationIds: activeRecord.affectedObservationIds,
        sourceId: succSourceId || undefined,
        effectiveFrom: succFrom || undefined,
        effectiveTo: succTo || undefined,
      });
      setFilter("all");
      await onRefreshWorkbench();
      setSelectedId(created.id);
      onNotify("已提交替代映射提案，待人工复核。");
    } catch (err) {
      setSuccError(errorMessage(err));
    } finally {
      setSuccSubmitting(false);
    }
  }

  const canDecide = activeRecord && !staleWarning && (activeRecord.status ?? "pending") === "pending";

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="text-[14px] font-semibold text-[var(--accent)]">
            {data.case.company}（{data.case.ticker}）
          </div>
          <h1 className="text-[length:var(--text-h1)] font-bold tracking-tight text-[var(--text-primary)]">
            人工复核与知识演进队列
          </h1>
          <p className="text-[14px] text-[var(--text-secondary)]">
            依据正反证据与影响评估进行签核，形成可回溯、可替代演进的术语与口径知识
          </p>
        </div>

        <div
          role="group"
          aria-label="复核状态筛选"
          className="inline-flex rounded-xl bg-[var(--bg-surface-subtle)] p-1 border border-[var(--border-subtle)] self-start"
        >
          <button
            type="button"
            aria-pressed={filter === "pending"}
            onClick={() => setFilter("pending")}
            className={`rounded-lg px-3.5 min-h-[38px] text-[13px] font-medium ${
              filter === "pending"
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                : "text-[var(--text-secondary)]"
            }`}
          >
            待复核（{records.filter((r) => (r.status ?? "pending") === "pending").length}）
          </button>
          <button
            type="button"
            aria-pressed={filter === "all"}
            onClick={() => setFilter("all")}
            className={`rounded-lg px-3.5 min-h-[38px] text-[13px] font-medium ${
              filter === "all"
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                : "text-[var(--text-secondary)]"
            }`}
          >
            全部记录（{records.length}）
          </button>
        </div>
      </div>

      {activeAgentRun?.reviewId ? (
        <div className="hig-card p-4 border-[var(--accent)] bg-[var(--accent-soft)] flex flex-wrap items-center justify-between gap-3">
          <div className="text-[14px] text-[var(--text-primary)]">
            当前智能体会话已请求人工复核提案 <code className="font-semibold">{activeAgentRun.reviewId}</code>
          </div>
          <button
            type="button"
            onClick={() => {
              setFilter("all");
              setSelectedId(activeAgentRun.reviewId!);
            }}
            className="rounded-lg bg-[var(--accent)] px-3.5 min-h-[36px] text-[13px] font-medium text-[var(--accent-fg)]"
          >
            定位至该提案
          </button>
        </div>
      ) : null}

      {visibleRecords.length === 0 ? (
        <div className="hig-card p-10 text-center space-y-2">
          <p className="text-[15px] font-medium text-[var(--text-primary)]">
            {filter === "pending" ? "当前截止日下没有待人工复核的提案" : "当前案例尚无复核记录"}
          </p>
          {filter === "pending" && records.length > 0 ? (
            <button
              type="button"
              onClick={() => setFilter("all")}
              className="text-[14px] font-medium text-[var(--accent)] hover:underline"
            >
              查看全部 {records.length} 条历史记录
            </button>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] gap-6 items-start">
          {/* Left Priority List */}
          <section aria-label="提案优先级列表" className="hig-card overflow-hidden">
            <ul className="divide-y divide-[var(--border-subtle)]">
              {visibleRecords.map((item, idx) => {
                const q = queueById.get(item.id);
                const selected = item.id === selectedId;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={`hig-transition w-full text-left p-4 space-y-2.5 ${
                        selected ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[12px] font-semibold text-[var(--text-secondary)]">
                          #{idx + 1} {item.kind === "candidate" ? "候选金额复核" : "术语映射复核"}
                        </span>
                        <StatusBadge status={item.status ?? "pending"} />
                      </div>
                      <div className="text-[15px] font-semibold leading-snug text-[var(--text-primary)]">
                        {item.term}
                      </div>
                      <div className="text-[13px] text-[var(--text-secondary)]">
                        拟对应概念：{item.kind === "candidate" ? item.concept : `${item.concept}（${metricName(item.concept)}）`}
                      </div>

                      {q ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1 text-[12px] text-[var(--text-secondary)]">
                          <span className="tabular inline-flex items-center gap-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2 py-0.5">
                            <Scales size={13} aria-hidden="true" />
                            优先级 {q.priority.toFixed(2)}
                          </span>
                          {q.blockedInputs.length > 0 ? (
                            <span className="rounded-md bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)] px-2 py-0.5 font-medium">
                              阻塞 {q.blockedInputs.join("、")}
                            </span>
                          ) : null}
                          <span className="tabular inline-flex items-center gap-1">
                            <Clock size={13} aria-hidden="true" />
                            约 {q.estimatedSeconds} 秒
                          </span>
                        </div>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Right Workspace Detail */}
          {activeRecord ? (
            <section aria-label="复核工作台详情" className="hig-card p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
                <div className="space-y-1.5 min-w-0">
                  <div className="text-[13px] font-medium text-[var(--text-secondary)]">
                    提案编号 <code className="font-mono">{activeRecord.id}</code>
                  </div>
                  <h2 className="text-[20px] font-bold text-[var(--text-primary)] leading-snug">
                    {activeRecord.term}
                  </h2>
                  <div className="text-[14px] text-[var(--text-secondary)]">
                    目标概念：
                    <span className="font-semibold text-[var(--text-primary)]">
                      {activeRecord.kind === "candidate"
                        ? activeRecord.concept
                        : `${metricName(activeRecord.concept)}（${activeRecord.concept}）`}
                    </span>
                  </div>
                </div>
                <StatusBadge status={activeRecord.status ?? "pending"} />
              </div>

              {activeQueueMeta ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
                  <div className="rounded-xl bg-[var(--bg-surface-subtle)] p-3">
                    <div className="text-[12px] text-[var(--text-secondary)]">排程优先级</div>
                    <div className="tabular font-semibold text-[var(--text-primary)] mt-0.5">
                      {activeQueueMeta.priority.toFixed(3)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[var(--bg-surface-subtle)] p-3">
                    <div className="text-[12px] text-[var(--text-secondary)]">受影响已存底稿</div>
                    <div className="tabular font-semibold text-[var(--text-primary)] mt-0.5">
                      {activeQueueMeta.impactCount} 份
                    </div>
                  </div>
                  <div className="rounded-xl bg-[var(--bg-surface-subtle)] p-3">
                    <div className="text-[12px] text-[var(--text-secondary)]">阻塞公式指标</div>
                    <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                      {activeQueueMeta.blockedInputs.length ? activeQueueMeta.blockedInputs.join("、") : "无"}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[var(--bg-surface-subtle)] p-3">
                    <div className="text-[12px] text-[var(--text-secondary)]">就绪状态</div>
                    <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                      {activeQueueMeta.ready ? "可立即裁决" : "仍缺独立证据"}
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="space-y-2">
                <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">提议依据与口径说明</h3>
                <p className="text-[15px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-line">
                  {activeRecord.rationale}
                </p>
              </div>

              {/* Support vs Counter Evidence */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4 space-y-2.5">
                  <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                    支持证据（{activeRecord.evidenceIds.length}）
                  </h3>
                  {activeRecord.evidenceIds.length ? (
                    <div className="flex flex-wrap gap-2">
                      {activeRecord.evidenceIds.map((id, idx) => (
                        <EvidenceChip
                          key={id}
                          evidenceId={id}
                          evidenceIndex={data.evidenceIndex}
                          fallbackIndex={idx}
                          onOpen={onOpenEvidence}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-[13px] text-[var(--text-secondary)]">暂无支持证据</p>
                  )}
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4 space-y-2.5">
                  <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                    反例与约束证据（{activeRecord.counterEvidenceIds?.length ?? 0}）
                  </h3>
                  {activeRecord.counterEvidenceIds?.length ? (
                    <div className="flex flex-wrap gap-2">
                      {activeRecord.counterEvidenceIds.map((id, idx) => (
                        <EvidenceChip
                          key={id}
                          evidenceId={id}
                          evidenceIndex={data.evidenceIndex}
                          fallbackIndex={idx}
                          onOpen={onOpenEvidence}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-[13px] text-[var(--text-secondary)]">未登记反例证据</p>
                  )}
                </div>
              </div>

              {/* Ontology Assessment Panel */}
              {activeRecord.kind === "mapping" ? (
                <div className="rounded-xl border border-[var(--border-subtle)] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <ShieldCheck size={18} className="text-[var(--accent)]" aria-hidden="true" />
                      <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">采用条件与下游影响评估</h3>
                    </div>
                    <button
                      type="button"
                      disabled={assessing}
                      onClick={handleAssess}
                      className="hig-transition rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3.5 min-h-[36px] text-[13px] font-medium hover:bg-[var(--bg-hover)]"
                    >
                      {assessing ? "评估中" : assessment ? "重新评估条件" : "运行条件评估"}
                    </button>
                  </div>

                  {assessment ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <StatusBadge
                          status={assessment.verdict === "eligible" ? "accepted" : "needs-evidence"}
                          labelOverride={assessment.verdict === "eligible" ? "具备采用条件" : "存在未满足约束"}
                        />
                        {assessment.metrics?.length ? (
                          <span className="text-[13px] text-[var(--text-secondary)]">
                            涉及指标：{assessment.metrics.map(metricName).join("、")}
                          </span>
                        ) : null}
                      </div>
                      {assessment.checks?.length ? (
                        <ul className="space-y-2">
                          {assessment.checks.map((check, i) => (
                            <li
                              key={i}
                              className="flex items-center justify-between gap-3 rounded-lg bg-[var(--bg-surface-subtle)] px-3 py-2 text-[13px]"
                            >
                              <span className="text-[var(--text-primary)]">{check.label}</span>
                              <span
                                className={`inline-flex items-center gap-1 font-medium shrink-0 ${
                                  check.passed ? "text-[var(--status-success-fg)]" : "text-[var(--status-warning-fg)]"
                                }`}
                              >
                                <CheckCircle size={14} weight="fill" aria-hidden="true" />
                                {check.passed ? "满足" : "待补充"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-[13px] text-[var(--text-secondary)]">
                      点击「运行条件评估」可验证计量口径定义、原文页定位与独立性约束。
                    </p>
                  )}
                </div>
              ) : null}

              {/* Existing Decision Record */}
              {activeRecord.reviewer ? (
                <div className="rounded-xl bg-[var(--bg-surface-subtle)] p-4 space-y-1.5">
                  <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                    签核记录：{activeRecord.reviewer}（{displayDate(activeRecord.reviewedAt)}）
                  </div>
                  {activeRecord.reason ? (
                    <p className="text-[14px] text-[var(--text-secondary)]">{activeRecord.reason}</p>
                  ) : null}
                </div>
              ) : null}

              {staleWarning ? (
                <p className="rounded-xl bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)] px-4 py-3 text-[14px]">
                  该提案已有更新修订，请在新修订所在的知识截止日范围中裁决。
                </p>
              ) : null}

              {/* Human Decision Form (High-impact: NO toolautosubmit) */}
              {canDecide ? (
                <form
                  onSubmit={(e) => e.preventDefault()}
                  {...({
                    toolname: "mingzheng_submit_review_decision",
                    tooldescription: "Record a human reviewer decision (accept, reject, or request-evidence) with justification.",
                  } as Record<string, string>)}
                  className="pt-4 border-t border-[var(--border-subtle)] space-y-3"
                >
                  {needInlineSecret ? (
                    <label className="block space-y-1.5">
                      <span className="block text-[13px] font-medium text-[var(--text-secondary)]">审阅密钥</span>
                      <input
                        type="password"
                        name="secret"
                        value={inlineSecret}
                        onChange={(e) => setInlineSecret(e.target.value)}
                        autoComplete="current-password"
                        className="hig-input"
                      />
                    </label>
                  ) : null}

                  <label className="block space-y-1.5">
                    <span className="block text-[14px] font-semibold text-[var(--text-primary)]">
                      人工签核决定理由
                    </span>
                    <textarea
                      name="reason"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      maxLength={2000}
                      required
                      placeholder="说明采信依据、口径边界或需要补充的材料要求"
                      className="hig-textarea"
                    />
                  </label>

                  {formError ? (
                    <p role="alert" className="text-[14px] text-[var(--status-danger-fg)]">
                      {formError}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void submitDecision("accept")}
                      className="hig-transition touch-target rounded-xl bg-[var(--accent)] px-4 min-h-[44px] text-[14px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                    >
                      批准采用
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void submitDecision("request-evidence")}
                      className="hig-transition touch-target rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 min-h-[44px] text-[14px] font-medium hover:bg-[var(--bg-hover)]"
                    >
                      要求补证
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void submitDecision("reject")}
                      className="hig-transition touch-target rounded-xl border border-[var(--status-danger-fg)]/40 bg-[var(--status-danger-bg)] px-4 min-h-[44px] text-[14px] font-semibold text-[var(--status-danger-fg)]"
                    >
                      驳回映射
                    </button>
                  </div>
                </form>
              ) : null}

              {/* Successor Evolution Proposal */}
              {!staleWarning && activeRecord.kind === "mapping" && activeRecord.status === "accepted" ? (
                <details className="rounded-xl border border-[var(--border-subtle)] p-4">
                  <summary className="cursor-pointer text-[14px] font-semibold text-[var(--text-primary)]">
                    提交替代演进映射（supersedes）
                  </summary>
                  <form onSubmit={handleSuccessorSubmit} className="mt-4 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block space-y-1">
                        <span className="text-[13px] font-medium text-[var(--text-secondary)]">原文术语</span>
                        <input value={activeRecord.term} readOnly className="hig-input opacity-75" />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[13px] font-medium text-[var(--text-secondary)]">目标概念</span>
                        <input
                          value={succConcept}
                          onChange={(e) => setSuccConcept(e.target.value)}
                          required
                          className="hig-input"
                        />
                      </label>
                    </div>
                    <label className="block space-y-1">
                      <span className="text-[13px] font-medium text-[var(--text-secondary)]">替换理由</span>
                      <textarea
                        value={succRationale}
                        onChange={(e) => setSuccRationale(e.target.value)}
                        required
                        className="hig-textarea"
                      />
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block space-y-1">
                        <span className="text-[13px] font-medium text-[var(--text-secondary)]">支持证据 ID（每行一个）</span>
                        <textarea
                          value={succEvidenceIds}
                          onChange={(e) => setSuccEvidenceIds(e.target.value)}
                          required
                          className="hig-textarea font-mono text-[13px]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[13px] font-medium text-[var(--text-secondary)]">反例证据 ID（每行一个）</span>
                        <textarea
                          value={succCounterIds}
                          onChange={(e) => setSuccCounterIds(e.target.value)}
                          className="hig-textarea font-mono text-[13px]"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="block space-y-1">
                        <span className="text-[13px] font-medium text-[var(--text-secondary)]">披露来源</span>
                        <select value={succSourceId} onChange={(e) => setSuccSourceId(e.target.value)} className="hig-select">
                          <option value="">不限于单份原件</option>
                          {data.documents.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.title}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[13px] font-medium text-[var(--text-secondary)]">适用起始日</span>
                        <input type="date" value={succFrom} onChange={(e) => setSuccFrom(e.target.value)} className="hig-input" />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[13px] font-medium text-[var(--text-secondary)]">适用结束日</span>
                        <input type="date" value={succTo} onChange={(e) => setSuccTo(e.target.value)} className="hig-input" />
                      </label>
                    </div>
                    {succError ? <p className="text-[14px] text-[var(--status-danger-fg)]">{succError}</p> : null}
                    <button
                      type="submit"
                      disabled={succSubmitting}
                      className="hig-transition rounded-xl bg-[var(--accent)] px-4 min-h-[40px] text-[14px] font-semibold text-[var(--accent-fg)]"
                    >
                      {succSubmitting ? "提交中" : "提交演进提案"}
                    </button>
                  </form>
                </details>
              ) : null}
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
