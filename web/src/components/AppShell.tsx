import React from "react";
import {
  CheckSquareOffset,
  Desktop,
  FileArrowUp,
  GitDiff,
  Graph,
  MagnifyingGlass,
  Moon,
  Robot,
  Sparkle,
  SquaresFour,
  Sun,
} from "@phosphor-icons/react";
import { displayDate, displayPeriod } from "../lib/format";
import type { ColorSchemePreference } from "../lib/theme";
import type { CaseInfo, NexentStatus, ViewId, WorkbenchResponse } from "../types/api";

interface AppShellProps {
  view: ViewId;
  cases: CaseInfo[];
  data: WorkbenchResponse | null;
  nexent: NexentStatus | null;
  pendingCount: number;
  agentMode: boolean;
  themePreference: ColorSchemePreference;
  systemDark: boolean;
  onChangeTheme: (next: ColorSchemePreference) => void;
  onToggleAgentMode: () => void;
  onSelectView: (view: ViewId) => void;
  onSelectCase: (caseId: string) => void;
  onSelectAsOf: (asOf: string) => void;
  onOpenSearch: () => void;
  onOpenImport: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: { id: ViewId; label: string; short: string; icon: React.ComponentType<{ size?: number; weight?: "regular" | "fill" }> }[] = [
  { id: "overview", label: "审查底稿", short: "底稿", icon: SquaresFour },
  { id: "compare", label: "披露对照", short: "对照", icon: GitDiff },
  { id: "graph", label: "证据网络", short: "网络", icon: Graph },
  { id: "reviews", label: "复核队列", short: "复核", icon: CheckSquareOffset },
  { id: "agent", label: "智能体协作", short: "Agent", icon: Sparkle },
];

export function AppShell({
  view,
  cases,
  data,
  nexent,
  pendingCount,
  agentMode,
  themePreference,
  systemDark,
  onChangeTheme,
  onToggleAgentMode,
  onSelectView,
  onSelectCase,
  onSelectAsOf,
  onOpenSearch,
  onOpenImport,
  children,
}: AppShellProps) {
  const activeCase = data?.case;
  const companies = Array.from(new Map(cases.map((c) => [c.ticker, c])).values());
  const periodsForCompany = activeCase
    ? cases.filter((c) => c.ticker === activeCase.ticker)
    : [];

  const timelineDates = data?.caseTimeline ?? [];

  const themeOptions: { value: ColorSchemePreference; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
    { value: "system", label: `跟随系统（当前${systemDark ? "深色" : "浅色"}）`, icon: Desktop },
    { value: "light", label: "浅色外观", icon: Sun },
    { value: "dark", label: "深色外观", icon: Moon },
  ];

  const nexentConfigured = Boolean(nexent?.configured);

  return (
    <>
      <a className="skip-link" href="#main-content">
        跳到工作区内容
      </a>

      <div className="min-h-dvh flex flex-col lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
        {/* Desktop Sidebar */}
        <aside
          aria-label="主导航"
          className="hidden lg:flex lg:sticky lg:top-0 lg:h-dvh lg:flex-col lg:border-r lg:border-[var(--sidebar-border)] hig-glass px-4 py-5"
        >
          <button
            type="button"
            onClick={() => onSelectView("overview")}
            className="flex items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-[var(--bg-hover)] mb-6"
          >
            <img src="/mark.svg" alt="" width={36} height={36} className="rounded-lg shrink-0" />
            <span className="min-w-0">
              <strong className="block text-[18px] font-bold tracking-tight text-[var(--text-primary)] leading-tight">
                明证
              </strong>
              <span className="block text-[12px] text-[var(--text-secondary)] mt-0.5">
                金融证据工作台
              </span>
            </span>
          </button>

          <nav aria-label="工作区页面" className="space-y-1 flex-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectView(item.id)}
                  aria-current={active ? "page" : undefined}
                  className={`hig-transition w-full flex items-center gap-3 rounded-xl px-3 min-h-[44px] text-[14px] font-medium text-left ${
                    active
                      ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon size={19} weight={active ? "fill" : "regular"} aria-hidden="true" />
                  <span className="flex-1 truncate">{item.label}</span>
                  {item.id === "reviews" && pendingCount > 0 ? (
                    <span className="tabular inline-flex items-center justify-center min-w-[22px] h-[22px] rounded-full bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)] px-1.5 text-[12px] font-semibold">
                      {pendingCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="pt-4 mt-4 border-t border-[var(--border-subtle)] space-y-3">
            {/* Appearance Segmented Control */}
            <div role="group" aria-label="外观模式" className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-surface-subtle)] p-1">
              {themeOptions.map((opt) => {
                const Icon = opt.icon;
                const selected = themePreference === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onChangeTheme(opt.value)}
                    aria-pressed={selected}
                    title={opt.label}
                    aria-label={opt.label}
                    className={`hig-transition flex items-center justify-center rounded-lg min-h-[36px] text-[12px] font-medium ${
                      selected
                        ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon size={16} aria-hidden="true" />
                  </button>
                );
              })}
            </div>

            {/* Nexent Status Pill */}
            <button
              type="button"
              onClick={() => onSelectView("agent")}
              className="hig-transition w-full flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-left hover:bg-[var(--bg-hover)] min-h-[44px]"
            >
              <span
                className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                  nexentConfigured ? "bg-[var(--status-success-fg)]" : "bg-[var(--status-warning-fg)]"
                }`}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <strong className="block text-[13px] font-semibold text-[var(--text-primary)]">
                  ModelEngine Nexent
                </strong>
                <span className="block text-[12px] text-[var(--text-secondary)] truncate">
                  {nexentConfigured ? "北向接口已连接" : "本地 MCP 就绪，待配北向"}
                </span>
              </span>
            </button>
          </div>
        </aside>

        {/* Main Workspace Column */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Top Utility Bar */}
          <header className="sticky top-0 z-20 border-b border-[var(--border-subtle)] hig-glass px-4 sm:px-6 lg:px-8 py-3">
            <div className="max-w-[1360px] mx-auto flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <img src="/mark.svg" alt="" width={30} height={30} className="rounded-lg lg:hidden shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                      {NAV_ITEMS.find((i) => i.id === view)?.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectView("agent")}
                      className="lg:hidden inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)]"
                      aria-label={nexentConfigured ? "Nexent 已连接" : "Nexent 本地就绪"}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          nexentConfigured ? "bg-[var(--status-success-fg)]" : "bg-[var(--status-warning-fg)]"
                        }`}
                      />
                      <span>{nexentConfigured ? "Nexent 在线" : "MCP 就绪"}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={onOpenSearch}
                  aria-label="搜索证据"
                  className="hig-transition touch-target inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 min-h-[40px] text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <MagnifyingGlass size={16} aria-hidden="true" />
                  <span className="hidden sm:inline">检索证据</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenImport}
                  className="hig-transition touch-target inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 min-h-[40px] text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <FileArrowUp size={16} aria-hidden="true" />
                  <span>导入年报</span>
                </button>

                <button
                  type="button"
                  onClick={onToggleAgentMode}
                  aria-pressed={agentMode}
                  title="切换低噪 Agent 协作模式（快捷键 Alt+A）"
                  className={`hig-transition touch-target inline-flex items-center gap-1.5 rounded-xl border px-3 min-h-[40px] text-[13px] font-medium ${
                    agentMode
                      ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <Robot size={16} weight={agentMode ? "fill" : "regular"} aria-hidden="true" />
                  <span>Agent 模式</span>
                </button>

                {/* Mobile quick theme toggle */}
                <button
                  type="button"
                  onClick={() => onChangeTheme(themePreference === "dark" ? "light" : "dark")}
                  aria-label="切换浅色或深色外观"
                  className="lg:hidden hig-transition touch-target inline-grid place-items-center w-[44px] h-[44px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                >
                  {systemDark && themePreference === "system" ? <Sun size={18} /> : themePreference === "dark" ? <Sun size={18} /> : <Moon size={18} />}
                </button>
              </div>
            </div>
          </header>

          <main
            id="main-content"
            tabIndex={-1}
            className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-28 lg:pb-12 focus:outline-none"
          >
            {/* Global Case & Cutoff Scope Bar */}
            {activeCase ? (
              <section
                aria-label="案例与知识截止日筛选"
                className="hig-card mb-6 p-4 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[minmax(190px,1.2fr)_minmax(130px,0.8fr)_minmax(170px,1fr)_auto] gap-3 items-end">
                  <label className="block space-y-1.5 min-w-0">
                    <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                      上市公司
                    </span>
                    <select
                      id="company-select"
                      value={activeCase.ticker}
                      onChange={(e) => {
                        const targetTicker = e.target.value;
                        const match =
                          cases.find((c) => c.ticker === targetTicker && c.period === activeCase.period) ??
                          cases.find((c) => c.ticker === targetTicker);
                        if (match) onSelectCase(match.id);
                      }}
                      className="hig-select"
                    >
                      {companies.map((c) => (
                        <option key={c.ticker} value={c.ticker}>
                          {c.company}（{c.ticker}）
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1.5 min-w-0">
                    <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                      报告年度
                    </span>
                    <select
                      id="period-select"
                      value={activeCase.id}
                      onChange={(e) => onSelectCase(e.target.value)}
                      className="hig-select"
                    >
                      {periodsForCompany.map((c) => (
                        <option key={c.id} value={c.id}>
                          {displayPeriod(c.period)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1.5 min-w-0">
                    <span className="block text-[12px] font-medium text-[var(--text-secondary)]">
                      知识截止日
                    </span>
                    <input
                      id="as-of-input"
                      type="date"
                      value={displayDate(data?.asOf)}
                      onChange={(e) => {
                        if (e.target.value && /^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) {
                          onSelectAsOf(e.target.value);
                        }
                      }}
                      className="hig-input tabular"
                    />
                  </label>

                  <div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)] sm:col-span-2 xl:col-span-1 xl:justify-end py-1">
                    <span className="rounded-md bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 font-medium text-[var(--text-primary)]">
                      {activeCase.scope}口径
                    </span>
                    <span className="rounded-md bg-[var(--bg-surface-subtle)] px-2.5 py-1.5 font-medium text-[var(--text-primary)]">
                      人民币
                    </span>
                  </div>
                </div>

                {timelineDates.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-subtle)]">
                    <span className="text-[12px] font-medium text-[var(--text-secondary)] mr-1">
                      披露时点快切
                    </span>
                    {timelineDates.map((doc) => {
                      const d = displayDate(doc.publishedAt);
                      const isCurrent = d === displayDate(data?.asOf);
                      return (
                        <button
                          key={doc.id}
                          type="button"
                          onClick={() => onSelectAsOf(d)}
                          aria-pressed={isCurrent}
                          title={doc.title}
                          className={`hig-transition touch-target inline-flex items-center gap-1.5 rounded-full px-3 min-h-[34px] text-[12px] font-medium border ${
                            isCurrent
                              ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <span className="tabular">{d}</span>
                          <span>{doc.kind === "annual-report" ? "年报" : doc.kind === "inquiry-response" ? "专项说明" : "更正"}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            ) : null}

            {children}
          </main>
        </div>

        {/* Mobile Bottom Tab Bar */}
        <nav
          aria-label="移动端主导航"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border-subtle)] hig-glass px-1 pb-[max(env(safe-area-inset-bottom),6px)] pt-1.5 grid grid-cols-5 gap-1"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                aria-current={active ? "page" : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl min-h-[48px] text-[12px] font-medium ${
                  active ? "text-[var(--accent)] font-semibold" : "text-[var(--text-secondary)]"
                }`}
              >
                <Icon size={20} weight={active ? "fill" : "regular"} aria-hidden="true" />
                <span>{item.short}</span>
                {item.id === "reviews" && pendingCount > 0 ? (
                  <span className="tabular absolute top-1 right-2 min-w-[18px] h-[18px] rounded-full bg-[var(--status-warning-fg)] text-[var(--p-white)] text-[12px] leading-[18px] text-center px-1 font-bold">
                    {pendingCount}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>
    </>
  );
}
