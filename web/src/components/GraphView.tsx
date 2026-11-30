import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowsOutSimple, ArrowSquareOut, ListBullets, MagnifyingGlass, MagnifyingGlassMinus, MagnifyingGlassPlus, ShareNetwork } from "@phosphor-icons/react";
import { api, errorMessage } from "../lib/api";
import { formatLabelNumbers, safeExternalUrl } from "../lib/format";
import type { GraphEdge, GraphNode, GraphResponse, WorkbenchResponse } from "../types/api";
import { EvidenceChip } from "./EvidenceChip";

interface GraphViewProps {
  data: WorkbenchResponse;
  onOpenEvidence: (evidenceId: string) => void;
}

const NODE_TYPE_LABELS: Record<string, string> = {
  company: "发行主体",
  document: "披露文件",
  evidence: "原文证据",
  fact: "核验事实",
  observation: "披露观测",
  metric: "采用分项",
  term: "映射术语",
  concept: "会计概念",
  standard: "会计准则",
  proposal: "映射提案",
  result: "已存底稿",
  case: "审查案例",
};

const COLUMN_ORDER = [
  "company",
  "case",
  "document",
  "evidence",
  "fact",
  "observation",
  "proposal",
  "term",
  "metric",
  "concept",
  "standard",
  "result",
];

function computeConnectedSubgraph(selectedId: string, edges: GraphEdge[]): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set<string>([selectedId]);
  const activeEdges = new Set<string>();
  const outgoing = new Map<string, GraphEdge[]>();
  const incoming = new Map<string, GraphEdge[]>();

  for (const edge of edges) {
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge]);
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge]);
  }

  // BFS forward (downstream)
  const forwardQueue = [selectedId];
  const seenForward = new Set([selectedId]);
  while (forwardQueue.length) {
    const cur = forwardQueue.shift()!;
    for (const edge of outgoing.get(cur) ?? []) {
      activeEdges.add(edge.id);
      if (!seenForward.has(edge.target)) {
        seenForward.add(edge.target);
        nodes.add(edge.target);
        forwardQueue.push(edge.target);
      }
    }
  }

  // BFS backward (upstream provenance)
  const backwardQueue = [selectedId];
  const seenBackward = new Set([selectedId]);
  while (backwardQueue.length) {
    const cur = backwardQueue.shift()!;
    for (const edge of incoming.get(cur) ?? []) {
      activeEdges.add(edge.id);
      if (!seenBackward.has(edge.source)) {
        seenBackward.add(edge.source);
        nodes.add(edge.source);
        backwardQueue.push(edge.source);
      }
    }
  }

  return { nodes, edges: activeEdges };
}

export function GraphView({ data, onOpenEvidence }: GraphViewProps) {
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"graph" | "list">("graph");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedId, setSelectedId] = useState<string>("");
  const [zoom, setZoom] = useState<number>(1);
  const canvasRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api
      .graph(data.case.id, data.asOf)
      .then((res) => {
        if (!active) return;
        setGraph(res);
        const firstInteresting = res.nodes.find((n) => n.type === "concept") ?? res.nodes[0];
        setSelectedId((prev) => (prev && res.nodes.some((n) => n.id === prev) ? prev : firstInteresting?.id ?? ""));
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
  }, [data.case.id, data.asOf]);

  const observationStatusById = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of data.result.items) {
      for (const obs of item.observations ?? []) {
        map.set(obs.id, obs.status);
      }
    }
    return map;
  }, [data.result.items]);

  const filteredNodes = useMemo(() => {
    if (!graph) return [];
    const q = searchTerm.trim().toLowerCase();
    return graph.nodes.filter((node) => {
      if (typeFilter !== "all" && node.type !== typeFilter) return false;
      if (q && !node.label.toLowerCase().includes(q) && !(node.summary ?? "").toLowerCase().includes(q)) return false;
      return true;
    });
  }, [graph, typeFilter, searchTerm]);

  const activeSubgraph = useMemo(() => {
    if (!graph || !selectedId) return { nodes: new Set<string>(), edges: new Set<string>() };
    return computeConnectedSubgraph(selectedId, graph.edges);
  }, [graph, selectedId]);

  const layout = useMemo(() => {
    if (!graph) return null;
    const visibleNodeIds = new Set(filteredNodes.map((n) => n.id));
    const grouped = new Map<string, GraphNode[]>();
    for (const node of filteredNodes) {
      grouped.set(node.type, [...(grouped.get(node.type) ?? []), node]);
    }
    const columns = [...grouped.entries()].sort(([a], [b]) => {
      const ia = COLUMN_ORDER.indexOf(a);
      const ib = COLUMN_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });

    const colWidth = 184;
    const colGap = 42;
    const nodeHeight = 58;
    const nodeGap = 12;
    const padX = 20;
    const padY = 44;

    const maxNodesInCol = Math.max(1, ...columns.map(([, nodes]) => nodes.length));
    const totalHeight = Math.max(420, padY + maxNodesInCol * (nodeHeight + nodeGap) + 20);
    const totalWidth = Math.max(640, padX * 2 + columns.length * colWidth + Math.max(0, columns.length - 1) * colGap);

    const positions = new Map<string, { x: number; y: number; w: number; h: number }>();
    columns.forEach(([, nodes], colIdx) => {
      const startY = padY;
      const x = padX + colIdx * (colWidth + colGap);
      nodes.forEach((node, rowIdx) => {
        positions.set(node.id, {
          x,
          y: startY + rowIdx * (nodeHeight + nodeGap),
          w: colWidth,
          h: nodeHeight,
        });
      });
    });

    const edges = graph.edges.filter((e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target));
    return { columns, positions, edges, totalWidth, totalHeight, colWidth, colGap, padX };
  }, [graph, filteredNodes]);

  function focusNode(nodeId: string) {
    setSelectedId(nodeId);
    const pos = layout?.positions.get(nodeId);
    const canvas = canvasRef.current;
    if (pos && canvas) {
      canvas.scrollTo({
        left: Math.max(0, pos.x * zoom - 48),
        top: Math.max(0, pos.y * zoom - 48),
        behavior: "smooth",
      });
    }
  }

  function handleFitCanvas() {
    if (!layout) return;
    const width = canvasRef.current?.clientWidth ?? 720;
    const fitted = Math.max(0.55, Math.min(1, Number(((width - 24) / layout.totalWidth).toFixed(2))));
    setZoom(fitted);
    canvasRef.current?.scrollTo({ left: 0, top: 0, behavior: "smooth" });
  }

  const selectedNode = graph?.nodes.find((n) => n.id === selectedId);
  const directEdges = useMemo(() => {
    if (!graph || !selectedId) return [];
    return graph.edges.filter((e) => e.source === selectedId || e.target === selectedId);
  }, [graph, selectedId]);

  const availableTypes = useMemo(() => {
    if (!graph) return [];
    const present = new Set(graph.nodes.map((n) => n.type));
    return COLUMN_ORDER.filter((t) => present.has(t));
  }, [graph]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="text-[14px] font-semibold text-[var(--accent)]">
            {data.case.company}（{data.case.ticker}）
          </div>
          <h1 className="text-[length:var(--text-h1)] font-bold tracking-tight text-[var(--text-primary)]">
            证据溯源网络
          </h1>
          <p className="text-[14px] text-[var(--text-secondary)]">
            点击任意节点即可高亮完整的上下游证据链路与对应会计准则条款
          </p>
        </div>

        <div
          role="group"
          aria-label="证据网络展示模式"
          className="inline-flex rounded-xl bg-[var(--bg-surface-subtle)] p-1 border border-[var(--border-subtle)] self-start"
        >
          <button
            type="button"
            aria-pressed={mode === "graph"}
            onClick={() => setMode("graph")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 min-h-[38px] text-[13px] font-medium ${
              mode === "graph" ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]" : "text-[var(--text-secondary)]"
            }`}
          >
            <ShareNetwork size={16} aria-hidden="true" />
            <span>溯源图谱</span>
          </button>
          <button
            type="button"
            aria-pressed={mode === "list"}
            onClick={() => setMode("list")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 min-h-[38px] text-[13px] font-medium ${
              mode === "list" ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-sm)]" : "text-[var(--text-secondary)]"
            }`}
          >
            <ListBullets size={16} aria-hidden="true" />
            <span>结构化清单</span>
          </button>
        </div>
      </div>

      {/* Controls Bar */}
      <section className="hig-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-[380px]">
            <MagnifyingGlass
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="筛选节点名称、金额或准则条款"
              aria-label="筛选图谱节点"
              className="hig-input pl-9"
            />
          </div>

          {mode === "graph" ? (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                aria-label="缩小图谱"
                onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))}
                className="hig-transition inline-grid place-items-center w-[38px] h-[38px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-hover)]"
              >
                <MagnifyingGlassMinus size={16} />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="hig-transition rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 min-h-[38px] text-[13px] font-medium tabular hover:bg-[var(--bg-hover)]"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                aria-label="放大图谱"
                onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
                className="hig-transition inline-grid place-items-center w-[38px] h-[38px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] hover:bg-[var(--bg-hover)]"
              >
                <MagnifyingGlassPlus size={16} />
              </button>
              <button
                type="button"
                onClick={handleFitCanvas}
                className="hig-transition inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3 min-h-[38px] text-[13px] font-medium hover:bg-[var(--bg-hover)]"
              >
                <ArrowsOutSimple size={15} aria-hidden="true" />
                <span>适应全览</span>
              </button>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={typeFilter === "all"}
            onClick={() => setTypeFilter("all")}
            className={`rounded-full px-3 min-h-[32px] text-[12px] font-medium border ${
              typeFilter === "all"
                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]"
            }`}
          >
            全部层级（{graph?.nodes.length ?? 0}）
          </button>
          {availableTypes.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={typeFilter === t}
              onClick={() => setTypeFilter(t)}
              className={`rounded-full px-3 min-h-[32px] text-[12px] font-medium border ${
                typeFilter === t
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]"
              }`}
            >
              {NODE_TYPE_LABELS[t] ?? t}
            </button>
          ))}
        </div>
      </section>

      {error ? (
        <p role="alert" className="rounded-xl border border-[var(--status-danger-fg)] bg-[var(--status-danger-bg)] px-4 py-3 text-[14px] text-[var(--status-danger-fg)]">
          {error}
        </p>
      ) : loading ? (
        <div className="hig-card p-8 text-center text-[14px] text-[var(--text-secondary)]" role="status">
          正在构建证据关系图谱…
        </div>
      ) : !graph || filteredNodes.length === 0 ? (
        <div className="hig-card p-8 text-center text-[14px] text-[var(--text-secondary)]">
          当前筛选条件下没有匹配的证据节点。
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-6 items-start">
          {/* Left Canvas / List */}
          {mode === "graph" && layout ? (
            <section ref={canvasRef} aria-label="交互式溯源图谱" className="hig-card overflow-auto max-h-[720px] p-3">
              <div style={{ width: `${layout.totalWidth * zoom}px`, height: `${layout.totalHeight * zoom}px` }}>
                <svg
                  width={layout.totalWidth * zoom}
                  height={layout.totalHeight * zoom}
                  viewBox={`0 0 ${layout.totalWidth} ${layout.totalHeight}`}
                  className="block select-none"
                >
                  {/* Column Headers */}
                  {layout.columns.map(([type], idx) => (
                    <text
                      key={type}
                      x={layout.padX + idx * (layout.colWidth + layout.colGap)}
                      y={24}
                      fill="var(--text-secondary)"
                      fontSize="13"
                      fontWeight="600"
                    >
                      {NODE_TYPE_LABELS[type] ?? type}
                    </text>
                  ))}

                  {/* Edges */}
                  {layout.edges.map((edge) => {
                    const src = layout.positions.get(edge.source);
                    const tgt = layout.positions.get(edge.target);
                    if (!src || !tgt) return null;
                    const rightToLeft = src.x > tgt.x;
                    const x1 = rightToLeft ? src.x : src.x + src.w;
                    const y1 = src.y + src.h / 2;
                    const x2 = rightToLeft ? tgt.x + tgt.w : tgt.x;
                    const y2 = tgt.y + tgt.h / 2;
                    const dx = Math.max(24, Math.abs(x2 - x1) * 0.45);
                    const c1 = x1 + (rightToLeft ? -dx : dx);
                    const c2 = x2 + (rightToLeft ? dx : -dx);
                    const isActive = activeSubgraph.edges.has(edge.id);
                    const hasSel = Boolean(selectedId);

                    return (
                      <path
                        key={edge.id}
                        d={`M ${x1} ${y1} C ${c1} ${y1}, ${c2} ${y2}, ${x2} ${y2}`}
                        fill="none"
                        stroke={isActive ? "var(--accent)" : "var(--border-strong)"}
                        strokeWidth={isActive ? 2.2 : 1.25}
                        strokeOpacity={!hasSel || isActive ? 0.92 : 0.25}
                      />
                    );
                  })}

                  {/* Nodes */}
                  {filteredNodes.map((node) => {
                    const pos = layout.positions.get(node.id);
                    if (!pos) return null;
                    const isSelected = node.id === selectedId;
                    const isInPath = activeSubgraph.nodes.has(node.id);
                    const dimmed = Boolean(selectedId) && !isInPath;
                    const obsStatus = observationStatusById.get(node.id);
                    const display = formatLabelNumbers(node.label);

                    return (
                      <g
                        key={node.id}
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        aria-label={`${NODE_TYPE_LABELS[node.type] ?? node.type}：${display}`}
                        onClick={() => setSelectedId(node.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedId(node.id);
                          }
                        }}
                        style={{ cursor: "pointer", opacity: dimmed ? 0.36 : 1 }}
                      >
                        <rect
                          x={pos.x}
                          y={pos.y}
                          width={pos.w}
                          height={pos.h}
                          rx={10}
                          fill={isSelected ? "var(--accent-soft)" : "var(--bg-surface)"}
                          stroke={isSelected || isInPath ? "var(--accent)" : "var(--border-strong)"}
                          strokeWidth={isSelected ? 2 : 1}
                        />
                        <foreignObject x={pos.x + 10} y={pos.y + 6} width={pos.w - 20} height={pos.h - 12}>
                          <div className="h-full flex flex-col justify-center gap-0.5 overflow-hidden">
                            <div
                              className="text-[12px] font-semibold leading-snug text-[var(--text-primary)] line-clamp-2"
                              title={display}
                            >
                              {display}
                            </div>
                            {obsStatus && obsStatus !== "known" ? (
                              <span className="text-[12px] font-medium text-[var(--status-warning-fg)]">
                                {obsStatus === "partial" ? "部分披露" : "待补证"}
                              </span>
                            ) : null}
                          </div>
                        </foreignObject>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </section>
          ) : (
            <section aria-label="结构化节点清单" className="hig-card overflow-hidden">
              <div className="divide-y divide-[var(--border-subtle)] max-h-[680px] overflow-y-auto">
                {filteredNodes.map((node) => {
                  const selected = node.id === selectedId;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => setSelectedId(node.id)}
                      className={`w-full text-left px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[var(--bg-hover)] ${
                        selected ? "bg-[var(--accent-soft)]" : ""
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-[12px] font-medium text-[var(--text-secondary)]">
                          {NODE_TYPE_LABELS[node.type] ?? node.type}
                        </div>
                        <div className="text-[14px] font-semibold text-[var(--text-primary)] break-words">
                          {formatLabelNumbers(node.label)}
                        </div>
                      </div>
                      <span className="text-[12px] font-medium text-[var(--accent)] shrink-0">
                        查看关联
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Sticky Inspector Side Panel */}
          <aside
            aria-label="选中节点详情"
            className="hig-card p-5 space-y-4 xl:sticky xl:top-[84px]"
          >
            {selectedNode ? (
              <>
                <div className="space-y-1.5">
                  <span className="inline-block rounded-md bg-[var(--accent-soft)] text-[var(--accent)] px-2.5 py-0.5 text-[12px] font-semibold">
                    {NODE_TYPE_LABELS[selectedNode.type] ?? selectedNode.type}
                  </span>
                  <h2 className="text-[17px] font-semibold leading-snug text-[var(--text-primary)] break-words">
                    {formatLabelNumbers(selectedNode.label)}
                  </h2>
                  {selectedNode.summary ? (
                    <p className="text-[14px] leading-relaxed text-[var(--text-secondary)]">
                      {selectedNode.summary}
                    </p>
                  ) : null}
                  {safeExternalUrl(selectedNode.url) ? (
                    <a
                      href={safeExternalUrl(selectedNode.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--accent)] hover:underline pt-1"
                    >
                      <span>查看官方发布来源</span>
                      <ArrowSquareOut size={14} aria-hidden="true" />
                    </a>
                  ) : null}
                </div>

                <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
                  <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                    直接关联链路（{directEdges.length}）
                  </h3>
                  {directEdges.length > 0 ? (
                    <ul className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                      {directEdges.map((edge) => {
                        const isOutgoing = edge.source === selectedNode.id;
                        const peerId = isOutgoing ? edge.target : edge.source;
                        const peer = graph.nodes.find((n) => n.id === peerId);
                        return (
                          <li
                            key={edge.id}
                            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-3 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
                              <span>{isOutgoing ? `输出关系：${edge.label}` : `上游来源：${edge.label}`}</span>
                              <button
                                type="button"
                                onClick={() => focusNode(peerId)}
                                className="font-medium text-[var(--accent)] hover:underline"
                              >
                                定位节点
                              </button>
                            </div>
                            <div className="text-[14px] font-medium text-[var(--text-primary)] break-words">
                              {formatLabelNumbers(peer?.label ?? peerId)}
                            </div>
                            {edge.evidenceIds.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {edge.evidenceIds.map((evId, idx) => (
                                  <EvidenceChip
                                    key={evId}
                                    evidenceId={evId}
                                    evidenceIndex={data.evidenceIndex}
                                    fallbackIndex={idx}
                                    onOpen={onOpenEvidence}
                                  />
                                ))}
                              </div>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="text-[13px] text-[var(--text-secondary)]">该节点暂无上下游边记录。</p>
                  )}
                </div>
              </>
            ) : (
              <p className="text-[14px] text-[var(--text-secondary)]">在左侧图谱或清单中选择任意节点以检查证据溯源链。</p>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
