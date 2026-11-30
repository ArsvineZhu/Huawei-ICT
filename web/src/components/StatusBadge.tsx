import { CheckCircle, Clock, WarningCircle, XCircle } from "@phosphor-icons/react";
import { STATUS_META } from "../lib/format";
import type { ObservationStatus, ReviewStatus } from "../types/api";

interface StatusBadgeProps {
  status: ObservationStatus | ReviewStatus;
  labelOverride?: string;
}

export function StatusBadge({ status, labelOverride }: StatusBadgeProps) {
  const meta = STATUS_META[status] ?? { label: "待核验", tone: "warning" as const };
  const label = labelOverride ?? meta.label;

  const toneClasses = {
    success: "bg-[var(--status-success-bg)] text-[var(--status-success-fg)]",
    warning: "bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]",
    danger: "bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]",
    neutral: "bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]",
  }[meta.tone];

  const Icon =
    meta.tone === "success"
      ? CheckCircle
      : meta.tone === "danger"
        ? XCircle
        : status === "pending"
          ? Clock
          : WarningCircle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium leading-none whitespace-nowrap ${toneClasses}`}
    >
      <Icon size={14} weight="fill" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
