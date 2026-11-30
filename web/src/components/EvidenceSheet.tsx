import { useEffect, useState } from "react";
import { ArrowSquareOut, MagnifyingGlassMinus, MagnifyingGlassPlus } from "@phosphor-icons/react";
import { api, errorMessage } from "../lib/api";
import { displayDate, formatEvidenceChipLabel, safeExternalUrl } from "../lib/format";
import type { EvidenceDetailResponse, EvidenceIndexEntry, Metric } from "../types/api";
import { NativeDialog } from "./NativeDialog";

export interface EvidenceSheetContext {
  metric?: Metric;
  ids?: string[];
  title?: string;
  reason?: string;
}

interface EvidenceSheetProps {
  open: boolean;
  evidenceId: string;
  scope?: { caseId?: string; asOf?: string; at?: string };
  context?: EvidenceSheetContext;
  evidenceIndex?: Record<string, EvidenceIndexEntry>;
  canGoBack: boolean;
  onBack: () => void;
  onClose: () => void;
  onSwitchEvidence: (id: string) => void;
}

const ZOOM_LEVELS = [1, 1.35, 1.75] as const;

export function EvidenceSheet({
  open,
  evidenceId,
  scope,
  context,
  evidenceIndex,
  canGoBack,
  onBack,
  onClose,
  onSwitchEvidence,
}: EvidenceSheetProps) {
  const [detail, setDetail] = useState<EvidenceDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState<number>(1);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    if (!open || !evidenceId) return;
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setImageFailed(false);
    setZoom(1);

    api
      .evidence(evidenceId, scope, controller.signal)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch((err) => {
        if (active && !controller.signal.aborted) setError(errorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [open, evidenceId, scope?.caseId, scope?.asOf, scope?.at]);

  const title = detail?.evidence.section || detail?.document.title || "原文证据核验";
  const extUrl = safeExternalUrl(detail?.sourceUrl || detail?.document.url);
  const previewUrl = safeExternalUrl(detail?.previewUrl);
  const region = detail?.evidence.region;
  const hasRegion =
    Boolean(previewUrl) &&
    !imageFailed &&
    Array.isArray(region) &&
    region.length === 4 &&
    region.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) &&
    region[2] > region[0] &&
    region[3] > region[1];

  const isSameOriginPdf = (() => {
    if (!extUrl) return false;
    try {
      return new URL(extUrl, window.location.origin).origin === window.location.origin;
    } catch {
      return false;
    }
  })();

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title={title}
      subtitle="原文证据"
      canGoBack={canGoBack}
      onBack={onBack}
    >
      {loading ? (
        <p role="status" className="py-10 text-center text-[14px] text-[var(--text-secondary)]">
          正在读取披露原文与物理页定位…
        </p>
      ) : error ? (
        <p role="alert" className="rounded-xl bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] p-4 text-[14px]">
          {error}
        </p>
      ) : detail ? (
        <div className="space-y-4">
          {/* Structured Metadata Grid */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2">
            <div className="text-[15px] font-semibold text-[var(--text-primary)]">{detail.document.title}</div>
            <div className="flex flex-wrap gap-2 text-[13px] text-[var(--text-secondary)]">
              <span className="rounded-md bg-[var(--bg-surface-subtle)] px-2.5 py-1">
                发布日期 {displayDate(detail.document.publishedAt)}
              </span>
              <span className="tabular rounded-md bg-[var(--bg-surface-subtle)] px-2.5 py-1">
                PDF 物理第 {detail.evidence.page} 页
              </span>
              {detail.evidence.printedPage ? (
                <span className="tabular rounded-md bg-[var(--bg-surface-subtle)] px-2.5 py-1">
                  纸面页码 {detail.evidence.printedPage}
                </span>
              ) : null}
            </div>
          </div>

          {/* Multi-evidence switcher */}
          {context?.ids && context.ids.length > 1 ? (
            <div role="group" aria-label="切换同分项证据" className="flex flex-wrap gap-2">
              {context.ids.map((id, idx) => {
                const selected = id === detail.evidence.id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onSwitchEvidence(id)}
                    className={`hig-transition rounded-lg border px-3 min-h-[36px] text-[13px] font-medium ${
                      selected
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {formatEvidenceChipLabel(id, evidenceIndex, idx)}
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Verbatim Quote */}
          <section className="relative overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 pl-5 space-y-1.5">
            <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-[var(--accent)]" />
            <h3 className="text-[13px] font-semibold text-[var(--text-secondary)]">披露原文摘录</h3>
            <blockquote className="text-[15px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words">
              {detail.evidence.quote}
            </blockquote>
          </section>

          {/* PDF Preview Toolbar + Zoomable Stage */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="缩小页面预览"
                  onClick={() => setZoom((z) => Math.max(1, Number((z - 0.35).toFixed(2))))}
                  className="inline-grid place-items-center w-[36px] h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]"
                >
                  <MagnifyingGlassMinus size={15} />
                </button>
                {ZOOM_LEVELS.map((level) => (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={zoom === level}
                    onClick={() => setZoom(level)}
                    className={`rounded-lg border px-2.5 min-h-[36px] text-[12px] font-medium tabular ${
                      zoom === level
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {level === 1 ? "适应宽度" : `${Math.round(level * 100)}%`}
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="放大页面预览"
                  onClick={() => setZoom((z) => Math.min(2, Number((z + 0.35).toFixed(2))))}
                  className="inline-grid place-items-center w-[36px] h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]"
                >
                  <MagnifyingGlassPlus size={15} />
                </button>
              </div>

              {extUrl ? (
                <a
                  href={extUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hig-transition inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 min-h-[36px] text-[13px] font-medium hover:bg-[var(--bg-hover)]"
                >
                  <span>打开 PDF 原件</span>
                  <ArrowSquareOut size={14} aria-hidden="true" />
                </a>
              ) : null}
            </div>

            {hasRegion ? (
              <div className="text-[12px] font-medium text-[var(--accent)]">
                已按原始物理坐标标出证据对应区域
              </div>
            ) : null}

            {previewUrl && !imageFailed ? (
              <div className="overflow-auto rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] max-h-[560px]">
                <div
                  className="relative mx-auto"
                  style={{ width: `${zoom * 100}%`, minWidth: "100%" }}
                >
                  <img
                    src={previewUrl}
                    alt={`PDF 原件第 ${detail.evidence.page} 页`}
                    onError={() => setImageFailed(true)}
                    onClick={() => setZoom((z) => (z === 1 ? 1.5 : 1))}
                    className="block w-full h-auto cursor-zoom-in"
                  />
                  {hasRegion && region ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute rounded border-2 border-[var(--accent)] bg-[var(--accent)]/15"
                      style={{
                        left: `${region[0] * 100}%`,
                        top: `${region[1] * 100}%`,
                        width: `${(region[2] - region[0]) * 100}%`,
                        height: `${(region[3] - region[1]) * 100}%`,
                      }}
                    />
                  ) : null}
                </div>
              </div>
            ) : isSameOriginPdf && extUrl ? (
              <iframe
                src={extUrl}
                title={`PDF 原件第 ${detail.evidence.page} 页`}
                className="w-full h-[480px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
              />
            ) : null}
          </section>

          {context?.title ? (
            <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-1.5">
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">{context.title}</h3>
              {context.reason ? (
                <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">{context.reason}</p>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}
    </NativeDialog>
  );
}
