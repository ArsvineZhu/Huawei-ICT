import { FileText } from "@phosphor-icons/react";
import { formatEvidenceChipLabel, formatEvidenceDetailTitle } from "../lib/format";
import type { EvidenceIndexEntry } from "../types/api";

interface EvidenceChipProps {
  evidenceId: string;
  evidenceIndex?: Record<string, EvidenceIndexEntry>;
  fallbackIndex?: number;
  label?: string;
  onOpen: (evidenceId: string) => void;
}

export function EvidenceChip({
  evidenceId,
  evidenceIndex,
  fallbackIndex,
  label,
  onOpen,
}: EvidenceChipProps) {
  const text = label ?? formatEvidenceChipLabel(evidenceId, evidenceIndex, fallbackIndex);
  const title = formatEvidenceDetailTitle(evidenceId, evidenceIndex);

  return (
    <button
      type="button"
      onClick={() => onOpen(evidenceId)}
      title={title}
      data-evidence-id={evidenceId}
      className="hig-transition touch-target inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 py-1.5 min-h-[36px] text-[13px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] whitespace-nowrap"
    >
      <FileText size={15} weight="regular" className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
      <span>{text}</span>
    </button>
  );
}
