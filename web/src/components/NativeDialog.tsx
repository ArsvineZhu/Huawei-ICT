import React, { useEffect, useRef } from "react";
import { ArrowLeft, X } from "@phosphor-icons/react";

interface NativeDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  variant?: "sheet" | "modal";
  closedby?: "any" | "closerequest" | "none";
  canGoBack?: boolean;
  onBack?: () => void;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}

export function NativeDialog({
  open,
  onClose,
  title,
  subtitle,
  variant = "sheet",
  closedby = "any",
  canGoBack = false,
  onBack,
  headerActions,
  children,
}: NativeDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = React.useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };
    const handleCancel = (event: Event) => {
      if (closedby === "none") {
        event.preventDefault();
      }
    };

    dialog.addEventListener("close", handleClose);
    dialog.addEventListener("cancel", handleCancel);

    // Light-dismiss fallback for browsers without native dialog closedby="any"
    let cleanupLightDismiss: (() => void) | undefined;
    if (closedby === "any" && !("closedBy" in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
      };
      let pressedOutside = false;
      const onDown = (e: PointerEvent) => {
        pressedOutside = outside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e) && dialog.open) {
          dialog.close();
        }
      };
      dialog.addEventListener("pointerdown", onDown);
      dialog.addEventListener("pointerup", onUp);
      cleanupLightDismiss = () => {
        dialog.removeEventListener("pointerdown", onDown);
        dialog.removeEventListener("pointerup", onUp);
      };
    }

    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("cancel", handleCancel);
      cleanupLightDismiss?.();
    };
  }, [closedby, onClose]);

  const variantClass = variant === "modal" ? "mz-modal" : "mz-sheet";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby } as Record<string, string>)}
      className={`mz-dialog ${variantClass}`}
    >
      <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-4">
        <div className="min-w-0 flex-1">
          {subtitle ? (
            <p className="text-[12px] font-medium text-[var(--accent)] mb-1">{subtitle}</p>
          ) : null}
          <h2 id={titleId} className="text-[18px] font-semibold leading-snug text-[var(--text-primary)] break-words">
            {title}
          </h2>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {canGoBack && onBack ? (
            <button
              type="button"
              onClick={onBack}
              className="hig-transition inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 min-h-[38px] text-[13px] font-medium hover:bg-[var(--bg-hover)]"
            >
              <ArrowLeft size={15} aria-hidden="true" />
              <span>返回</span>
            </button>
          ) : null}
          {headerActions}
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="关闭面板"
            className="hig-transition inline-grid place-items-center w-[40px] h-[40px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">{children}</div>
    </dialog>
  );
}
