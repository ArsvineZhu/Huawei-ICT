import React, { useState } from "react";
import { FileArrowUp } from "@phosphor-icons/react";
import { api, errorMessage } from "../lib/api";
import { NativeDialog } from "./NativeDialog";

interface ImportSheetProps {
  open: boolean;
  onClose: () => void;
  onImported: (result: { caseId: string; asOf: string }) => Promise<void>;
  onRequireReviewerLogin: (resume: () => void) => Promise<boolean>;
}

export function ImportSheet({
  open,
  onClose,
  onImported,
  onRequireReviewerLogin,
}: ImportSheetProps) {
  const [company, setCompany] = useState("");
  const [ticker, setTicker] = useState("");
  const [period, setPeriod] = useState("");
  const [title, setTitle] = useState("");
  const [publishedAt, setPublishedAt] = useState("");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) {
      setError("请选择带可读文本层的年度报告 PDF 原件。");
      return;
    }
    const authorized = await onRequireReviewerLogin(() => {
      // Retry submission after login
    });
    if (!authorized) return;

    const formData = new FormData();
    formData.append("pdf", file);
    formData.append("company", company.trim());
    formData.append("ticker", ticker.trim());
    formData.append("period", period.trim());
    formData.append("title", title.trim());
    formData.append("publishedAt", publishedAt);
    formData.append("url", url.trim());

    setSubmitting(true);
    setError("");
    try {
      const imported = await api.importPdf(formData);
      await onImported({ caseId: imported.caseId, asOf: imported.asOf });
      onClose();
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
      closedby="closerequest"
      title="导入年度报告原件"
      subtitle="新增公开披露"
    >
      <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
        支持包含可读文本层的完整年度人民币年报 PDF。系统将自动核对封面披露主体、会计期间、币种，并定位合并利润表提取利润总额 <code className="font-mono">P</code>。
      </p>

      <form
        onSubmit={handleSubmit}
        {...({
          toolname: "mingzheng_import_annual_report",
          tooldescription: "Upload and parse a Chinese A-share annual report PDF to extract consolidated profit before tax.",
        } as Record<string, string>)}
        className="space-y-4"
      >
        <label className="block space-y-1.5">
          <span className="block text-[13px] font-medium text-[var(--text-secondary)]">年报 PDF 原件</span>
          <input
            type="file"
            name="pdf"
            accept=".pdf,application/pdf"
            required
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="hig-input py-2"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block space-y-1.5">
            <span className="block text-[13px] font-medium text-[var(--text-secondary)]">公司简称</span>
            <input
              name="company"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              maxLength={120}
              required
              placeholder="例如 科大讯飞"
              className="hig-input"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="block text-[13px] font-medium text-[var(--text-secondary)]">证券代码</span>
            <input
              name="ticker"
              value={ticker}
              onChange={(e) => setTicker(e.target.value)}
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              placeholder="002230"
              className="hig-input tabular"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="block text-[13px] font-medium text-[var(--text-secondary)]">报告年度</span>
            <input
              name="period"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              required
              placeholder="2023"
              className="hig-input tabular"
            />
          </label>
        </div>

        <label className="block space-y-1.5">
          <span className="block text-[13px] font-medium text-[var(--text-secondary)]">披露名称</span>
          <input
            name="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={255}
            required
            placeholder="科大讯飞 2023 年年度报告"
            className="hig-input"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block space-y-1.5">
            <span className="block text-[13px] font-medium text-[var(--text-secondary)]">公开披露日期</span>
            <input
              name="publishedAt"
              type="date"
              value={publishedAt}
              onChange={(e) => setPublishedAt(e.target.value)}
              required
              className="hig-input tabular"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="block text-[13px] font-medium text-[var(--text-secondary)]">原件公开链接（HTTPS）</span>
            <input
              name="url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              maxLength={1500}
              required
              placeholder="https://static.cninfo.com.cn/..."
              className="hig-input"
            />
          </label>
        </div>

        {error ? (
          <p role="alert" className="rounded-xl bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] p-3.5 text-[14px]">
            {error}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={submitting}
            className="hig-transition touch-target inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 min-h-[44px] text-[14px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <FileArrowUp size={17} aria-hidden="true" />
            <span>{submitting ? "正在解析合并利润表…" : "上传并提取利润表"}</span>
          </button>
        </div>
      </form>
    </NativeDialog>
  );
}
