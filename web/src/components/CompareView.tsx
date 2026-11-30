import React, { useEffect, useState } from "react";
import { ArrowSquareOut, GitDiff } from "@phosphor-icons/react";
import { api, errorMessage } from "../lib/api";
import {
  FORMULA_METRICS,
  displayDate,
  formatMoneyText,
  metricName,
  resultSummary,
  safeExternalUrl,
} from "../lib/format";
import type { CompareResponse, WorkbenchResponse } from "../types/api";
import { EvidenceChip } from "./EvidenceChip";
import { StatusBadge } from "./StatusBadge";

interface CompareViewProps {
  data: WorkbenchResponse;
  onOpenEvidence: (evidenceId: string) => void;
}

export function CompareView({ data, onOpenEvidence }: CompareViewProps) {
  const [before, setBefore] = useState<string>(displayDate(data.priorAsOf || data.asOf));
  const [after, setAfter] = useState<string>(displayDate(data.asOf));
  const [onlyChanged, setOnlyChanged] = useState<boolean>(false);
  const [comparison, setComparison] = useState<CompareResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");

  useEffect(() => {
    const nextBefore = displayDate(data.priorAsOf || data.asOf);
    const nextAfter = displayDate(data.asOf);
    setBefore(nextBefore);
    setAfter(nextAfter);
    void fetchCompare(nextBefore, nextAfter);
  }, [data.case.id, data.priorAsOf, data.asOf]);

  async function fetchCompare(left: string, right: string) {
    if (!left || !right) return;
    if (left > right) {
      setError("基线截止日须早于或等于复核截止日。");
      setComparison(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const payload = await api.compare(data.case.id, left, right);
      setComparison(payload);
    } catch (err) {
      setError(errorMessage(err));
      setComparison(null);
    } finally {
      setLoading(false);
    }
  }

  function handleFormSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitPromise = fetchCompare(before, after);
    const nativeEvent = event.nativeEvent as SubmitEvent & {
      agentInvoked?: boolean;
      respondWith?: (p: Promise<unknown>) => void;
    };
    if (nativeEvent.agentInvoked && typeof nativeEvent.respondWith === "function") {
      nativeEvent.respondWith(
        api.compare(data.case.id, before, after).catch((err) => ({ error: errorMessage(err) })),
      );
    }
    void submitPromise;
  }

  const timeline = data.caseTimeline ?? [];
  const canPresetPair = timeline.length >= 2;
  const firstDoc = timeline[0];
  const latestDoc = timeline[timeline.length - 1];

  const allMetricKeys = comparison
    ? [
        ...new Set([
          ...comparison.changes.map((c) => c.metric),
          ...FORMULA_METRICS,
          ...comparison.before.items.map((i) => i.metric),
          ...comparison.after.items.map((i) => i.metric),
        ]),
      ]
    : [];

  const rows = comparison
    ? allMetricKeys.filter((metric) => {
        if (!onlyChanged) return true;
        return comparison.changes.some((c) => c.metric === metric);
      })
    : [];

  const beforeSummary = comparison ? resultSummary(comparison.before) : null;
  const afterSummary = comparison ? resultSummary(comparison.after) : null;

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <div className="text-[14px] font-semibold text-[var(--accent)]">
          {data.case.company}（{data.case.ticker}）
        </div>
        <h1 className="text-[length:var(--text-h1)] font-bold tracking-tight text-[var(--text-primary)]">
          披露时点对照
        </h1>
        <p className="text-[14px] text-[var(--text-secondary)]">
          对比不同知识截止日之间新增披露、证据口径变迁与对已保存底稿的影响
        </p>
      </div>

      {/* Declarative WebMCP Comparison Form */}
      <section className="hig-card p-5 space-y-4">
        <form
          onSubmit={handleFormSubmit}
          {...({
            toolname: "mingzheng_compare_form",
            tooldescription: "Compare financial review metrics between two disclosure cutoff dates for the active company.",
            toolautosubmit: "",
          } as Record<string, string>)}
          className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end"
        >
          <label className="block space-y-1.5">
            <span className="block text-[13px] font-medium text-[var(--text-secondary)]">基线截止日</span>
            <input
              type="date"
              name="before"
              value={before}
              onChange={(e) => setBefore(e.target.value)}
              required
              className="hig-input tabular"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="block text-[13px] font-medium text-[var(--text-secondary)]">复核截止日</span>
            <input
              type="date"
              name="after"
              value={after}
              onChange={(e) => setAfter(e.target.value)}
              required
              className="hig-input tabular"
            />
          </label>

          <button
            type="submit"
            className="hig-transition touch-target inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 min-h-[44px] text-[14px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <GitDiff size={17} aria-hidden="true" />
            <span>开始对照</span>
          </button>
        </form>

        {canPresetPair && firstDoc && latestDoc ? (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">推荐对照</span>
            <button
              type="button"
              onClick={() => {
                const b = displayDate(firstDoc.publishedAt);
                const a = displayDate(latestDoc.publishedAt);
                setBefore(b);
                setAfter(a);
                void fetchCompare(b, a);
              }}
              className="hig-transition rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 min-h-[34px] text-[13px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              {displayDate(firstDoc.publishedAt)} 初次披露 对比 {displayDate(latestDoc.publishedAt)} 后续披露
            </button>
          </div>
        ) : null}
      </section>

      {error ? (
        <p role="alert" className="rounded-xl border border-[var(--status-danger-fg)] bg-[var(--status-danger-bg)] px-4 py-3 text-[14px] text-[var(--status-danger-fg)]">
          {error}
        </p>
      ) : null}

      {loading ? (
        <div className="hig-card p-8 text-center text-[14px] text-[var(--text-secondary)]" role="status">
          正在对比两个知识时点的披露状态…
        </div>
      ) : comparison && beforeSummary && afterSummary ? (
        <div className="space-y-6">
          {/* Delta KPI Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="hig-card p-4 space-y-1.5">
              <div className="text-[13px] text-[var(--text-secondary)]">
                基线时点（{displayDate(comparison.previousAsOf)}）
              </div>
              <div className="tabular text-[22px] font-bold text-[var(--text-primary)]">
                {formatMoneyText(beforeSummary.value, "元", true)}
              </div>
              <div className="text-[13px] text-[var(--text-secondary)]">
                {beforeSummary.label}{beforeSummary.full ? "" : "（尚待补证）"}
              </div>
            </div>

            <div className="hig-card p-4 space-y-1.5">
              <div className="text-[13px] text-[var(--text-secondary)]">
                复核时点（{displayDate(comparison.asOf)}）
              </div>
              <div className="tabular text-[22px] font-bold text-[var(--text-primary)]">
                {formatMoneyText(afterSummary.value, "元", true)}
              </div>
              <div className="text-[13px] text-[var(--text-secondary)]">
                {afterSummary.label}{afterSummary.full ? "" : "（尚待补证）"}
              </div>
            </div>

            <div className="hig-card p-4 space-y-1.5">
              <div className="text-[13px] text-[var(--text-secondary)]">差异摘要</div>
              <div className="tabular text-[22px] font-bold text-[var(--text-primary)]">
                {comparison.delta !== undefined
                  ? formatMoneyText(comparison.delta, "元", true)
                  : comparison.subtotalDelta !== undefined
                    ? `小计变动 ${formatMoneyText(comparison.subtotalDelta, "元", true)}`
                    : "待完整计算"}
              </div>
              <div className="text-[13px] text-[var(--text-secondary)]">
                变动分项 {comparison.changes.length} 项，新增披露 {comparison.impact.documents.length} 份
              </div>
            </div>
          </div>

          {/* Diff Table */}
          <section className="hig-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[var(--border-subtle)]">
              <div>
                <h2 className="text-[18px] font-semibold text-[var(--text-primary)]">分项演变明细</h2>
                <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
                  展示各财务分项的采用状态、金额变动及对应原文证据页
                </p>
              </div>
              <div
                role="group"
                aria-label="差异筛选"
                className="inline-flex rounded-lg bg-[var(--bg-surface-subtle)] p-1 border border-[var(--border-subtle)]"
              >
                <button
                  type="button"
                  aria-pressed={!onlyChanged}
                  onClick={() => setOnlyChanged(false)}
                  className={`rounded-md px-3 min-h-[34px] text-[13px] font-medium ${
                    !onlyChanged ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]" : "text-[var(--text-secondary)]"
                  }`}
                >
                  全部指标（{allMetricKeys.length}）
                </button>
                <button
                  type="button"
                  aria-pressed={onlyChanged}
                  onClick={() => setOnlyChanged(true)}
                  className={`rounded-md px-3 min-h-[34px] text-[13px] font-medium ${
                    onlyChanged ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]" : "text-[var(--text-secondary)]"
                  }`}
                >
                  仅看变化（{comparison.changes.length}）
                </button>
              </div>
            </div>

            {rows.length > 0 ? (
              <div className="divide-y divide-[var(--border-subtle)]">
                {rows.map((metric) => {
                  const left = comparison.before.items.find((i) => i.metric === metric);
                  const right = comparison.after.items.find((i) => i.metric === metric);
                  const changed = comparison.changes.some((c) => c.metric === metric);
                  const stateChanged = left?.status !== right?.status || left?.value !== right?.value;
                  const sourceChanged = (left?.evidenceIds ?? []).join("/") !== (right?.evidenceIds ?? []).join("/");
                  const changeTitle = stateChanged
                    ? "金额或采用状态变化"
                    : sourceChanged
                      ? "披露证据更新"
                      : right && right.status !== "known"
                        ? "仍待补证"
                        : "保持一致";

                  return (
                    <article
                      key={metric}
                      className={`p-5 grid grid-cols-1 lg:grid-cols-[200px_1fr_1fr_1.2fr] gap-4 items-start ${
                        changed ? "bg-[var(--accent-soft)]/35" : ""
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <code className="rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] px-1.5 py-0.5 text-[12px] font-semibold text-[var(--accent)]">
                            {metric}
                          </code>
                          <span className="text-[15px] font-semibold text-[var(--text-primary)]">
                            {metricName(metric)}
                          </span>
                        </div>
                        <div className="text-[13px] font-medium text-[var(--text-secondary)]">{changeTitle}</div>
                      </div>

                      <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                        <div className="text-[12px] text-[var(--text-secondary)]">基线时点</div>
                        {left ? (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="tabular text-[15px] font-semibold text-[var(--text-primary)]">
                                {left.status === "known" ? formatMoneyText(left.value, left.unit ?? "元", false) : "—"}
                              </span>
                              <StatusBadge status={left.status} />
                            </div>
                            {left.evidenceIds.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {left.evidenceIds.map((id, idx) => (
                                  <EvidenceChip
                                    key={id}
                                    evidenceId={id}
                                    evidenceIndex={comparison.evidenceIndex}
                                    fallbackIndex={idx}
                                    onOpen={onOpenEvidence}
                                  />
                                ))}
                              </div>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-[13px] text-[var(--text-tertiary)]">无记录</span>
                        )}
                      </div>

                      <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                        <div className="text-[12px] text-[var(--text-secondary)]">复核时点</div>
                        {right ? (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="tabular text-[15px] font-semibold text-[var(--text-primary)]">
                                {right.status === "known" ? formatMoneyText(right.value, right.unit ?? "元", false) : "—"}
                              </span>
                              <StatusBadge status={right.status} />
                            </div>
                            {right.evidenceIds.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {right.evidenceIds.map((id, idx) => (
                                  <EvidenceChip
                                    key={id}
                                    evidenceId={id}
                                    evidenceIndex={comparison.evidenceIndex}
                                    fallbackIndex={idx}
                                    onOpen={onOpenEvidence}
                                  />
                                ))}
                              </div>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-[13px] text-[var(--text-tertiary)]">无记录</span>
                        )}
                      </div>

                      <div className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
                        {right?.reason || "两个知识日期之间披露状态未发生变动。"}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="p-8 text-center text-[14px] text-[var(--text-secondary)]">
                选定日期区间内没有发生变动的分项。
              </div>
            )}
          </section>

          {/* Newly Introduced Disclosures */}
          {comparison.impact.documents.length > 0 ? (
            <section className="hig-card p-5 space-y-3">
              <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">新增披露及影响底稿</h2>
              <ul className="divide-y divide-[var(--border-subtle)]">
                {comparison.impact.documents.map((doc, idx) => {
                  const imp = comparison.impact.sources[idx];
                  const extUrl = safeExternalUrl(doc.url);
                  return (
                    <li key={doc.id} className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="text-[15px] font-semibold text-[var(--text-primary)]">{doc.title}</div>
                        <div className="text-[13px] text-[var(--text-secondary)]">
                          发布日期 {displayDate(doc.publishedAt)}
                          {imp?.metrics?.length ? `，涉及指标：${imp.metrics.map(metricName).join("、")}` : ""}
                          {imp?.resultIds?.length ? `，关联已存底稿 ${imp.resultIds.length} 份` : ""}
                        </div>
                      </div>
                      {extUrl ? (
                        <a
                          href={extUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hig-transition inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3.5 min-h-[38px] text-[13px] font-medium hover:bg-[var(--bg-hover)]"
                        >
                          <span>打开原件</span>
                          <ArrowSquareOut size={15} aria-hidden="true" />
                        </a>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
