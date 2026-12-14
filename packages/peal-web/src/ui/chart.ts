import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

export const ChartPointSchema = Schema.Struct({
  label: Schema.String,
  value: Schema.Finite,
  detail: Schema.optionalKey(Schema.String),
});

export type ChartPoint = typeof ChartPointSchema.Type;

export const ChartBarItemSchema = Schema.Struct({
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
 * (`0` -> `"0"`, `950` -> `"950"`, `12400` -> `"12.4K"`, `1250000` -> `"1.3M"`).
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

export interface YAxisScale {
  readonly max: number;
  readonly ticks: ReadonlyArray<number>;
}

/**
 * Computes a clean, human-readable Y-axis ceiling and evenly spaced ticks
 * without floating-point jitter.
 */
export const computeYAxisTicks = (maxValue: number, intervals = 3): YAxisScale => {
  const safeMax = Math.max(1, maxValue);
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

/**
 * Decorative inline sparkline (`68×26` compact default, or `fluid: true` to
 * stretch smoothly across resized KPI cards with constant-weight strokes).
 * Renders directly from Peal CSS variables with zero external dependencies.
 */
export const Sparkline = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly values: ReadonlyArray<number>;
    readonly color?: string | undefined;
    readonly fluid?: boolean | undefined;
    readonly class?: string | undefined;
  },
) => {
  const { values } = options;
  if (values.length < 2) {
    return undefined;
  }
  const color = options.color ?? "var(--peal-accent)";
  const fluid = options.fluid === true;
  const width = fluid ? 160 : 68;
  const height = fluid ? 48 : 26;
  const padY = 4;
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = Math.max(1, maxVal - minVal);
  const stepX = width / (values.length - 1);

  const coords: Array<ChartCoord> = values.map((v, idx) => ({
    x: idx * stepX,
    y:
      maxVal === minVal
        ? height / 2
        : padY + (height - padY * 2) - ((v - minVal) / span) * (height - padY * 2),
  }));

  const lineD = buildSmoothPath(coords);
  const areaD = buildAreaPath(lineD, coords[0]!.x, coords[coords.length - 1]!.x, height);

  return h
    .el("svg")
    .attrs({
      "aria-hidden": "true",
      viewBox: `0 0 ${width} ${height}`,
      ...(fluid ? { preserveAspectRatio: "none" } : {}),
      class: cn(
        fluid ? "h-full w-full overflow-visible" : "h-[26px] w-[68px] shrink-0 overflow-visible",
        options.class,
      ),
    })
    .children(
      h.el("path").attrs({
        d: areaD,
        fill: color,
        "fill-opacity": "0.14",
      }),
      h.el("path").attrs({
        d: lineD,
        fill: "none",
        stroke: color,
        "stroke-width": fluid ? "1.75" : "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        ...(fluid ? { "vector-effect": "non-scaling-stroke" } : {}),
      }),
    );
};

const AreaLineChartProps = Schema.Struct({
  points: Schema.Array(ChartPointSchema),
  ariaLabel: Schema.String,
  seriesLabel: Schema.String,
  emptyLabel: Schema.String,
  color: Schema.optionalKey(Schema.String),
  height: Schema.optionalKey(Schema.Finite),
  summaryMode: Schema.optionalKey(Schema.Literals(["sum", "latest"])),
});

const ChartHoverMsg = UiSchema.TaggedEnum({
  Hovered: { index: Schema.NullOr(Schema.Int) },
});

/**
 * Interactive token-styled SVG area/line chart with smooth monotone curves,
 * Y-axis scale ticks, pointer/keyboard hover crosshair, and floating value readout.
 */
export const AreaLineChart = Html.component({
  name: "AreaLineChart",
  restore: false,
  props: AreaLineChartProps,
  model: Schema.Struct({ activeIndex: Schema.NullOr(Schema.Int) }),
  message: ChartHoverMsg,
}).make({
  init: () => ({ activeIndex: null }),
  update: {
    Hovered: ($, { index }) =>
      $.model.activeIndex === index ? $.model : $.evolve({ activeIndex: index }),
  },
  view: (h, model) => {
    const { points, ariaLabel, seriesLabel, emptyLabel } = h.props;
    if (points.length === 0) {
      return h.p.class("m-0 py-10 text-center text-xs text-ink-tertiary").children(emptyLabel);
    }

    const color = h.props.color ?? "var(--peal-accent)";
    const height = h.props.height ?? 210;
    const width = 1040;
    const padLeft = 44;
    const padRight = 16;
    const padTop = 14;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const baselineY = padTop + plotH;

    const rawMax = Math.max(1, ...points.map((p) => p.value));
    const { max, ticks } = computeYAxisTicks(rawMax, 3);
    const stepX = points.length === 1 ? 0 : plotW / (points.length - 1);

    const coords = points.map((pt, idx) => ({
      x: points.length === 1 ? padLeft + plotW / 2 : padLeft + idx * stepX,
      y: baselineY - (pt.value / max) * plotH,
      pt,
      idx,
    }));

    const lineD = buildSmoothPath(coords);
    const areaD =
      coords.length > 1
        ? buildAreaPath(lineD, coords[0]!.x, coords[coords.length - 1]!.x, baselineY)
        : "";

    const activeIdx =
      model.activeIndex !== null && model.activeIndex >= 0 && model.activeIndex < coords.length
        ? model.activeIndex
        : null;
    const activeCoord = activeIdx === null ? null : coords[activeIdx]!;

    const xLabelIndices: ReadonlyArray<number> =
      points.length <= 3
        ? points.map((_, i) => i)
        : [0, Math.floor((points.length - 1) / 2), points.length - 1];

    const gradId = h.id("area-grad");
    const summaryValue =
      h.props.summaryMode === "latest"
        ? points[points.length - 1]!.value
        : points.reduce((sum, p) => sum + p.value, 0);
    const bandWidth = points.length === 1 ? plotW : Math.max(8, plotW / points.length);

    return h.div
      .class("relative flex flex-col gap-2 select-none")
      .on("pointerleave", ChartHoverMsg.Hovered({ index: null }))
      .children(
        // Top live readout strip: shows hovered point or period total
        h.div
          .class("flex min-h-[22px] items-center justify-between gap-2 text-xs")
          .children(
            activeCoord !== null
              ? h.div
                  .class("inline-flex items-center gap-2")
                  .children(
                    h.span
                      .attr("aria-hidden", "true")
                      .class("size-2 shrink-0 rounded-full")
                      .style({ backgroundColor: color }),
                    h.span.class("font-medium text-ink-primary").children(activeCoord.pt.label),
                    h.span
                      .class("font-semibold text-ink-primary tabular-nums")
                      .children(activeCoord.pt.value.toLocaleString("en-US")),
                    h.span.class("text-ink-tertiary").children(seriesLabel),
                    activeCoord.pt.detail !== undefined &&
                      h.span.class("text-ink-tertiary").children(`· ${activeCoord.pt.detail}`),
                  )
              : h.div
                  .class("inline-flex items-center gap-2 text-ink-tertiary")
                  .children(
                    h.span
                      .attr("aria-hidden", "true")
                      .class("size-2 shrink-0 rounded-full")
                      .style({ backgroundColor: color }),
                    h.span.children(seriesLabel),
                    h.span
                      .class("font-medium text-ink-secondary tabular-nums")
                      .children(summaryValue.toLocaleString("en-US")),
                  ),
            h.span
              .class("text-[11px] text-ink-tertiary tabular-nums")
              .children(
                points.length === 1
                  ? points[0]!.label
                  : `${points[0]!.label} — ${points[points.length - 1]!.label}`,
              ),
          ),
        // Responsive SVG canvas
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
            h.el("defs").children(
              h
                .el("linearGradient")
                .attrs({ id: gradId, x1: "0", y1: "0", x2: "0", y2: "1" })
                .children(
                  h.el("stop").attrs({
                    offset: "0%",
                    "stop-color": color,
                    "stop-opacity": "0.22",
                  }),
                  h.el("stop").attrs({
                    offset: "100%",
                    "stop-color": color,
                    "stop-opacity": "0.01",
                  }),
                ),
            ),
            // Horizontal gridlines & Y-axis ticks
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
            // Area fill
            areaD !== "" &&
              h.el("path").attrs({
                d: areaD,
                fill: `url(#${gradId})`,
              }),
            // Smooth curve line
            coords.length > 1 &&
              h.el("path").attrs({
                d: lineD,
                fill: "none",
                stroke: color,
                "stroke-width": "2",
                "stroke-linecap": "round",
                "stroke-linejoin": "round",
              }),
            // Active vertical crosshair & highlighted data dot
            activeCoord !== null &&
              h.el("g").children(
                h.el("line").attrs({
                  x1: activeCoord.x.toFixed(1),
                  y1: String(padTop),
                  x2: activeCoord.x.toFixed(1),
                  y2: String(baselineY),
                  stroke: "var(--peal-border-subtle)",
                  "stroke-width": "1",
                  "stroke-dasharray": "3 3",
                }),
                h.el("circle").attrs({
                  cx: activeCoord.x.toFixed(1),
                  cy: activeCoord.y.toFixed(1),
                  r: "5",
                  fill: color,
                  stroke: "var(--peal-canvas)",
                  "stroke-width": "2",
                }),
              ),
            // Static point markers for small series (<= 14 points)
            ...(coords.length <= 14
              ? coords.map((c) =>
                  h.el("circle").attrs({
                    cx: c.x.toFixed(1),
                    cy: c.y.toFixed(1),
                    r: activeIdx === c.idx ? "4.5" : "2.75",
                    fill: color,
                    stroke: "var(--peal-canvas)",
                    "stroke-width": "1.5",
                  }),
                )
              : []),
            // X-axis date labels
            ...xLabelIndices.map((idx) => {
              const c = coords[idx]!;
              let anchor = "middle";
              if (idx === 0 && coords.length > 1) {
                anchor = "start";
              } else if (idx === coords.length - 1 && coords.length > 1) {
                anchor = "end";
              }
              return h
                .el("text")
                .attrs({
                  x: c.x.toFixed(1),
                  y: String(height - 6),
                  "text-anchor": anchor,
                  fill: "var(--peal-ink-tertiary)",
                  "font-size": "10",
                })
                .children(c.pt.label);
            }),
            // Interactive hover hit columns
            ...coords.map((c) =>
              h
                .el("rect")
                .attrs({
                  x: Math.max(padLeft, c.x - bandWidth / 2).toFixed(1),
                  y: String(padTop),
                  width: bandWidth.toFixed(1),
                  height: String(plotH),
                  fill: "transparent",
                })
                .on("pointerenter", ChartHoverMsg.Hovered({ index: c.idx })),
            ),
          ),
      );
  },
});

const BarChartProps = Schema.Struct({
  items: Schema.Array(ChartBarItemSchema),
  ariaLabel: Schema.String,
  valueLabel: Schema.String,
  emptyLabel: Schema.String,
  orientation: Schema.optionalKey(Schema.Literals(["vertical", "horizontal"])),
  color: Schema.optionalKey(Schema.String),
  height: Schema.optionalKey(Schema.Finite),
});

/**
 * Interactive token-styled BarChart supporting both vertical time-bucket columns
 * and horizontal ranked comparison bars (zero external dependencies).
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
    const orientation = h.props.orientation ?? "horizontal";
    const maxVal = Math.max(1, ...items.map((item) => item.value));

    if (orientation === "horizontal") {
      return h.div
        .attrs({ role: "img", "aria-label": ariaLabel })
        .class("flex flex-col gap-2.5")
        .on("pointerleave", ChartHoverMsg.Hovered({ index: null }))
        .children(
          ...items.map((item, idx) => {
            const pct = Math.max(2, Math.round((item.value / maxVal) * 100));
            const barColor = item.color ?? defaultColor;
            const active = model.activeIndex === idx;
            return h.div
              .key(`bar-h-${item.id}`)
              .class(
                cn(
                  "rounded-control flex flex-col gap-1 px-1.5 py-1 transition-colors duration-120",
                  active && "bg-surface-active/60",
                ),
              )
              .on("pointerenter", ChartHoverMsg.Hovered({ index: idx }))
              .children(
                h.div
                  .class("flex items-center justify-between gap-2 text-xs")
                  .children(
                    h.div
                      .class("flex min-w-0 items-center gap-1.5")
                      .children(
                        h.span
                          .attr("aria-hidden", "true")
                          .class("size-2 shrink-0 rounded-full")
                          .style({ backgroundColor: barColor }),
                        h.span
                          .class("min-w-0 truncate font-medium text-ink-primary")
                          .children(item.label),
                        item.detail !== undefined &&
                          h.span
                            .class("hidden shrink-0 text-[11px] text-ink-tertiary tablet:inline")
                            .children(item.detail),
                      ),
                    h.span
                      .class("shrink-0 font-medium text-ink-secondary tabular-nums")
                      .children(item.value.toLocaleString("en-US")),
                  ),
                h.div.class("h-1.5 w-full overflow-hidden rounded-full bg-surface-active").children(
                  h.div.class("h-full rounded-full transition-[width] duration-200").style({
                    width: `${pct}%`,
                    backgroundColor: barColor,
                  }),
                ),
              );
          }),
        );
    }

    // Vertical column chart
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
              const barH = Math.max(item.value > 0 ? 3 : 0, (item.value / max) * plotH);
              const cx = padLeft + idx * slotW + slotW / 2;
              const x = cx - barW / 2;
              const y = baselineY - barH;
              const fill = item.color ?? defaultColor;
              const dimmed = model.activeIndex !== null && model.activeIndex !== idx;
              const showLabel =
                items.length <= 10 ||
                idx === 0 ||
                idx === items.length - 1 ||
                idx === Math.floor(items.length / 2);
              return h.el("g").children(
                h.el("rect").attrs({
                  x: x.toFixed(1),
                  y: y.toFixed(1),
                  width: barW.toFixed(1),
                  height: barH.toFixed(1),
                  rx: "3",
                  fill,
                  "fill-opacity": dimmed ? "0.45" : "0.92",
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
