import { useEffect, useState } from "react";
import { ArrowClockwise } from "@phosphor-icons/react";
import { api, errorMessage } from "../lib/api";
import { displayDate, formatMoneyText, metricName, resultSummary } from "../lib/format";
import type { EvidenceIndexEntry, SavedResultItem } from "../types/api";
import { EvidenceChip } from "./EvidenceChip";
import { NativeDialog } from "./NativeDialog";

interface SavedResultsSheetProps {
  open: boolean;
  caseId: string;
  evidenceIndex?: Record<string, EvidenceIndexEntry>;
  onClose: () => void;
  onOpenEvidence: (evidenceId: string) => void;
}

export function SavedResultsSheet({
  open,
  caseId,
  evidenceIndex,
  onClose,
  onOpenEvidence,
}: SavedResultsSheetProps) {
  const [results, setResults] = useState<SavedResultItem[]>([]);
  const [selected, setSelected] = useState<SavedResultItem | null>(null);
  const [isReplay, setIsReplay] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !caseId) return;
    let active = true;
    setLoading(true);
    setError("");
    setSelected(null);
    setIsReplay(false);

    api
      .results(caseId)
      .then((res) => {
        if (active) setResults(res.results);
      })
      .catch((err) => {
        if (active) setError(errorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, caseId]);

  async function inspectResult(id: string, replay = false) {
    setLoading(true);
    setError("");
    try {
      const detail = await api.result(id, replay);
      setSelected(detail);
      setIsReplay(replay);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title={selected ? (isReplay ? "底稿复算核验结果" : "已保存底稿详情") : "已保存底稿"}
      subtitle="可追溯制品记录"
      canGoBack={Boolean(selected)}
      onBack={() => {
        setSelected(null);
        setIsReplay(false);
        setError("");
      }}
      headerActions={
        selected && !isReplay && selected.at ? (
          <button
            type="button"
            onClick={() => void inspectResult(selected.id, true)}
            className="hig-transition inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 min-h-[38px] text-[13px] font-medium text-[var(--accent-fg)]"
          >
            <ArrowClockwise size={15} aria-hidden="true" />
            <span>按保存版本复算</span>
          </button>
        ) : null
      }
    >
      {error ? (
        <p role="alert" className="rounded-xl bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] p-3.5 text-[14px]">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p role="status" className="py-10 text-center text-[14px] text-[var(--text-secondary)]">
          {isReplay ? "正在按当时知识切点复算底稿…" : "正在读取已保存底稿…"}
        </p>
      ) : selected ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--text-secondary)]">
              <span>知识截止日 {displayDate(selected.asOf)}</span>
              {selected.at ? <span className="font-mono">提交切点 {selected.at}</span> : null}
            </div>
            <div className="text-[14px] font-medium text-[var(--text-secondary)]">
              {resultSummary(selected).label}
            </div>
            <div className="tabular text-[26px] font-bold text-[var(--text-primary)]">
              {formatMoneyText(resultSummary(selected).value, "元", true)}
            </div>
            {isReplay ? (
              <p className="text-[13px] font-medium text-[var(--status-success-fg)]">
                复算结果与保存时的摘要哈希及知识快照完全一致。
              </p>
            ) : null}
          </div>

          <ul className="space-y-3">
            {selected.items.map((item) => (
              <li
                key={item.metric}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[15px] font-semibold text-[var(--text-primary)]">
                    {metricName(item.metric)}
                  </span>
                  <span className="tabular text-[15px] font-semibold text-[var(--text-primary)]">
                    {item.status === "known" ? formatMoneyText(item.value, item.unit ?? "元", false) : "—"}
                  </span>
                </div>
                {item.reason ? (
                  <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">{item.reason}</p>
                ) : null}
                {item.evidenceIds.length ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {item.evidenceIds.map((id, idx) => (
                      <EvidenceChip
                        key={id}
                        evidenceId={id}
                        evidenceIndex={evidenceIndex}
                        fallbackIndex={idx}
                        onOpen={onOpenEvidence}
                      />
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : results.length === 0 ? (
        <p className="py-10 text-center text-[14px] text-[var(--text-secondary)]">
          当前案例还没有保存过底稿。可在「审查底稿」右上角点击「保存底稿」。
        </p>
      ) : (
        <ul className="space-y-3">
          {results.map((res) => {
            const summary = resultSummary(res);
            return (
              <li
                key={res.id}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="text-[13px] font-medium text-[var(--text-secondary)]">
                    截止日 {displayDate(res.asOf)}（{summary.label}）
                  </div>
                  <div className="tabular text-[18px] font-bold text-[var(--text-primary)]">
                    {formatMoneyText(summary.value, "元", true)}
                  </div>
                  <div className="font-mono text-[12px] text-[var(--text-tertiary)] truncate">{res.id}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void inspectResult(res.id, false)}
                  className="hig-transition shrink-0 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3.5 min-h-[40px] text-[13px] font-semibold hover:bg-[var(--bg-hover)]"
                >
                  查阅与复算
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </NativeDialog>
  );
}
