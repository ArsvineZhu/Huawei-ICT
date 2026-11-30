import React, { useState } from "react";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { api, errorMessage } from "../lib/api";
import { formatEvidenceChipLabel } from "../lib/format";
import type { EvidenceIndexEntry, SearchHit } from "../types/api";
import { EvidenceChip } from "./EvidenceChip";
import { NativeDialog } from "./NativeDialog";

interface SearchSheetProps {
  open: boolean;
  caseId: string;
  asOf: string;
  evidenceIndex?: Record<string, EvidenceIndexEntry>;
  onClose: () => void;
  onOpenEvidence: (evidenceId: string) => void;
}

export function SearchSheet({
  open,
  caseId,
  asOf,
  evidenceIndex,
  onClose,
  onOpenEvidence,
}: SearchSheetProps) {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");

  async function executeSearch(keyword: string) {
    const clean = keyword.trim();
    if (!clean) return { error: "请输入搜索关键词。" };
    setLoading(true);
    setError("");
    setSearched(true);
    try {
      const res = await api.search(caseId, asOf, clean);
      setMode(res.mode ?? "lexical");
      setHits(res.hits ?? res.results ?? []);
      return res;
    } catch (err) {
      const msg = errorMessage(err);
      setError(msg);
      return { error: msg };
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const promise = executeSearch(query);
    const nativeEvent = e.nativeEvent as SubmitEvent & {
      agentInvoked?: boolean;
      respondWith?: (p: Promise<unknown>) => void;
    };
    if (nativeEvent.agentInvoked && typeof nativeEvent.respondWith === "function") {
      nativeEvent.respondWith(promise);
    }
  }

  return (
    <NativeDialog open={open} onClose={onClose} title="搜索披露证据" subtitle="知识库检索">
      <form
        onSubmit={handleSubmit}
        {...({
          toolname: "mingzheng_search_form",
          tooldescription: "Search disclosure evidence passages for the current company and knowledge cutoff date.",
          toolautosubmit: "",
        } as Record<string, string>)}
        className="flex flex-col sm:flex-row gap-2.5"
      >
        <input
          type="search"
          name="query"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          maxLength={250}
          required
          autoFocus
          placeholder="输入科目名称、金额或关键字，如 累计摊销"
          aria-label="证据检索关键词"
          className="hig-input flex-1"
        />
        <button
          type="submit"
          disabled={loading}
          className="hig-transition touch-target inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 min-h-[40px] text-[14px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
        >
          <MagnifyingGlass size={16} aria-hidden="true" />
          <span>{loading ? "检索中" : "检索"}</span>
        </button>
      </form>

      {error ? (
        <p role="alert" className="rounded-xl bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] p-3.5 text-[14px]">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p role="status" className="py-8 text-center text-[14px] text-[var(--text-secondary)]">
          正在检索披露原文…
        </p>
      ) : searched && hits.length === 0 && !error ? (
        <p className="py-8 text-center text-[14px] text-[var(--text-secondary)]">
          在 {asOf} 截止范围内未找到匹配的证据。
        </p>
      ) : hits.length > 0 ? (
        <div className="space-y-3">
          <div className="text-[12px] text-[var(--text-secondary)]">
            检索方式：{mode === "hybrid" ? "混合向量检索" : "词法精确检索"}（命中 {hits.length} 条）
          </div>
          <ul className="space-y-3">
            {hits.map((hit, idx) => {
              const ev = hit.evidence;
              const evId = ev?.evidenceId ?? ev?.id ?? hit.evidenceId ?? hit.id ?? "";
              const section = ev?.section ?? hit.section ?? hit.title ?? hit.document?.title ?? "披露证据";
              const quote = ev?.quote ?? ev?.excerpt ?? hit.quote ?? hit.snippet ?? "";
              const page = ev?.page;
              return (
                <li
                  key={evId || idx}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">{section}</h3>
                    {evId ? (
                      <EvidenceChip
                        evidenceId={evId}
                        label={page ? `第 ${page} 页` : formatEvidenceChipLabel(evId, evidenceIndex, idx)}
                        onOpen={onOpenEvidence}
                      />
                    ) : null}
                  </div>
                  {quote ? (
                    <p className="text-[14px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-line">
                      {quote}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </NativeDialog>
  );
}
