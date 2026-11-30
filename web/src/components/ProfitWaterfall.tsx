import { formatMoneyText, metricName } from "../lib/format";
import type { FinanceReview, Metric } from "../types/api";

interface ProfitWaterfallProps {
  result: FinanceReview;
  onSelectMetric: (metric: Metric) => void;
}

interface BarSpec {
  id: string;
  label: string;
  shortLabel: string;
  metric?: Metric;
  start: number;
  end: number;
  rawValue?: string;
  missing: boolean;
  clickable: boolean;
  kind: "total" | "delta" | "missing";
}

function toNumericYuan(value?: string): number | undefined {
  if (value === undefined) return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function compactShortYuan(yuan: number): string {
  const abs = Math.abs(yuan);
  const sign = yuan < 0 ? "−" : "";
  if (abs >= 1e8) return `${sign}${(abs / 1e8).toFixed(2)} 亿`;
  if (abs >= 1e4) return `${sign}${(abs / 1e4).toFixed(1)} 万`;
  return `${sign}${abs.toFixed(0)} 元`;
}

export function ProfitWaterfall({ result, onSelectMetric }: ProfitWaterfallProps) {
  const byMetric = new Map(result.items.map((item) => [item.metric, item]));
  const pItem = byMetric.get("P");
  const sItem = byMetric.get("S_nr");
  const cItem = byMetric.get("C");
  const aItem = byMetric.get("A");

  const pVal = pItem?.status === "known" ? toNumericYuan(pItem.value) : undefined;
  const sVal = sItem?.status === "known" ? toNumericYuan(sItem.value) : undefined;
  const cVal = cItem?.status === "known" ? toNumericYuan(cItem.value) : undefined;
  const aVal = aItem?.status === "known" ? toNumericYuan(aItem.value) : undefined;

  let cursor = 0;
  const bars: BarSpec[] = [];

  if (pVal !== undefined) {
    bars.push({
      id: "P",
      label: "披露利润总额",
      shortLabel: "利润总额 P",
      metric: "P",
      start: 0,
      end: pVal,
      rawValue: pItem?.value,
      missing: false,
      clickable: Boolean(pItem?.evidenceIds.length),
      kind: "total",
    });
    cursor = pVal;
  } else {
    bars.push({
      id: "P",
      label: "披露利润总额",
      shortLabel: "利润总额 P",
      metric: "P",
      start: 0,
      end: 0,
      missing: true,
      clickable: Boolean(pItem?.evidenceIds.length),
      kind: "missing",
    });
  }

  const pushDelta = (
    metric: Metric,
    shortLabel: string,
    delta: number | undefined,
    item: typeof sItem,
  ) => {
    if (delta !== undefined) {
      const next = cursor + delta;
      bars.push({
        id: metric,
        label: metricName(metric),
        shortLabel,
        metric,
        start: cursor,
        end: next,
        rawValue: String(delta),
        missing: false,
        clickable: Boolean(item?.evidenceIds.length),
        kind: "delta",
      });
      cursor = next;
    } else {
      bars.push({
        id: metric,
        label: metricName(metric),
        shortLabel,
        metric,
        start: cursor,
        end: cursor,
        missing: true,
        clickable: Boolean(item?.evidenceIds.length),
        kind: "missing",
      });
    }
  };

  pushDelta("S_nr", "减政府补助", sVal !== undefined ? -sVal : undefined, sItem);
  pushDelta("C", "减研发资本化", cVal !== undefined ? -cVal : undefined, cItem);
  pushDelta("A", "加研发摊销", aVal, aItem);

  const finalNum = toNumericYuan(result.adjustedProfit ?? result.knownSubtotal);
  bars.push({
    id: "RESULT",
    label: result.adjustedProfit !== undefined ? "税前利润情景" : "已知税前小计",
    shortLabel: result.adjustedProfit !== undefined ? "调整情景 P*" : "已知小计",
    start: 0,
    end: finalNum ?? cursor,
    rawValue: result.adjustedProfit ?? result.knownSubtotal,
    missing: finalNum === undefined,
    clickable: false,
    kind: finalNum === undefined ? "missing" : "total",
  });

  const values = [0, ...bars.flatMap((b) => [b.start, b.end])];
  const minV = Math.min(...values);
  const maxV = Math.max(...values);
  const span = maxV - minV || 1;

  const width = 620;
  const height = 248;
  const padTop = 30;
  const padBottom = 52;
  const padX = 18;
  const plotH = height - padTop - padBottom;
  const colW = (width - padX * 2) / bars.length;
  const barW = Math.min(68, colW * 0.56);

  const yOf = (val: number) => padTop + ((maxV - val) / span) * plotH;
  const zeroY = yOf(0);

  const srSummary = bars
    .map((b) => `${b.shortLabel} ${b.missing ? "待补证" : formatMoneyText(b.rawValue, "元", true)}`)
    .join("；");

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto max-h-[260px] select-none overflow-visible"
        role="img"
        aria-label={`利润调整瀑布桥图：${srSummary}`}
      >
        <defs>
          <pattern id="mz-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--status-warning-fg)" strokeOpacity="0.45" strokeWidth="2" />
          </pattern>
        </defs>

        {/* Zero reference baseline */}
        <line
          x1={padX}
          x2={width - padX}
          y1={zeroY}
          y2={zeroY}
          stroke="var(--border-strong)"
          strokeWidth="1"
          strokeDasharray="3 3"
        />

        {bars.map((bar, index) => {
          const cx = padX + colW * index + colW / 2;
          const x = cx - barW / 2;
          const next = bars[index + 1];

          const topVal = Math.max(bar.start, bar.end);
          const botVal = Math.min(bar.start, bar.end);
          const yTop = yOf(topVal);
          const yBot = yOf(botVal);
          const rawH = Math.max(6, yBot - yTop);
          const rectY = bar.missing ? Math.min(Math.max(yOf(bar.end) - 18, padTop), height - padBottom - 36) : yTop;
          const rectH = bar.missing ? 36 : rawH;

          const fill =
            bar.kind === "missing"
              ? "url(#mz-hatch)"
              : bar.id === "RESULT"
                ? "var(--accent)"
                : bar.kind === "total"
                  ? "var(--text-primary)"
                  : bar.end >= bar.start
                    ? "var(--status-success-fg)"
                    : "var(--text-secondary)";

          const valueText = bar.missing
            ? "待补证"
            : bar.kind === "delta"
              ? `${bar.end >= bar.start ? "+" : ""}${compactShortYuan(bar.end - bar.start)}`
              : compactShortYuan(bar.end);

          const connectorY = yOf(bar.end);
          const nextCx = next ? padX + colW * (index + 1) + colW / 2 : 0;

          const labelAbove = bar.end >= bar.start;
          const valueY = labelAbove ? Math.max(16, rectY - 8) : rectY + rectH + 16;

          return (
            <g key={bar.id}>
              {next && index < bars.length - 2 ? (
                <line
                  x1={cx + barW / 2}
                  x2={nextCx - barW / 2}
                  y1={connectorY}
                  y2={connectorY}
                  stroke="var(--border-subtle)"
                  strokeWidth="1"
                />
              ) : null}

              <g
                role={bar.clickable ? "button" : undefined}
                tabIndex={bar.clickable ? 0 : undefined}
                aria-label={bar.clickable ? `查看${bar.label}证据，当前值 ${valueText}` : undefined}
                onClick={() => {
                  if (bar.clickable && bar.metric) onSelectMetric(bar.metric);
                }}
                onKeyDown={(e) => {
                  if (bar.clickable && bar.metric && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    onSelectMetric(bar.metric);
                  }
                }}
                className={bar.clickable ? "cursor-pointer focus:outline-none" : undefined}
              >
                <rect
                  x={x}
                  y={rectY}
                  width={barW}
                  height={rectH}
                  rx={6}
                  fill={fill}
                  fillOpacity={bar.missing ? 1 : bar.id === "RESULT" ? 0.92 : 0.85}
                  stroke={bar.missing ? "var(--status-warning-fg)" : "none"}
                  strokeDasharray={bar.missing ? "4 3" : undefined}
                  strokeWidth={bar.missing ? 1.5 : 0}
                />

                <text
                  x={cx}
                  y={valueY}
                  textAnchor="middle"
                  className="tabular"
                  fill={bar.missing ? "var(--status-warning-fg)" : "var(--text-primary)"}
                  fontSize="12"
                  fontWeight="600"
                >
                  {valueText}
                </text>

                <text
                  x={cx}
                  y={height - 10}
                  textAnchor="middle"
                  fill="var(--text-secondary)"
                  fontSize="12"
                  fontWeight="500"
                >
                  {bar.shortLabel}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
