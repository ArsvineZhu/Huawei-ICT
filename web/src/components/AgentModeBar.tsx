import { useEffect, useState } from "react";
import { Check, Copy, Play, Robot } from "@phosphor-icons/react";
import { resultSummary } from "../lib/format";
import { isWebMcpSupported, listWebMcpMirror, subscribeWebMcpMirror, type WebMcpMirrorEntry } from "../lib/webmcp";
import type { ViewId, WorkbenchResponse } from "../types/api";

interface AgentModeBarProps {
  view: ViewId;
  data: WorkbenchResponse;
  onExit: () => void;
}

export function AgentModeBar({ view, data, onExit }: AgentModeBarProps) {
  const [tools, setTools] = useState<WebMcpMirrorEntry[]>(() => listWebMcpMirror());
  const [copied, setCopied] = useState(false);
  const [selectedTool, setSelectedTool] = useState<string>("");
  const [testArgs, setTestArgs] = useState<string>("{}");
  const [testResult, setTestResult] = useState<string>("");
  const [running, setRunning] = useState(false);

  useEffect(() => {
    setTools(listWebMcpMirror());
    return subscribeWebMcpMirror(() => setTools(listWebMcpMirror()));
  }, []);

  const summary = resultSummary(data.result);
  const manifest = {
    view,
    caseId: data.case.id,
    company: data.case.company,
    ticker: data.case.ticker,
    period: data.case.period,
    scope: data.case.scope,
    asOf: data.asOf,
    at: data.at ?? null,
    basis: data.result.basis,
    profitSummary: {
      label: summary.label,
      complete: summary.full,
      valueYuan: summary.value ?? null,
    },
    missingMetrics: data.result.missing.map((m) => m.metric),
    pendingReviewIds: data.reviewQueue.map((q) => q.id),
    savedCount: data.savedCount ?? 0,
    webMcpNativeSupported: isWebMcpSupported(),
    registeredWebMcpTools: tools.map((t) => t.name),
  };

  const activeTool = tools.find((t) => t.name === selectedTool) ?? tools[0];

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(manifest, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  }

  async function handleRunTool() {
    if (!activeTool) return;
    setRunning(true);
    setTestResult("");
    const controller = new AbortController();
    try {
      const parsed = testArgs.trim() ? JSON.parse(testArgs) : {};
      const out = await activeTool.execute(parsed, { signal: controller.signal });
      setTestResult(JSON.stringify(out, null, 2));
    } catch (error) {
      setTestResult(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }, null, 2));
    } finally {
      setRunning(false);
    }
  }

  return (
    <section
      aria-label="Agent 模式结构化状态视图"
      data-testid="agent-mode-bar"
      className="hig-card mb-5 p-4 space-y-3 border-[var(--accent)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
            <Robot size={18} weight="fill" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Agent 低噪协作模式已启用
            </h2>
            <p className="text-[13px] text-[var(--text-secondary)]">
              已停用装饰动效与渐变阴影，暴露结构化 JSON 状态与 {tools.length} 个 WebMCP 页面工具
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-subtle)] px-3 min-h-[38px] text-[13px] font-medium hover:bg-[var(--bg-hover)]"
          >
            {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
            <span>{copied ? "已复制状态" : "复制状态 JSON"}</span>
          </button>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center rounded-lg border border-[var(--border-strong)] px-3 min-h-[38px] text-[13px] font-medium hover:bg-[var(--bg-hover)]"
          >
            退出 Agent 模式
          </button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3 text-[13px]">
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3">
          <div className="text-[12px] text-[var(--text-secondary)] mb-1">案例与知识切点</div>
          <div className="font-mono text-[13px] text-[var(--text-primary)] break-all">
            {data.case.id} / {data.asOf}
          </div>
          <div className="font-mono text-[12px] text-[var(--text-secondary)] mt-1">
            at={data.at ?? "latest"}
          </div>
        </div>
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3">
          <div className="text-[12px] text-[var(--text-secondary)] mb-1">情景状态（元）</div>
          <div className="font-mono tabular text-[14px] font-semibold text-[var(--text-primary)]">
            {summary.value ?? "未完整"}
          </div>
          <div className="text-[12px] text-[var(--text-secondary)] mt-1">
            缺项：{data.result.missing.length ? data.result.missing.map((m) => m.metric).join("、") : "无"}
          </div>
        </div>
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3">
          <div className="text-[12px] text-[var(--text-secondary)] mb-1">WebMCP 浏览器上下文</div>
          <div className="text-[13px] font-medium text-[var(--text-primary)]">
            {isWebMcpSupported() ? "浏览器原生 document.modelContext 已就绪" : "当前浏览器未开启实验标志，内建检视器可试运行"}
          </div>
          <div className="text-[12px] text-[var(--text-secondary)] mt-1">
            待复核项 {data.reviewQueue.length} 条，已存底稿 {data.savedCount ?? 0} 份
          </div>
        </div>
      </div>

      <details className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3">
        <summary className="cursor-pointer text-[14px] font-semibold text-[var(--text-primary)]">
          WebMCP 工具清单与本地试运行（{tools.length} 项）
        </summary>
        <div className="mt-3 grid gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
          <div className="space-y-1.5">
            {tools.map((tool) => {
              const active = activeTool?.name === tool.name;
              return (
                <button
                  key={tool.name}
                  type="button"
                  onClick={() => {
                    setSelectedTool(tool.name);
                    setTestArgs("{}");
                    setTestResult("");
                  }}
                  className={`w-full text-left rounded-lg border px-3 py-2 text-[13px] ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <div className="font-mono text-[13px] break-all">{tool.name}</div>
                  <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                    {tool.annotations?.readOnlyHint
                      ? "只读工具"
                      : tool.annotations?.consequentialHint
                        ? "高影响写入（需确认）"
                        : "状态切换"}
                  </div>
                </button>
              );
            })}
          </div>
          {activeTool ? (
            <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="text-[14px] font-semibold text-[var(--text-primary)]">{activeTool.name}</code>
                <span className="text-[12px] text-[var(--text-secondary)]">
                  {activeTool.registered ? "已向浏览器注册" : "本地镜像就绪"}
                </span>
              </div>
              <p className="text-[13px] text-[var(--text-secondary)]">{activeTool.description}</p>
              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-[var(--text-secondary)]">JSON 参数</span>
                <textarea
                  value={testArgs}
                  onChange={(e) => setTestArgs(e.target.value)}
                  rows={2}
                  className="hig-textarea font-mono text-[13px] min-h-[60px]"
                />
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={running}
                  onClick={handleRunTool}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 min-h-[38px] text-[13px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                >
                  <Play size={14} weight="fill" aria-hidden="true" />
                  <span>{running ? "执行中" : "试运行工具"}</span>
                </button>
              </div>
              {testResult ? (
                <pre className="max-h-[220px] overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3 text-[12px] leading-relaxed font-mono text-[var(--text-primary)]">
                  {testResult}
                </pre>
              ) : null}
            </div>
          ) : null}
        </div>
      </details>

      <pre className="sr-only" data-testid="agent-state-json">
        {JSON.stringify(manifest)}
      </pre>
    </section>
  );
}
