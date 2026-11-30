import React, { useState } from "react";
import { Key } from "@phosphor-icons/react";
import { api, errorMessage } from "../lib/api";
import { NativeDialog } from "./NativeDialog";

interface SessionDialogProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: () => void;
}

export function SessionDialog({ open, onClose, onAuthenticated }: SessionDialogProps) {
  const [secret, setSecret] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!secret.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      await api.login(secret);
      setSecret("");
      onAuthenticated();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      variant="modal"
      closedby="closerequest"
      title="审阅者身份验证"
      subtitle="写操作鉴权"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <label className="block space-y-1.5">
          <span className="block text-[13px] font-medium text-[var(--text-secondary)]">审阅密钥</span>
          <input
            type="password"
            name="secret"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            autoComplete="current-password"
            required
            autoFocus
            className="hig-input"
          />
        </label>

        {error ? (
          <p role="alert" className="text-[14px] text-[var(--status-danger-fg)]">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[var(--border-subtle)] px-4 min-h-[40px] text-[14px] font-medium"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 min-h-[40px] text-[14px] font-semibold text-[var(--accent-fg)]"
          >
            <Key size={16} aria-hidden="true" />
            <span>{submitting ? "验证中" : "确认登录"}</span>
          </button>
        </div>
      </form>
    </NativeDialog>
  );
}
