import { useState } from "react";
import { ArrowSquareOut, BookmarkSimple, ClockCounterClockwise, FolderOpen, GitDiff, Info } from "@phosphor-icons/react";
import {
  DOCUMENT_KIND_LABELS,
  FORMULA_METRICS,
  displayDate,
  displayPeriod,
  formatMoney,
  formatMoneyText,
  metricName,
  resultSummary,
  safeExternalUrl,
} from "../lib/format";
import type { Metric, WorkbenchResponse } from "../types/api";
import { EvidenceChip } from "./EvidenceChip";
import { ProfitWaterfall } from "./ProfitWaterfall";
import { StatusBadge } from "./StatusBadge";

interface OverviewViewProps {
  data: WorkbenchResponse;
  saving: boolean;
  onSaveDraft: () => void;
  onOpenSavedResults: () => void;
  onOpenEvidence: (evidenceId: string, context?: { metric: Metric; ids: string[]; title: string; reason: string }) => void;
  onNavigateCompare: () => void;
  onSelectAsOf: (asOf: string) => void;
}

export function OverviewView({
  data,
  saving,
  onSaveDraft,
  onOpenSavedResults,
  onOpenEvidence,
  onNavigateCompare,
  onSelectAsOf,
}: OverviewViewProps) {
  const [unitMode, setUnitMode] = useState<"compact" | "exact">("compact");

  const { result } = data;
  const summary = resultSummary(result);
  const formattedSummary = formatMoney(summary.value, "元", true);

  const requiredItems = FORMULA_METRICS.map(
    (metric) =>
      result.items.find((item) => item.metric === metric) ?? {
        metric,
        status: "missing" as const,
        observations: [],
        observationIds: [],
        evidenceIds: [],
        reason: "截至当前知识日期，尚未收录该指标的可采信披露。",
      },
  );
  const optionalItems = result.items.filter(
    (item) => !FORMULA_METRICS.includes(item.metric) && (item.status === "known" || item.evidenceIds.length > 0),
  );

  const contributions = [
    { label: "剔除非经常性补助", value: result.contributions?.subsidy },
    { label: "剔除内部研发资本化", value: result.contributions?.capitalization },
    { label: "加回自行开发资产摊销", value: result.contributions?.amortization },
  ].filter((c): c is { label: string; value: string } => c.value !== undefined);

  const sortedDocuments = [...data.documents].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

  function openMetricEvidence(metric: Metric) {
    const item = result.items.find((entry) => entry.metric === metric);
    if (!item?.evidenceIds.length) return;
    onOpenEvidence(item.evidenceIds[0], {
      metric,
      ids: item.evidenceIds,
      title: metricName(metric),
      reason: item.reason,
    });
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 mb-2">
            <span className="text-[14px] font-semibold text-[var(--accent)]">
              {data.case.company}
            </span>
            <span className="font-mono text-[13px] rounded-md bg-[var(--bg-surface-subtle)] px-2 py-0.5 text-[var(--text-secondary)]">
              {data.case.ticker}
            </span>
            <span className="text-[13px] text-[var(--text-secondary)]">
              {displayPeriod(data.case.period)}
            </span>
          </div>
          <h1 className="text-[length:var(--text-h1)] font-bold tracking-tight text-[var(--text-primary)] leading-tight">
            税前利润情景审查
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onNavigateCompare}
            className="hig-transition touch-target inline-flex items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 min-h-[44px] text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <GitDiff size={17} aria-hidden="true" />
            <span>对照披露时点</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={onSaveDraft}
            className="hig-transition touch-target inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 min-h-[44px] text-[14px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <BookmarkSimple size={17} weight="fill" aria-hidden="true" />
            <span>{saving ? "保存中" : "保存底稿"}</span>
          </button>
        </div>
      </div>

      {/* Main Two-Column Content */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-6 items-start">
        <div className="space-y-6 min-w-0">
          {/* Scenario Summary + Waterfall Card */}
          <section aria-label="税前利润情景摘要" className="hig-card p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-[15px] font-semibold text-[var(--text-secondary)]">
                    {summary.label}
                  </h2>
                  <StatusBadge
                    status={summary.full ? "known" : "missing"}
                    labelOverride={summary.full ? "完整可算" : "存在缺项"}
                  />
                </div>
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="tabular text-[length:var(--text-display)] font-bold tracking-tight text-[var(--text-primary)] leading-none">
                    {formattedSummary.number}
                  </span>
                  {formattedSummary.unit ? (
                    <span className="text-[16px] font-medium text-[var(--text-secondary)]">
                      {formattedSummary.unit}
                    </span>
                  ) : null}
                </div>
                <p className="text-[13px] text-[var(--text-secondary)]">
                  {summary.full
                    ? "已取得公式全部四项经核验披露金额。"
                    : `当前仍待补证：${result.missing.map((m) => metricName(m.metric)).join("、")}`}
                </p>
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3.5 py-2.5">
                <div className="text-[12px] text-[var(--text-secondary)] mb-1">核验公式</div>
                <code className="text-[13px] font-medium text-[var(--text-primary)]">
                  P* = P − S<sub>nr</sub> − C + A
                </code>
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--border-subtle)]">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-[13px] font-medium text-[var(--text-secondary)]">
                  调整构成瀑布桥图（点击柱体可查阅对应原文依据）
                </span>
              </div>
              <ProfitWaterfall result={result} onSelectMetric={openMetricEvidence} />
            </div>
          </section>

          {/* Metric Breakdown Card */}
          <section aria-label="利润调整明细" className="hig-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[var(--border-subtle)]">
              <div>
                <h2 className="text-[18px] font-semibold text-[var(--text-primary)]">利润调整明细</h2>
                <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
                  逐项核对计量口径、采用金额与原始披露依据
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="金额显示单位"
                  className="inline-flex rounded-lg bg-[var(--bg-surface-subtle)] p-1 border border-[var(--border-subtle)]"
                >
                  <button
                    type="button"
                    aria-pressed={unitMode === "compact"}
                    onClick={() => setUnitMode("compact")}
                    className={`rounded-md px-2.5 min-h-[32px] text-[12px] font-medium ${
                      unitMode === "compact"
                        ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    万元视图
                  </button>
                  <button
                    type="button"
                    aria-pressed={unitMode === "exact"}
                    onClick={() => setUnitMode("exact")}
                    className={`rounded-md px-2.5 min-h-[32px] text-[12px] font-medium ${
                      unitMode === "exact"
                        ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    精确元值
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onOpenSavedResults}
                  className="hig-transition touch-target inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 min-h-[40px] text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <FolderOpen size={16} aria-hidden="true" />
                  <span>已保存底稿（{data.savedCount ?? 0}）</span>
                </button>
              </div>
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[13px] font-semibold text-[var(--text-secondary)]">
                    <th scope="col" className="py-3 pl-5 pr-3">分项与口径说明</th>
                    <th scope="col" className="py-3 px-3 text-right whitespace-nowrap">采用金额</th>
                    <th scope="col" className="py-3 px-3 whitespace-nowrap">状态</th>
                    <th scope="col" className="py-3 pl-3 pr-5 whitespace-nowrap">披露依据</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {requiredItems.map((item) => (
                    <tr key={item.metric} className="hover:bg-[var(--bg-hover)] align-top">
                      <td className="py-4 pl-5 pr-3">
                        <div className="flex items-center gap-2.5">
                          <code className="inline-flex items-center justify-center min-w-[42px] rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-1.5 py-0.5 text-[12px] font-semibold text-[var(--accent)]">
                            {item.metric}
                          </code>
                          <span className="text-[15px] font-semibold text-[var(--text-primary)]">
                            {metricName(item.metric)}
                          </span>
                        </div>
                        {item.reason ? (
                          <p className="mt-1.5 ml-[52px] text-[13px] leading-relaxed text-[var(--text-secondary)] max-w-[54ch]">
                            {item.reason}
                          </p>
                        ) : null}
                      </td>
                      <td className="py-4 px-3 text-right whitespace-nowrap">
                        <span className="tabular text-[15px] font-semibold text-[var(--text-primary)]">
                          {item.status === "known"
                            ? formatMoneyText(item.value, item.unit ?? "元", unitMode === "compact")
                            : "—"}
                        </span>
                      </td>
                      <td className="py-4 px-3 whitespace-nowrap">
                        <StatusBadge status={item.status} />
                      </td>
                      <td className="py-4 pl-3 pr-5">
                        {item.evidenceIds.length ? (
                          <div className="flex flex-wrap gap-1.5">
                            {item.evidenceIds.map((id, idx) => (
                              <EvidenceChip
                                key={id}
                                evidenceId={id}
                                evidenceIndex={data.evidenceIndex}
                                fallbackIndex={idx}
                                onOpen={(evId) =>
                                  onOpenEvidence(evId, {
                                    metric: item.metric,
                                    ids: item.evidenceIds,
                                    title: metricName(item.metric),
                                    reason: item.reason,
                                  })
                                }
                              />
                            ))}
                          </div>
                        ) : (
                          <span className="text-[13px] text-[var(--text-tertiary)]">暂无来源</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards (eliminates cramped 6-char wrapping & horizontal scroll) */}
            <div className="md:hidden divide-y divide-[var(--border-subtle)]">
              {requiredItems.map((item) => (
                <article key={item.metric} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <code className="inline-flex items-center justify-center min-w-[40px] rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-1.5 py-0.5 text-[12px] font-semibold text-[var(--accent)]">
                        {item.metric}
                      </code>
                      <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">
                        {metricName(item.metric)}
                      </h3>
                    </div>
                    <StatusBadge status={item.status} />
                  </div>

                  <div className="flex items-baseline justify-between gap-2 rounded-xl bg-[var(--bg-surface-subtle)] px-3.5 py-2.5">
                    <span className="text-[13px] text-[var(--text-secondary)]">采用金额</span>
                    <span className="tabular text-[16px] font-semibold text-[var(--text-primary)]">
                      {item.status === "known"
                        ? formatMoneyText(item.value, item.unit ?? "元", unitMode === "compact")
                        : "待补证"}
                    </span>
                  </div>

                  {item.reason ? (
                    <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">{item.reason}</p>
                  ) : null}

                  {item.evidenceIds.length ? (
                    <div className="flex flex-wrap gap-2">
                      {item.evidenceIds.map((id, idx) => (
                        <EvidenceChip
                          key={id}
                          evidenceId={id}
                          evidenceIndex={data.evidenceIndex}
                          fallbackIndex={idx}
                          onOpen={(evId) =>
                            onOpenEvidence(evId, {
                              metric: item.metric,
                              ids: item.evidenceIds,
                              title: metricName(item.metric),
                              reason: item.reason,
                            })
                          }
                        />
                      ))}
                    </div>
                  ) : null}
                </article>
              ))}
            </div>

            {/* Contributions Footer */}
            {contributions.length > 0 ? (
              <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-5 py-3 flex flex-wrap gap-x-6 gap-y-2 text-[13px]">
                {contributions.map((c) => (
                  <div key={c.label} className="flex items-center gap-2">
                    <span className="text-[var(--text-secondary)]">{c.label}</span>
                    <span className="tabular font-semibold text-[var(--text-primary)]">
                      {formatMoneyText(c.value, "元", true)}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            {/* Optional Disclosed Metrics */}
            {optionalItems.length > 0 ? (
              <details className="border-t border-[var(--border-subtle)]">
                <summary className="cursor-pointer select-none px-5 py-3.5 text-[14px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                  其他已披露辅助指标（{optionalItems.length} 项）
                </summary>
                <div className="border-t border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
                  {optionalItems.map((item) => (
                    <div
                      key={item.metric}
                      className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <code className="text-[12px] font-semibold text-[var(--accent)]">{item.metric}</code>
                          <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                            {metricName(item.metric)}
                          </span>
                          <StatusBadge status={item.status} />
                        </div>
                        {item.reason ? (
                          <p className="text-[13px] text-[var(--text-secondary)]">{item.reason}</p>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 shrink-0">
                        <span className="tabular text-[14px] font-semibold text-[var(--text-primary)]">
                          {item.status === "known"
                            ? formatMoneyText(item.value, item.unit ?? "元", unitMode === "compact")
                            : "—"}
                        </span>
                        {item.evidenceIds.map((id, idx) => (
                          <EvidenceChip
                            key={id}
                            evidenceId={id}
                            evidenceIndex={data.evidenceIndex}
                            fallbackIndex={idx}
                            onOpen={(evId) =>
                              onOpenEvidence(evId, {
                                metric: item.metric,
                                ids: item.evidenceIds,
                                title: metricName(item.metric),
                                reason: item.reason,
                              })
                            }
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            ) : null}
          </section>
        </div>

        {/* Right Contextual Rail */}
        <aside aria-label="披露与案例上下文" className="space-y-5">
          <section className="hig-card p-5 space-y-4">
            <div className="flex items-center gap-2">
              <ClockCounterClockwise size={18} className="text-[var(--accent)]" aria-hidden="true" />
              <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">当前截止日纳入披露</h2>
            </div>

            {sortedDocuments.length > 0 ? (
              <ol className="space-y-3">
                {sortedDocuments.map((doc) => {
                  const extUrl = safeExternalUrl(doc.url);
                  const pubDate = displayDate(doc.publishedAt);
                  return (
                    <li
                      key={doc.id}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <time dateTime={pubDate} className="tabular text-[13px] font-medium text-[var(--text-secondary)]">
                          {pubDate}
                        </time>
                        <span className="rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2 py-0.5 text-[12px] font-medium text-[var(--text-primary)]">
                          {DOCUMENT_KIND_LABELS[doc.kind] ?? "公开披露"}
                        </span>
                      </div>
                      <div className="text-[14px] font-semibold leading-snug text-[var(--text-primary)]">
                        {doc.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => onSelectAsOf(pubDate)}
                          className="text-[13px] font-medium text-[var(--accent)] hover:underline"
                        >
                          切至该日视角
                        </button>
                        {extUrl ? (
                          <a
                            href={extUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] ml-auto"
                          >
                            <span>原始公告</span>
                            <ArrowSquareOut size={14} aria-hidden="true" />
                          </a>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="text-[14px] text-[var(--text-secondary)]">截至当前知识日期暂无纳入的披露。</p>
            )}
          </section>

          {data.case.description ? (
            <section className="hig-card p-5 space-y-2.5">
              <div className="flex items-center gap-2">
                <Info size={18} className="text-[var(--accent)]" aria-hidden="true" />
                <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">审查重点</h2>
              </div>
              <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
                {data.case.description}
              </p>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
