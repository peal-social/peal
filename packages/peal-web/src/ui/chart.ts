import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

const ChartBarItemSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  value: Schema.Finite,
  color: Schema.optionalKey(Schema.String),
  detail: Schema.optionalKey(Schema.String),
});

export type ChartBarItem = typeof ChartBarItemSchema.Type;

export interface ChartCoord {
  readonly x: number;
  readonly y: number;
}

/**
 * Engine-independent compact numeric formatter for chart axes and tooltips
 * (`0` -> `"0"`, `950` -> `"950"`, `12400` -> `"12K"`, `1250000` -> `"1.3M"`).
 */
export const formatCompactNumber = (value: number): string => {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000) {
    const scaled = abs / 1_000_000;
    return `${sign}${scaled >= 10 ? Math.round(scaled) : scaled.toFixed(1).replace(/\.0$/u, "")}M`;
  }
  if (abs >= 1_000) {
    const scaled = abs / 1_000;
    return `${sign}${scaled >= 10 ? Math.round(scaled) : scaled.toFixed(1).replace(/\.0$/u, "")}K`;
  }
  return `${sign}${Math.round(abs)}`;
};

interface YAxisScale {
  readonly max: number;
  readonly ticks: ReadonlyArray<number>;
}

/**
 * Computes a clean, human-readable Y-axis ceiling and evenly spaced ticks
 * without floating-point jitter.
 */
export const computeYAxisTicks = (maxValue: number, intervals = 3): YAxisScale => {
  const safeMax = Math.max(1, maxValue);
  if (safeMax <= intervals && Number.isInteger(safeMax)) {
    const ticks: Array<number> = [];
    for (let v = 0; v <= safeMax; v += 1) {
      ticks.push(v);
    }
    return { max: safeMax, ticks };
  }
  const rawStep = safeMax / Math.max(1, intervals);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  let niceUnit = 10;
  if (normalized <= 1) {
    niceUnit = 1;
  } else if (normalized <= 2) {
    niceUnit = 2;
  } else if (normalized <= 2.5) {
    niceUnit = 2.5;
  } else if (normalized <= 5) {
    niceUnit = 5;
  }
  const step = niceUnit * magnitude;
  const max = Math.ceil(safeMax / step) * step;
  const ticks: Array<number> = [];
  for (let v = 0; v <= max + step * 0.001; v += step) {
    ticks.push(Math.round(v * 1000) / 1000);
  }
  return { max, ticks };
};

/**
 * Monotone cubic interpolation (Fritsch-Carlson) so smooth SVG lines never
 * overshoot below zero or create artificial waves between flat segments.
 */
export const buildSmoothPath = (coords: ReadonlyArray<ChartCoord>): string => {
  if (coords.length === 0) {
    return "";
  }
  if (coords.length === 1) {
    const pt = coords[0]!;
    return `M${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
  }
  if (coords.length === 2) {
    const a = coords[0]!;
    const b = coords[1]!;
    return `M${a.x.toFixed(1)} ${a.y.toFixed(1)} L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  }

  const n = coords.length;
  const dx: Array<number> = [];
  const dy: Array<number> = [];
  const slopes: Array<number> = [];

  for (let i = 0; i < n - 1; i += 1) {
    const xDiff = coords[i + 1]!.x - coords[i]!.x;
    const yDiff = coords[i + 1]!.y - coords[i]!.y;
    dx.push(xDiff);
    dy.push(yDiff);
    slopes.push(xDiff === 0 ? 0 : yDiff / xDiff);
  }

  const tangents: Array<number> = [slopes[0]!];
  for (let i = 1; i < n - 1; i += 1) {
    const prev = slopes[i - 1]!;
    const curr = slopes[i]!;
    if (prev * curr <= 0) {
      tangents.push(0);
    } else {
      const w1 = dx[i - 1]! + 2 * dx[i]!;
      const w2 = 2 * dx[i - 1]! + dx[i]!;
      tangents.push((w1 + w2) / (w1 / prev + w2 / curr));
    }
  }
  tangents.push(slopes[n - 2]!);

  const parts: Array<string> = [`M${coords[0]!.x.toFixed(1)} ${coords[0]!.y.toFixed(1)}`];
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = coords[i]!;
    const p1 = coords[i + 1]!;
    const h = dx[i]! / 3;
    const cp1x = p0.x + h;
    const cp1y = p0.y + tangents[i]! * h;
    const cp2x = p1.x - h;
    const cp2y = p1.y - tangents[i + 1]! * h;
    parts.push(
      `C${cp1x.toFixed(1)} ${cp1y.toFixed(1)} ${cp2x.toFixed(1)} ${cp2y.toFixed(1)} ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`,
    );
  }
  return parts.join(" ");
};

export const buildAreaPath = (
  linePath: string,
  firstX: number,
  lastX: number,
  baselineY: number,
): string =>
  linePath === ""
    ? ""
    : `${linePath} L${lastX.toFixed(1)} ${baselineY.toFixed(1)} L${firstX.toFixed(1)} ${baselineY.toFixed(1)} Z`;

const ChartHoverMsg = UiSchema.TaggedEnum({
  Hovered: { index: Schema.NullOr(Schema.Int) },
});

const BarChartProps = Schema.Struct({
  items: Schema.Array(ChartBarItemSchema),
  ariaLabel: Schema.String,
  valueLabel: Schema.String,
  emptyLabel: Schema.String,
  color: Schema.optionalKey(Schema.String),
  height: Schema.optionalKey(Schema.Finite),
});

/**
 * Compact vertical column chart for daily time-bucket inspection (zero external
 * dependencies, token-styled hover readout).
 */
export const BarChart = Html.component({
  name: "BarChart",
  restore: false,
  props: BarChartProps,
  model: Schema.Struct({ activeIndex: Schema.NullOr(Schema.Int) }),
  message: ChartHoverMsg,
}).make({
  init: () => ({ activeIndex: null }),
  update: {
    Hovered: ($, { index }) =>
      $.model.activeIndex === index ? $.model : $.evolve({ activeIndex: index }),
  },
  view: (h, model) => {
    const { items, ariaLabel, valueLabel, emptyLabel } = h.props;
    if (items.length === 0) {
      return h.p.class("m-0 py-8 text-center text-xs text-ink-tertiary").children(emptyLabel);
    }

    const defaultColor = h.props.color ?? "var(--peal-accent)";
    const maxVal = Math.max(1, ...items.map((item) => item.value));
    const height = h.props.height ?? 164;
    const width = 640;
    const padLeft = 40;
    const padRight = 12;
    const padTop = 12;
    const padBottom = 24;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const baselineY = padTop + plotH;
    const { max, ticks } = computeYAxisTicks(maxVal, 3);
    const slotW = plotW / items.length;
    const barW = Math.min(28, Math.max(6, slotW * 0.56));
    const activeItem =
      model.activeIndex !== null && model.activeIndex >= 0 && model.activeIndex < items.length
        ? items[model.activeIndex]!
        : null;

    return h.div
      .class("flex flex-col gap-2 select-none")
      .on("pointerleave", ChartHoverMsg.Hovered({ index: null }))
      .children(
        h.div.class("flex min-h-[20px] items-center justify-between gap-2 text-xs").children(
          activeItem !== null
            ? h.div.class("inline-flex items-center gap-2").children(
                h.span
                  .attr("aria-hidden", "true")
                  .class("size-2 shrink-0 rounded-full")
                  .style({ backgroundColor: activeItem.color ?? defaultColor }),
                h.span.class("font-medium text-ink-primary").children(activeItem.label),
                h.span
                  .class("font-semibold text-ink-primary tabular-nums")
                  .children(activeItem.value.toLocaleString("en-US")),
                h.span.class("text-ink-tertiary").children(valueLabel),
              )
            : h.span.class("text-ink-tertiary").children(valueLabel),
          h.span
            .class("text-[11px] text-ink-tertiary tabular-nums")
            .children(items.reduce((sum, item) => sum + item.value, 0).toLocaleString("en-US")),
        ),
        h
          .el("svg")
          .attrs({
            role: "img",
            "aria-label": ariaLabel,
            viewBox: `0 0 ${width} ${height}`,
            class: "w-full overflow-visible",
            style: `height:${height}px`,
          })
          .children(
            ...ticks.map((tick) => {
              const y = baselineY - (tick / max) * plotH;
              return h.el("g").children(
                h.el("line").attrs({
                  x1: String(padLeft),
                  y1: y.toFixed(1),
                  x2: String(width - padRight),
                  y2: y.toFixed(1),
                  stroke: "var(--peal-border-hairline)",
                  "stroke-width": "1",
                  "stroke-dasharray": tick === 0 ? undefined : "2 3",
                }),
                h
                  .el("text")
                  .attrs({
                    x: String(padLeft - 8),
                    y: (y + 3.5).toFixed(1),
                    "text-anchor": "end",
                    fill: "var(--peal-ink-tertiary)",
                    "font-size": "10",
                  })
                  .children(formatCompactNumber(tick)),
              );
            }),
            ...items.map((item, idx) => {
              const cx = padLeft + idx * slotW + slotW / 2;
              const barH = Math.max(2, (item.value / max) * plotH);
              const y = baselineY - barH;
              const active = model.activeIndex === idx;
              const showLabel =
                items.length <= 7 ||
                idx === 0 ||
                idx === items.length - 1 ||
                idx % Math.ceil(items.length / 5) === 0;
              return h.el("g").children(
                h.el("rect").attrs({
                  x: (cx - barW / 2).toFixed(1),
                  y: y.toFixed(1),
                  width: barW.toFixed(1),
                  height: barH.toFixed(1),
                  rx: "3",
                  fill: item.color ?? defaultColor,
                  "fill-opacity": model.activeIndex === null || active ? "0.9" : "0.4",
                  class: "transition-opacity duration-120",
                }),
                showLabel &&
                  h
                    .el("text")
                    .attrs({
                      x: cx.toFixed(1),
                      y: String(height - 6),
                      "text-anchor": "middle",
                      fill: "var(--peal-ink-tertiary)",
                      "font-size": "10",
                    })
                    .children(item.label),
                h
                  .el("rect")
                  .attrs({
                    x: (padLeft + idx * slotW).toFixed(1),
                    y: String(padTop),
                    width: slotW.toFixed(1),
                    height: String(plotH),
                    fill: "transparent",
                  })
                  .on("pointerenter", ChartHoverMsg.Hovered({ index: idx })),
              );
            }),
          ),
      );
  },
});

export interface InsightsChartSegment {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly value: number;
  readonly formatted: string;
  readonly sharePct: number | null;
}

export interface InsightsChartSlice {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly total: number | null;
  readonly formattedTotal: string;
  readonly segments: ReadonlyArray<InsightsChartSegment>;
}

export interface InsightsChartLineSeries {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly values: ReadonlyArray<number | null>;
}

interface InsightsChartOptions<Msg> {
  readonly slices: ReadonlyArray<InsightsChartSlice>;
  readonly lineSeries?: ReadonlyArray<InsightsChartLineSeries> | undefined;
  readonly chartMode: "bars" | "line";
  readonly logScale?: boolean | undefined;
  readonly formatTick?: ((value: number) => string) | undefined;
  readonly ariaLabel: string;
  readonly emptyLabel: string;
  readonly height?: number | undefined;
  readonly compact?: boolean | undefined;
  readonly isDateAxis?: boolean | undefined;
  readonly hoveredSlice: string | null;
  readonly hoveredSegment: string | null;
  readonly selectedSlice: string | null;
  readonly selectedSegment: string | null;
  readonly onHover: (sliceKey: string | null, segmentKey: string | null) => Msg;
  readonly onSelect: (sliceKey: string, segmentKey: string | null) => Msg;
}

interface LogAxisScale {
  readonly minLog: number;
  readonly maxLog: number;
  readonly ticks: ReadonlyArray<number>;
}

export const computeLogAxisTicks = (rawMax: number): LogAxisScale => {
  const safeMax = Math.max(10, rawMax);
  const maxExp = Math.max(1, Math.ceil(Math.log10(safeMax)));
  const ticks: Array<number> = [];
  for (let exp = 0; exp <= maxExp; exp += 1) {
    ticks.push(10 ** exp);
  }
  return { minLog: 0, maxLog: maxExp, ticks };
};

const formatSharePct = (pct: number | null): string => {
  if (pct === null) {
    return "";
  }
  if (pct === 0 || pct === 100) {
    return `${Math.round(pct)}%`;
  }
  return `${pct.toFixed(1)}%`;
};

const windowSegmentsAroundFocus = (
  segments: ReadonlyArray<InsightsChartSegment>,
  focusedKey: string | null,
  maxRows = 5,
): ReadonlyArray<InsightsChartSegment> => {
  const reversed = [...segments].toReversed().filter((seg) => seg.value > 0);
  if (reversed.length <= maxRows) {
    return reversed;
  }
  if (focusedKey === null) {
    return reversed.slice(0, maxRows);
  }
  const activeIdx = reversed.findIndex((seg) => seg.key === focusedKey);
  if (activeIdx === -1) {
    return reversed.slice(0, maxRows);
  }
  const half = Math.floor(maxRows / 2);
  const start = Math.max(0, Math.min(reversed.length - maxRows, activeIdx - half));
  return reversed.slice(start, start + maxRows);
};

/**
 * Interactive stacked bar & multi-series line chart modeled for calm analytical
 * workbenches: slim vertical columns with seamless segment separators, right-aligned
 * Y-axis ticks, dashed hairlines, optional log scale, bidirectional table<->chart
 * hover focus, edge-aware floating share-% tooltip, and click-to-drill-down.
 */
export const InsightsStackedChart = <Msg>(h: Html.H<Msg>, options: InsightsChartOptions<Msg>) => {
  const { slices, chartMode, compact = false, logScale = false, isDateAxis = false } = options;
  if (slices.length === 0) {
    return h.div
      .class("flex min-h-[200px] items-center justify-center text-xs text-ink-tertiary")
      .children(options.emptyLabel);
  }

  const height = options.height ?? (compact ? 220 : 300);
  const width = compact ? 408 : 960;
  const padLeft = 12;
  const padRight = 46;
  const padTop = 14;
  const padBottom = 10;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const baselineY = padTop + plotH;
  const surfaceStroke = compact ? "var(--peal-surface-subtle)" : "var(--peal-canvas)";

  const formatTick = options.formatTick ?? formatCompactNumber;

  const stackTotals = slices.map((slice) => {
    if (chartMode === "line" && options.lineSeries !== undefined && options.lineSeries.length > 0) {
      return 0;
    }
    const segSum = slice.segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);
    return Math.max(segSum, slice.total ?? 0);
  });
  const grandTotal = stackTotals.reduce((sum, value) => sum + value, 0);
  const lineValues = (options.lineSeries ?? []).flatMap((series) =>
    series.values.filter((v): v is number => v !== null && v > 0),
  );
  const rawMax = Math.max(1, ...stackTotals, ...lineValues);

  const logAxis = logScale ? computeLogAxisTicks(rawMax) : null;
  const linearAxis = logScale ? null : computeYAxisTicks(rawMax, compact ? 3 : 4);
  const yTicks = logAxis !== null ? logAxis.ticks : (linearAxis?.ticks ?? [0, 1]);

  const yOf = (value: number): number => {
    if (logAxis !== null) {
      const clamped = Math.max(1, value);
      const ratio = (Math.log10(clamped) - logAxis.minLog) / Math.max(1, logAxis.maxLog);
      return baselineY - Math.max(0, Math.min(1, ratio)) * plotH;
    }
    const maxVal = linearAxis?.max ?? 1;
    return baselineY - (Math.max(0, value) / Math.max(1, maxVal)) * plotH;
  };

  const slotW = plotW / Math.max(1, slices.length);
  const barW = Math.min(compact ? 11 : 12, Math.max(6, slotW * 0.22));

  const focusSlice = options.selectedSlice ?? options.hoveredSlice;
  const focusSegment =
    options.selectedSlice !== null ? options.selectedSegment : options.hoveredSegment;
  const hasFocus = focusSlice !== null || focusSegment !== null;

  const hoveredSliceObj =
    options.hoveredSlice === null
      ? null
      : (slices.find((s) => s.key === options.hoveredSlice) ?? null);
  const hoveredSliceIdx =
    hoveredSliceObj === null ? -1 : slices.findIndex((s) => s.key === hoveredSliceObj.key);

  let maxVisibleLabels = compact ? 5 : 10;
  if (isDateAxis) {
    maxVisibleLabels = compact ? 3 : 5;
  }
  const labelStep =
    slices.length <= maxVisibleLabels ? 1 : Math.ceil(slices.length / maxVisibleLabels);

  const formatAxisSliceLabel = (label: string): string => {
    if (!isDateAxis) {
      return label;
    }
    if (/^\d{4}-\d{2}-\d{2}$/u.test(label)) {
      return `${label.slice(5, 7)}/${label.slice(8, 10)}`;
    }
    return label;
  };

  // Track the vertical midpoint of the hovered bar/segment so the floating
  // tooltip aligns directly beside the data the pointer is resting on.
  let hoveredAnchorY = padTop + plotH * 0.35;

  const renderLinePlot = () => {
    const seriesList: ReadonlyArray<InsightsChartLineSeries> =
      options.lineSeries !== undefined && options.lineSeries.length > 0
        ? options.lineSeries
        : [
            {
              key: "total",
              label: options.ariaLabel,
              color: "var(--peal-accent)",
              values: slices.map((s) => s.total),
            },
          ];

    const hoveredX = hoveredSliceIdx >= 0 ? padLeft + hoveredSliceIdx * slotW + slotW / 2 : null;
    if (hoveredSliceIdx >= 0) {
      const sliceVals = seriesList.flatMap((series) => {
        const value = series.values[hoveredSliceIdx];
        return value !== null && value !== undefined ? [value] : [];
      });
      if (sliceVals.length > 0) {
        hoveredAnchorY = yOf(Math.max(...sliceVals));
      }
    }

    return [
      hoveredX !== null &&
        h.el("line").attrs({
          x1: hoveredX.toFixed(1),
          y1: String(padTop),
          x2: hoveredX.toFixed(1),
          y2: String(baselineY),
          stroke: "var(--peal-border-subtle)",
          "stroke-width": "1",
          "stroke-dasharray": "2 2",
          class: "pointer-events-none",
        }),
      ...seriesList.map((series, sIdx) => {
        const coords: Array<ChartCoord & { readonly sliceIdx: number; readonly val: number }> = [];
        for (let i = 0; i < slices.length; i += 1) {
          const val = series.values[i];
          if (val !== null && val !== undefined) {
            coords.push({
              x: padLeft + i * slotW + slotW / 2,
              y: yOf(val),
              sliceIdx: i,
              val,
            });
          }
        }
        if (coords.length === 0) {
          return null;
        }
        const lineD = buildSmoothPath(coords);
        const isDimmed = focusSegment !== null && focusSegment !== series.key;
        const singleSeriesArea =
          seriesList.length === 1 && coords.length > 1
            ? buildAreaPath(lineD, coords[0]!.x, coords[coords.length - 1]!.x, baselineY)
            : "";
        return h.el("g").children(
          singleSeriesArea !== "" &&
            h.el("path").attrs({
              d: singleSeriesArea,
              fill: series.color,
              "fill-opacity": isDimmed ? "0.04" : "0.10",
            }),
          h.el("path").attrs({
            d: lineD,
            fill: "none",
            stroke: series.color,
            "stroke-width": isDimmed ? "1.25" : "1.75",
            "stroke-opacity": isDimmed ? "0.3" : "0.95",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          }),
          ...coords.map((pt) => {
            const slice = slices[pt.sliceIdx]!;
            const isActivePt =
              (options.hoveredSlice === slice.key || options.selectedSlice === slice.key) &&
              (focusSegment === null || focusSegment === series.key);
            let pointRadius = "0";
            if (isActivePt) {
              pointRadius = "4";
            } else if (coords.length <= 16) {
              pointRadius = "2.25";
            }
            return h.el("circle").attrs({
              cx: pt.x.toFixed(1),
              cy: pt.y.toFixed(1),
              r: pointRadius,
              fill: isActivePt ? surfaceStroke : series.color,
              stroke: series.color,
              "stroke-width": isActivePt ? "2" : "0",
              "fill-opacity": isDimmed ? "0.3" : "1",
              "data-series-idx": String(sIdx),
            });
          }),
        );
      }),
    ];
  };

  const renderStackedBars = () =>
    slices.map((slice, idx) => {
      const cx = padLeft + idx * slotW + slotW / 2;
      const x = cx - barW / 2;
      const positiveSegments = slice.segments.filter((s) => s.value > 0);
      const sliceTotal =
        positiveSegments.length > 0
          ? positiveSegments.reduce((sum, s) => sum + s.value, 0)
          : Math.max(0, slice.total ?? 0);

      if (sliceTotal <= 0) {
        return null;
      }

      const topY = yOf(sliceTotal);
      const totalBarH = Math.max(3, baselineY - topY);
      const segmentsToDraw: ReadonlyArray<InsightsChartSegment> =
        positiveSegments.length > 0
          ? positiveSegments
          : [
              {
                key: slice.key,
                label: slice.label,
                color: slice.color,
                value: sliceTotal,
                formatted: slice.formattedTotal,
                sharePct: grandTotal > 0 ? (sliceTotal / grandTotal) * 100 : 100,
              },
            ];

      if (options.hoveredSlice === slice.key && options.hoveredSegment === null) {
        hoveredAnchorY = topY + totalBarH * 0.35;
      }

      let cursorY = baselineY;
      const hasMultipleSegments = segmentsToDraw.length > 1;

      return h.el("g").children(
        ...segmentsToDraw.map((seg, segIdx) => {
          const share = seg.value / Math.max(1, sliceTotal);
          const rawSegH = share * totalBarH;
          const isTop = segIdx === segmentsToDraw.length - 1;
          const segH = isTop
            ? Math.max(2, cursorY - topY)
            : Math.max(2, Math.min(rawSegH, cursorY - topY));
          const y = cursorY - segH;
          cursorY = y;

          if (options.hoveredSlice === slice.key && options.hoveredSegment === seg.key) {
            hoveredAnchorY = y + segH / 2;
          }

          const segmentKeyForEvent = positiveSegments.length > 0 ? seg.key : null;
          const matchesSlice = focusSlice === null || focusSlice === slice.key;
          const matchesSeg = focusSegment === null || focusSegment === seg.key;

          let fillOpacity = "0.94";
          if (hasFocus) {
            if (matchesSlice && matchesSeg) {
              fillOpacity = "1";
            } else if (matchesSlice && focusSlice === slice.key) {
              // Keep sibling segments inside the actively hovered/selected bar legible
              fillOpacity = "0.72";
            } else {
              fillOpacity = "0.36";
            }
          }

          return h
            .el("rect")
            .attrs({
              x: x.toFixed(1),
              y: y.toFixed(1),
              width: barW.toFixed(1),
              height: Math.max(2, segH).toFixed(1),
              rx: isTop ? "2" : "0",
              fill: seg.color,
              "fill-opacity": fillOpacity,
              stroke: hasMultipleSegments ? surfaceStroke : undefined,
              "stroke-width": hasMultipleSegments ? "1" : undefined,
              class: "cursor-pointer transition-opacity duration-120",
              "data-slice-key": slice.key,
              "data-segment-key": seg.key,
            })
            .on("pointerenter", options.onHover(slice.key, segmentKeyForEvent))
            .on("click", options.onSelect(slice.key, segmentKeyForEvent));
        }),
      );
    });

  const plotElements = chartMode === "line" ? renderLinePlot() : renderStackedBars();

  // Edge-aware tooltip anchoring: left-half columns float right of the bar;
  // right-half columns flip cleanly to the left of the bar so the tooltip never
  // covers the bar under the pointer or clips outside the panel.
  const columnCenterX = hoveredSliceIdx >= 0 ? padLeft + hoveredSliceIdx * slotW + slotW / 2 : 0;
  const flipLeft =
    hoveredSliceIdx >= 0 && slices.length > 1 && hoveredSliceIdx >= slices.length / 2;
  const tooltipStyle: Record<string, string> = {};
  if (hoveredSliceIdx >= 0) {
    const topPx = Math.max(6, Math.min(plotH - 72, Math.round(hoveredAnchorY - 28)));
    tooltipStyle["top"] = `${topPx}px`;
    if (flipLeft) {
      const rightPct = Math.max(
        4,
        Math.min(72, ((width - (columnCenterX - barW / 2 - 10)) / width) * 100),
      );
      tooltipStyle["right"] = `${rightPct.toFixed(1)}%`;
    } else {
      const leftPct = Math.max(4, Math.min(62, ((columnCenterX + barW / 2 + 10) / width) * 100));
      tooltipStyle["left"] = `${leftPct.toFixed(1)}%`;
    }
  }

  const renderTooltipBody = () => {
    if (hoveredSliceObj === null) {
      return null;
    }

    if (
      chartMode === "line" &&
      options.lineSeries !== undefined &&
      options.lineSeries.length > 0 &&
      hoveredSliceIdx >= 0
    ) {
      const pointRows = options.lineSeries
        .flatMap((series) => {
          const val = series.values[hoveredSliceIdx];
          return val !== null && val !== undefined
            ? [{ key: series.key, label: series.label, color: series.color, value: val }]
            : [];
        })
        .toSorted((a, b) => b.value - a.value)
        .slice(0, 5);

      if (pointRows.length > 0) {
        return h.div.class("flex flex-col gap-0.5").children(
          h.div
            .class("mb-0.5 text-[11px] font-medium text-ink-tertiary")
            .children(hoveredSliceObj.label),
          ...pointRows.map((entry) => {
            const activeRow =
              options.hoveredSegment === null || options.hoveredSegment === entry.key;
            return h.div
              .class(
                cn(
                  "flex items-center justify-between gap-3 text-[11px] tabular-nums",
                  activeRow ? "text-ink-primary font-medium" : "text-ink-tertiary",
                ),
              )
              .children(
                h.span
                  .class("inline-flex min-w-0 items-center gap-1.5")
                  .children(
                    h.span
                      .attr("aria-hidden", "true")
                      .class("size-2 shrink-0 rounded-[2px]")
                      .style({ backgroundColor: entry.color }),
                    h.span.class("truncate").children(entry.label),
                  ),
                h.span.class("shrink-0").children(formatTick(entry.value)),
              );
          }),
        );
      }
    }

    const visibleSegments = windowSegmentsAroundFocus(
      hoveredSliceObj.segments,
      options.hoveredSegment,
      5,
    );
    if (visibleSegments.length > 0) {
      return h.div.class("flex flex-col gap-0.5").children(
        ...visibleSegments.map((seg) => {
          const hasFocusedSegment = options.hoveredSegment !== null;
          const activeRow = !hasFocusedSegment || options.hoveredSegment === seg.key;
          return h.div
            .class(
              cn(
                "flex items-center justify-between gap-3 text-[11px] leading-[18px] tabular-nums",
                activeRow ? "text-ink-primary font-medium" : "text-ink-tertiary",
              ),
            )
            .children(
              h.span
                .class("inline-flex min-w-0 items-center gap-1.5")
                .children(
                  h.span
                    .attr("aria-hidden", "true")
                    .class("size-2 shrink-0 rounded-[2px]")
                    .style({ backgroundColor: seg.color }),
                  h.span.class("truncate").children(seg.label),
                ),
              h.span
                .class("inline-flex shrink-0 items-center gap-2")
                .children(
                  h.span.children(seg.formatted),
                  seg.sharePct !== null &&
                    h.span
                      .class(
                        activeRow
                          ? "w-10 text-right text-ink-secondary"
                          : "w-10 text-right text-ink-tertiary",
                      )
                      .children(formatSharePct(seg.sharePct)),
                ),
            );
        }),
      );
    }

    const sliceShare =
      hoveredSliceObj.total !== null && grandTotal > 0
        ? (hoveredSliceObj.total / grandTotal) * 100
        : null;

    return h.div
      .class("flex items-center justify-between gap-3 text-[11px] leading-[18px] tabular-nums")
      .children(
        h.span
          .class("inline-flex min-w-0 items-center gap-1.5 font-medium text-ink-primary")
          .children(
            h.span
              .attr("aria-hidden", "true")
              .class("size-2 shrink-0 rounded-[2px]")
              .style({ backgroundColor: hoveredSliceObj.color }),
            h.span.class("truncate").children(hoveredSliceObj.label),
          ),
        h.span
          .class("inline-flex shrink-0 items-center gap-2")
          .children(
            h.span.class("font-medium text-ink-primary").children(hoveredSliceObj.formattedTotal),
            sliceShare !== null &&
              h.span
                .class("w-10 text-right text-ink-tertiary")
                .children(formatSharePct(sliceShare)),
          ),
      );
  };

  return h.div
    .class("relative flex flex-col select-none")
    .on("pointerleave", options.onHover(null, null))
    .children(
      // Main SVG plot
      h
        .el("svg")
        .attrs({
          role: "img",
          "aria-label": options.ariaLabel,
          viewBox: `0 0 ${width} ${height}`,
          class: "w-full overflow-visible",
          style: `height:${height}px`,
        })
        .children(
          // Dashed horizontal gridlines & right-aligned Y-axis labels
          ...yTicks.map((tick, idx) => {
            const y = yOf(tick);
            return h.el("g").children(
              h.el("line").attrs({
                x1: String(padLeft),
                y1: y.toFixed(1),
                x2: String(width - padRight),
                y2: y.toFixed(1),
                stroke: "var(--peal-border-hairline)",
                "stroke-width": "1",
                "stroke-dasharray": idx === 0 ? undefined : "2 3",
              }),
              h
                .el("text")
                .attrs({
                  x: String(width - padRight + 10),
                  y: (y + 3.5).toFixed(1),
                  "text-anchor": "start",
                  fill: "var(--peal-ink-tertiary)",
                  "font-size": "11",
                  class: "tabular-nums",
                })
                .children(formatTick(tick)),
            );
          }),
          // Transparent full-column hit zones for effortless hover & click
          ...slices.map((slice, idx) =>
            h
              .el("rect")
              .attrs({
                x: (padLeft + idx * slotW).toFixed(1),
                y: String(padTop),
                width: slotW.toFixed(1),
                height: String(plotH),
                fill: "transparent",
                class: "cursor-pointer",
              })
              .on("pointerenter", options.onHover(slice.key, null))
              .on("click", options.onSelect(slice.key, null)),
          ),
          // Active plot layer (bars or smooth lines)
          ...plotElements,
        ),
      // Floating cross-highlight popover anchored cleanly beside the hovered data
      hoveredSliceObj !== null &&
        h.div
          .attrs({
            role: "status",
            "aria-live": "polite",
          })
          .class(
            "pointer-events-none absolute z-20 min-w-[164px] max-w-[232px] rounded-[6px] " +
              "border-[0.5px] border-overlay bg-surface-overlay px-2.5 py-1.5 shadow-popover",
          )
          .style(tooltipStyle)
          .children(renderTooltipBody()),
      // X-axis label strip aligned cleanly under each column with active pill highlight
      h.div
        .class("mt-1.5 flex items-center")
        .style({
          paddingLeft: `${(padLeft / width) * 100}%`,
          paddingRight: `${(padRight / width) * 100}%`,
        })
        .children(
          ...slices.map((slice, idx) => {
            const isHighlighted =
              options.hoveredSlice === slice.key || options.selectedSlice === slice.key;
            const visible = idx % labelStep === 0 || idx === slices.length - 1 || isHighlighted;
            const showDot = !isDateAxis && (!compact || slices.length <= 5);
            return h.div.class("flex min-w-0 flex-1 items-center justify-center").children(
              visible &&
                h.button
                  .attrs({
                    type: "button",
                    "aria-label": `Chart slice: ${slice.label}`,
                    "aria-pressed": options.selectedSlice === slice.key ? "true" : "false",
                  })
                  .class(
                    cn(
                      "rounded-control inline-flex max-w-full cursor-pointer items-center gap-1.5 px-1.5 py-0.5 " +
                        "text-[11px] transition-colors duration-120",
                      isHighlighted
                        ? "bg-surface-active text-ink-primary font-medium"
                        : "text-ink-tertiary hover:text-ink-secondary",
                    ),
                  )
                  .on("pointerenter", options.onHover(slice.key, null))
                  .on("click", options.onSelect(slice.key, null))
                  .children(
                    showDot &&
                      h.span
                        .attr("aria-hidden", "true")
                        .class(
                          compact
                            ? "size-1.5 shrink-0 rounded-full"
                            : "size-2 shrink-0 rounded-full",
                        )
                        .style({ backgroundColor: slice.color }),
                    h.span
                      .class(isDateAxis ? "whitespace-nowrap tabular-nums" : "truncate")
                      .children(formatAxisSliceLabel(slice.label)),
                  ),
            );
          }),
        ),
    );
};
