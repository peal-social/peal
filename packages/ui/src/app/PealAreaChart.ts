import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { formatCompactCount } from "../tokens/format.ts";
import { PealSegmented } from "./PealSegmented.ts";

export interface PealAreaChartPoint {
  readonly label: string;
  readonly primary: number;
  readonly secondary?: number;
}

export interface PealChartMetricTab<M> {
  readonly active?: boolean;
  readonly badge?: string;
  readonly color?: string;
  readonly detail?: string;
  readonly id: string;
  readonly label: string;
  readonly onSelect?: M;
  readonly value: string;
}

export interface PealAreaChartOptions<M> {
  readonly activeRange?: "7d" | "14d" | "30d";
  readonly className?: string;
  readonly formatValue?: (value: number) => string;
  readonly hidePlot?: boolean;
  readonly hoveredIndex?: number | null;
  readonly idPrefix: string;
  readonly onHoverPoint?: (index: number | null) => M;
  readonly onSelectRange?: (range: "7d" | "14d" | "30d") => M;
  readonly points: readonly PealAreaChartPoint[];
  readonly primaryColor?: string;
  readonly primaryLabel: string;
  readonly secondaryColor?: string;
  readonly secondaryLabel?: string;
  readonly tabs?: readonly PealChartMetricTab<M>[];
  readonly title: string;
}

interface Coord {
  readonly x: number;
  readonly y: number;
}

const buildSmoothLinePath = (coords: readonly Coord[]): string => {
  const [first] = coords;

  if (first === undefined) {
    return "";
  }

  if (coords.length === 1) {
    return `M${first.x.toFixed(1)},${first.y.toFixed(1)}`;
  }

  let path = `M${first.x.toFixed(1)},${first.y.toFixed(1)}`;

  for (let i = 0; i < coords.length - 1; i += 1) {
    const current = coords[i];
    const next = coords[i + 1];

    if (current !== undefined && next !== undefined) {
      const midX = ((current.x + next.x) / 2).toFixed(1);
      path += ` C${midX},${current.y.toFixed(1)} ${midX},${next.y.toFixed(1)} ${next.x.toFixed(1)},${next.y.toFixed(1)}`;
    }
  }

  return path;
};

const buildAreaPath = (coords: readonly Coord[], baselineY: number): string => {
  const [first] = coords;
  const last = coords.at(-1);

  if (first === undefined || last === undefined) {
    return "";
  }

  return `${buildSmoothLinePath(coords)} L${last.x.toFixed(1)},${baselineY.toFixed(1)} L${first.x.toFixed(1)},${baselineY.toFixed(1)} Z`;
};

const ranges: readonly ("7d" | "14d" | "30d")[] = ["7d", "14d", "30d"];

const GRID_STEPS = 4;
const PLOT_HEIGHT_PX = 210;

/** Smallest 1, 2, 2.5, or 5 × 10ⁿ step that keeps `maxValue` inside `GRID_STEPS` gridlines. */
const niceGridStep = (maxValue: number): number => {
  const rough = Math.max(1, maxValue) / GRID_STEPS;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const multiple = [1, 2, 2.5, 5, 10].find((candidate) => candidate * magnitude >= rough) ?? 10;

  return Math.max(1, multiple * magnitude);
};

const tabGridClass = (count: number): string => {
  if (count <= 2) {
    return "grid-cols-2";
  }

  if (count === 3) {
    return "grid-cols-3";
  }

  return "grid-cols-2 lg:grid-cols-4";
};

const renderMetricTabInner = <M>(h: Html.H<M>, tab: PealChartMetricTab<M>) => [
  h.div
    .class("flex min-h-5 items-center justify-between gap-2")
    .children(
      h.span
        .class("inline-flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground")
        .children(
          tab.color !== undefined &&
            tab.color !== "" &&
            tab.color !== "transparent" &&
            h.span
              .attr("aria-hidden", "true")
              .attr("style", `background-color:${tab.color}`)
              .class("h-2 w-2 shrink-0 rounded-[2px]"),
          tab.label,
        ),
      tab.badge !== undefined &&
        h.span
          .class("shrink-0 text-xs tabular-nums text-muted-foreground max-sm:hidden")
          .children(tab.badge),
    ),
  h.p
    .class("mt-2 text-[28px] leading-8 font-normal tracking-[-0.02em] tabular-nums text-foreground")
    .children(tab.value),
  tab.detail !== undefined && h.p.class("mt-1 text-xs text-muted-foreground").children(tab.detail),
];

const renderMetricTab = <M>(
  h: Html.H<M>,
  tab: PealChartMetricTab<M>,
  hidePlot: boolean,
  allTabsInteractive: boolean,
) => {
  const tabInner = renderMetricTabInner(h, tab);

  if (hidePlot || tab.onSelect === undefined) {
    return h.div
      .key(`metric-tab-${tab.id}`)
      .class("bg-card px-6 py-5")
      .children(...tabInner);
  }

  const isSelected = tab.active === true;
  const buttonAttrs = allTabsInteractive
    ? ({
        "aria-selected": isSelected ? "true" : "false",
        role: "tab",
        type: "button",
      } as const)
    : ({
        "aria-pressed": isSelected ? "true" : "false",
        type: "button",
      } as const);

  return h.button
    .key(`metric-tab-${tab.id}`)
    .attrs(buttonAttrs)
    .class(
      cx(
        "relative flex flex-col bg-card px-6 py-5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring cursor-pointer",
        isSelected
          ? "after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-foreground"
          : "hover:bg-gray-50 dark:hover:bg-obsidian-800/60",
      ),
    )
    .on("click", tab.onSelect)
    .children(...tabInner);
};

interface AxisLabelTick {
  readonly index: number;
  readonly label: string;
}

interface ChartPlotContext<M> {
  readonly activeIdx: number | null;
  readonly activePoint: PealAreaChartPoint | undefined;
  readonly activePrimaryCoord: Coord | undefined;
  readonly activeSecondaryCoord: Coord | undefined;
  readonly axisLabels: readonly AxisLabelTick[];
  readonly baselineY: number;
  readonly formatter: (value: number) => string;
  readonly gridValues: readonly number[];
  readonly hasSecondary: boolean;
  readonly hasTabs: boolean;
  readonly height: number;
  readonly hitBandWidth: number;
  readonly lastIndex: number;
  readonly options: PealAreaChartOptions<M>;
  readonly padTop: number;
  readonly padX: number;
  readonly primaryColor: string;
  readonly primaryCoords: readonly Coord[];
  readonly primaryReadout: string;
  readonly secondaryColor: string;
  readonly secondaryCoords: readonly Coord[];
  readonly secondaryReadout: string;
  readonly singlePrimaryCoord: Coord | undefined;
  readonly singleSecondaryCoord: Coord | undefined;
  readonly tooltipStyle: string;
  readonly width: number;
  readonly xOf: (index: number) => number;
  readonly yOf: (value: number) => number;
}

const CHART_WIDTH = 680;
const CHART_HEIGHT = 196;
const CHART_PAD_TOP = 14;
const CHART_PAD_BOTTOM = 6;
const CHART_PAD_X = 4;

const resolveActiveIndex = (
  hoveredIndex: number | null | undefined,
  length: number,
): number | null => {
  if (hoveredIndex === undefined || hoveredIndex === null) {
    return null;
  }

  return hoveredIndex >= 0 && hoveredIndex < length ? hoveredIndex : null;
};

const buildAxisLabels = (points: readonly PealAreaChartPoint[]): readonly AxisLabelTick[] => {
  const lastIndex = points.length - 1;
  const labelStride = Math.max(1, Math.ceil(lastIndex / 5));

  return points.flatMap((point, index) => {
    const leavesRoomForLast = lastIndex - index >= Math.min(2, labelStride);

    return index === lastIndex || (index % labelStride === 0 && leavesRoomForLast)
      ? [{ index, label: point.label }]
      : [];
  });
};

const computeHorizontalTooltipOffset = (activeLeftPct: number): string => {
  if (activeLeftPct < 20) {
    return "left:0;";
  }

  if (activeLeftPct > 80) {
    return "right:0;";
  }

  return `left:${activeLeftPct.toFixed(2)}%;transform:translateX(-50%);`;
};

const computeTooltipStyle = (coord: Coord | undefined, width: number, height: number): string => {
  if (coord === undefined) {
    return "";
  }

  const activeLeftPct = (coord.x / width) * 100;
  const activeTopPx = (coord.y / height) * PLOT_HEIGHT_PX;
  const vert =
    activeTopPx < 64
      ? `top:${(activeTopPx + 14).toFixed(1)}px;`
      : `top:${(activeTopPx - 58).toFixed(1)}px;`;

  return `${computeHorizontalTooltipOffset(activeLeftPct)}${vert}`;
};

const CHART_PLOT_HEIGHT = CHART_HEIGHT - CHART_PAD_TOP - CHART_PAD_BOTTOM;
const CHART_PLOT_WIDTH = CHART_WIDTH - CHART_PAD_X * 2;
const CHART_BASELINE_Y = CHART_PAD_TOP + CHART_PLOT_HEIGHT;

const buildChartScale = (points: readonly PealAreaChartPoint[]) => {
  const maxVal = Math.max(
    1,
    ...points.map((point) => Math.max(point.primary, point.secondary ?? 0)),
  );
  const gridStep = niceGridStep(maxVal);
  const niceMax = gridStep * GRID_STEPS;
  const count = Math.max(1, points.length);
  const xOf = (index: number): number =>
    count === 1
      ? CHART_PAD_X + CHART_PLOT_WIDTH / 2
      : CHART_PAD_X + (index / (count - 1)) * CHART_PLOT_WIDTH;
  const yOf = (value: number): number =>
    CHART_PAD_TOP + CHART_PLOT_HEIGHT - (value / niceMax) * CHART_PLOT_HEIGHT;
  const hitBandWidth = count === 1 ? CHART_PLOT_WIDTH : CHART_PLOT_WIDTH / Math.max(1, count - 1);

  return {
    gridValues: [0, 1, 2, 3, 4].map((step) => step * gridStep),
    hitBandWidth,
    xOf,
    yOf,
  };
};

const resolveChartReadouts = (
  points: readonly PealAreaChartPoint[],
  activePoint: PealAreaChartPoint | undefined,
  formatter: (value: number) => string,
) => {
  const primaryTotal = points.reduce((sum, point) => sum + point.primary, 0);
  const secondaryTotal = points.reduce((sum, point) => sum + (point.secondary ?? 0), 0);

  return {
    primaryReadout: formatter(activePoint === undefined ? primaryTotal : activePoint.primary),
    secondaryReadout: formatter(
      activePoint === undefined ? secondaryTotal : (activePoint.secondary ?? 0),
    ),
  };
};

const resolveSinglePointDots = (
  pointCount: number,
  hasSecondary: boolean,
  primaryCoords: readonly Coord[],
  secondaryCoords: readonly Coord[],
) => ({
  singlePrimaryCoord: pointCount === 1 ? primaryCoords[0] : undefined,
  singleSecondaryCoord: pointCount === 1 && hasSecondary ? secondaryCoords[0] : undefined,
});

const buildChartPlotContext = <M>(
  options: PealAreaChartOptions<M>,
  hasTabs: boolean,
): ChartPlotContext<M> => {
  const primaryColor = options.primaryColor ?? "#415eee";
  const secondaryColor = options.secondaryColor ?? "#9278f5";
  const formatter = options.formatValue ?? formatCompactCount;
  const hasSecondary =
    options.secondaryLabel !== undefined &&
    options.points.some((point) => point.secondary !== undefined);
  const { gridValues, hitBandWidth, xOf, yOf } = buildChartScale(options.points);
  const primaryCoords: readonly Coord[] = options.points.map((point, index) => ({
    x: xOf(index),
    y: yOf(point.primary),
  }));
  const secondaryCoords: readonly Coord[] = hasSecondary
    ? options.points.map((point, index) => ({ x: xOf(index), y: yOf(point.secondary ?? 0) }))
    : [];
  const activeIdx = resolveActiveIndex(options.hoveredIndex, options.points.length);
  const activePoint = activeIdx === null ? undefined : options.points[activeIdx];
  const activePrimaryCoord = activeIdx === null ? undefined : primaryCoords[activeIdx];
  const activeSecondaryCoord = activeIdx === null ? undefined : secondaryCoords[activeIdx];
  const { primaryReadout, secondaryReadout } = resolveChartReadouts(
    options.points,
    activePoint,
    formatter,
  );
  const { singlePrimaryCoord, singleSecondaryCoord } = resolveSinglePointDots(
    options.points.length,
    hasSecondary,
    primaryCoords,
    secondaryCoords,
  );

  return {
    activeIdx,
    activePoint,
    activePrimaryCoord,
    activeSecondaryCoord,
    axisLabels: buildAxisLabels(options.points),
    baselineY: CHART_BASELINE_Y,
    formatter,
    gridValues,
    hasSecondary,
    hasTabs,
    height: CHART_HEIGHT,
    hitBandWidth,
    lastIndex: options.points.length - 1,
    options,
    padTop: CHART_PAD_TOP,
    padX: CHART_PAD_X,
    primaryColor,
    primaryCoords,
    primaryReadout,
    secondaryColor,
    secondaryCoords,
    secondaryReadout,
    singlePrimaryCoord,
    singleSecondaryCoord,
    tooltipStyle: computeTooltipStyle(activePrimaryCoord, CHART_WIDTH, CHART_HEIGHT),
    width: CHART_WIDTH,
    xOf,
    yOf,
  };
};

const renderSeriesLegendSwatch = <M>(h: Html.H<M>, color: string, sizeClass: string) =>
  h.span.attr("aria-hidden", "true").attr("style", `background-color:${color}`).class(sizeClass);

const renderChartTabStrip = <M>(
  h: Html.H<M>,
  options: PealAreaChartOptions<M>,
  hidePlot: boolean,
  allTabsInteractive: boolean,
) => {
  if (options.tabs === undefined || options.tabs.length === 0) {
    return false;
  }

  return h.div
    .attrs({
      "aria-label": options.title,
      role: allTabsInteractive ? "tablist" : "group",
    })
    .class(
      cx(
        "grid gap-px bg-border",
        !hidePlot && "border-b border-gray-200 dark:border-obsidian-700",
        tabGridClass(options.tabs.length),
      ),
    )
    .children(options.tabs.map((tab) => renderMetricTab(h, tab, hidePlot, allTabsInteractive)));
};

const renderChartHeader = <M>(h: Html.H<M>, ctx: ChartPlotContext<M>) => {
  const { options } = ctx;
  const onSelectRange = options.onSelectRange;

  return h.div.class("flex flex-wrap items-center justify-between gap-3").children(
    h.div
      .class("flex flex-wrap items-center gap-3 text-xs text-muted-foreground")
      .children(
        !ctx.hasTabs &&
          h.h2
            .class("text-[14px] font-medium tracking-[-0.01em] text-foreground")
            .children(options.title),
        h.span
          .class("inline-flex items-center gap-1.5 tabular-nums text-foreground")
          .children(
            renderSeriesLegendSwatch(h, ctx.primaryColor, "h-2 w-2 rounded-[2px]"),
            `${options.primaryLabel}: ${ctx.primaryReadout}`,
          ),
        ctx.hasSecondary &&
          options.secondaryLabel !== undefined &&
          h.span
            .class("inline-flex items-center gap-1.5 tabular-nums")
            .children(
              renderSeriesLegendSwatch(h, ctx.secondaryColor, "h-2 w-2 rounded-[2px]"),
              `${options.secondaryLabel}: ${ctx.secondaryReadout}`,
            ),
        ctx.activePoint !== undefined &&
          h.span.class("tabular-nums text-muted-foreground").children(ctx.activePoint.label),
      ),
    onSelectRange !== undefined &&
      PealSegmented(h, {
        ariaLabel: "Chart time range",
        items: ranges.map((range) => ({ children: [range], id: range })),
        key: `${options.idPrefix}-range`,
        onSelect: onSelectRange,
        value: options.activeRange ?? "14d",
      }),
  );
};

const renderGradientStops = <M>(h: Html.H<M>, color: string, topOpacity: string) => [
  h.stop.attrs({ offset: "5%", "stop-color": color, "stop-opacity": topOpacity }),
  h.stop.attrs({ offset: "95%", "stop-color": color, "stop-opacity": "0.01" }),
];

const renderChartGradientDefs = <M>(h: Html.H<M>, ctx: ChartPlotContext<M>) =>
  h.defs(
    h.linearGradient
      .attrs({
        id: `${ctx.options.idPrefix}-grad-primary`,
        x1: "0",
        x2: "0",
        y1: "0",
        y2: "1",
      })
      .children(...renderGradientStops(h, ctx.primaryColor, "0.20")),
    ctx.hasSecondary &&
      h.linearGradient
        .attrs({
          id: `${ctx.options.idPrefix}-grad-secondary`,
          x1: "0",
          x2: "0",
          y1: "0",
          y2: "1",
        })
        .children(...renderGradientStops(h, ctx.secondaryColor, "0.16")),
  );

const renderChartSvg = <M>(h: Html.H<M>, ctx: ChartPlotContext<M>) =>
  h.svg
    .attrs({
      "aria-label": ctx.options.title,
      preserveAspectRatio: "none",
      role: "img",
      viewBox: `0 0 ${String(ctx.width)} ${String(ctx.height)}`,
    })
    .class("block h-[210px] w-full overflow-visible")
    .children(
      renderChartGradientDefs(h, ctx),
      ...ctx.gridValues.map((value) => {
        const y = ctx.yOf(value).toFixed(1);

        return h.line
          .key(`grid-${String(value)}`)
          .class("text-gray-200 dark:text-obsidian-700")
          .attrs({
            stroke: "currentColor",
            "stroke-width": "1",
            "vector-effect": "non-scaling-stroke",
            x1: String(ctx.padX),
            x2: String(ctx.width - ctx.padX),
            y1: y,
            y2: y,
          });
      }),
      ctx.hasSecondary &&
        h.path.attrs({
          d: buildAreaPath(ctx.secondaryCoords, ctx.baselineY),
          fill: `url(#${ctx.options.idPrefix}-grad-secondary)`,
        }),
      h.path.attrs({
        d: buildAreaPath(ctx.primaryCoords, ctx.baselineY),
        fill: `url(#${ctx.options.idPrefix}-grad-primary)`,
      }),
      ctx.hasSecondary &&
        h.path.attrs({
          d: buildSmoothLinePath(ctx.secondaryCoords),
          fill: "none",
          stroke: ctx.secondaryColor,
          "stroke-linecap": "round",
          "stroke-width": "1.75",
          "vector-effect": "non-scaling-stroke",
        }),
      h.path.attrs({
        d: buildSmoothLinePath(ctx.primaryCoords),
        fill: "none",
        stroke: ctx.primaryColor,
        "stroke-linecap": "round",
        "stroke-width": "2",
        "vector-effect": "non-scaling-stroke",
      }),
      ctx.activePrimaryCoord !== undefined &&
        h.line.class("text-gray-400 dark:text-obsidian-500").attrs({
          stroke: "currentColor",
          "stroke-dasharray": "2 2",
          "stroke-width": "1",
          "vector-effect": "non-scaling-stroke",
          x1: ctx.activePrimaryCoord.x.toFixed(1),
          x2: ctx.activePrimaryCoord.x.toFixed(1),
          y1: String(ctx.padTop),
          y2: String(ctx.baselineY),
        }),
    );

const formatHitBandAriaLabel = <M>(ctx: ChartPlotContext<M>, point: PealAreaChartPoint): string => {
  const base = `${point.label}: ${ctx.options.primaryLabel} ${ctx.formatter(point.primary)}`;
  if (
    !ctx.hasSecondary ||
    ctx.options.secondaryLabel === undefined ||
    point.secondary === undefined
  ) {
    return base;
  }

  return `${base}, ${ctx.options.secondaryLabel} ${ctx.formatter(point.secondary)}`;
};

const renderChartHitBand = <M>(
  h: Html.H<M>,
  ctx: ChartPlotContext<M>,
  onHoverPoint: (index: number | null) => M,
  point: PealAreaChartPoint,
  index: number,
) => {
  const isActive = ctx.activeIdx === index;
  const bandFraction = `${String((ctx.hitBandWidth / ctx.width) * 100)}%`;

  return h.button
    .key(`${ctx.options.idPrefix}-hit-${String(index)}-${point.label}`)
    .attrs({
      "aria-label": formatHitBandAriaLabel(ctx, point),
      style: `flex:1 1 ${bandFraction};`,
      type: "button",
    })
    .class(
      cx(
        "relative h-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring cursor-crosshair",
        isActive ? "bg-gray-950/[0.015] dark:bg-white/[0.025]" : "bg-transparent",
      ),
    )
    .on("pointerenter", ({ pointerType }) =>
      pointerType === "touch" ? undefined : onHoverPoint(index),
    )
    .on("focus", onHoverPoint(index))
    .on("blur", onHoverPoint(null))
    .on("click", onHoverPoint(isActive ? null : index));
};

const renderChartHitBands = <M>(h: Html.H<M>, ctx: ChartPlotContext<M>) => {
  const onHoverPoint = ctx.options.onHoverPoint;
  if (onHoverPoint === undefined) {
    return false;
  }

  return h.div
    .class("absolute inset-x-0 top-0 flex h-[210px] items-stretch")
    .on("pointerleave", onHoverPoint(null))
    .children(
      ctx.options.points.map((point, index) =>
        renderChartHitBand(h, ctx, onHoverPoint, point, index),
      ),
    );
};

const renderSeriesPointDot = <M>(
  h: Html.H<M>,
  dotCoord: Coord | undefined,
  color: string,
  width: number,
  height: number,
) => {
  if (dotCoord === undefined) {
    return false;
  }

  return h.span
    .attr("aria-hidden", "true")
    .attr(
      "style",
      `left:${((dotCoord.x / width) * 100).toFixed(2)}%;top:${((dotCoord.y / height) * PLOT_HEIGHT_PX).toFixed(1)}px;background-color:${color};`,
    )
    .class(
      "pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white shadow-xs dark:ring-obsidian-950",
    );
};

const renderActiveTooltip = <M>(h: Html.H<M>, ctx: ChartPlotContext<M>) => {
  if (ctx.activePoint === undefined || ctx.activePrimaryCoord === undefined) {
    return false;
  }

  return h.div
    .attrs({ "aria-hidden": "true", style: ctx.tooltipStyle })
    .class(
      "pointer-events-none absolute z-10 min-w-28 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] leading-snug shadow-md dark:border-obsidian-700 dark:bg-obsidian-900 dark:shadow-black/50",
    )
    .children(
      h.p.class("font-medium text-gray-900 dark:text-white").children(ctx.activePoint.label),
      h.p
        .class("inline-flex items-center gap-1.5 tabular-nums text-muted-foreground")
        .children(
          h.span
            .attr("style", `background-color:${ctx.primaryColor}`)
            .class("h-1.5 w-1.5 shrink-0 rounded-[1px]"),
          `${ctx.options.primaryLabel}: ${ctx.primaryReadout}`,
        ),
      ctx.hasSecondary &&
        ctx.options.secondaryLabel !== undefined &&
        h.p
          .class("flex items-center gap-1.5 tabular-nums text-muted-foreground")
          .children(
            h.span
              .attr("style", `background-color:${ctx.secondaryColor}`)
              .class("h-1.5 w-1.5 shrink-0 rounded-[1px]"),
            `${ctx.options.secondaryLabel}: ${ctx.secondaryReadout}`,
          ),
    );
};

const isAxisTickHiddenOnMobile = (
  pointCount: number,
  index: number,
  lastIndex: number,
  position: number,
  labelCount: number,
): boolean => {
  if (pointCount > 14) {
    return index !== 0 && index !== lastIndex && position !== Math.floor((labelCount - 1) / 2);
  }

  return position % 2 === 1 && index !== lastIndex;
};

const renderXAxisTick = <M>(
  h: Html.H<M>,
  ctx: ChartPlotContext<M>,
  tick: AxisLabelTick,
  position: number,
) => {
  const { index, label } = tick;
  const hideOnMobile = isAxisTickHiddenOnMobile(
    ctx.options.points.length,
    index,
    ctx.lastIndex,
    position,
    ctx.axisLabels.length,
  );
  let alignClass = "-translate-x-1/2";
  if (index === 0) {
    alignClass = "";
  } else if (index === ctx.lastIndex) {
    alignClass = "-translate-x-full";
  }

  return h.span
    .key(`axis-${String(index)}-${label}`)
    .attr("style", `left:${((ctx.xOf(index) / ctx.width) * 100).toFixed(2)}%`)
    .class(cx("absolute top-0 whitespace-nowrap", alignClass, hideOnMobile && "max-sm:hidden"))
    .children(label);
};

const renderChartPlot = <M>(h: Html.H<M>, options: PealAreaChartOptions<M>, hasTabs: boolean) => {
  const ctx = buildChartPlotContext(options, hasTabs);
  const primaryDot = ctx.activePrimaryCoord ?? ctx.singlePrimaryCoord;
  const secondaryDot = ctx.hasSecondary
    ? (ctx.activeSecondaryCoord ?? ctx.singleSecondaryCoord)
    : undefined;

  return h.div.class("p-6").children(
    renderChartHeader(h, ctx),
    h.div.class("relative mt-6 w-full pl-14").children(
      h.div.class("relative w-full").children(
        renderChartSvg(h, ctx),
        ctx.gridValues.map((value) =>
          h.span
            .key(`grid-label-${String(value)}`)
            .attrs({
              "aria-hidden": "true",
              style: `top:${((ctx.yOf(value) / ctx.height) * PLOT_HEIGHT_PX).toFixed(1)}px`,
            })
            .class(
              "pointer-events-none absolute -left-14 w-12 -translate-y-1/2 text-right text-[11px] leading-none tabular-nums text-muted-foreground",
            )
            .children(ctx.formatter(value)),
        ),
        renderChartHitBands(h, ctx),
        renderSeriesPointDot(h, primaryDot, ctx.primaryColor, ctx.width, ctx.height),
        renderSeriesPointDot(h, secondaryDot, ctx.secondaryColor, ctx.width, ctx.height),
        renderActiveTooltip(h, ctx),
        h.div
          .class("relative mt-3 h-4 text-[11px] tabular-nums text-muted-foreground")
          .children(
            ctx.axisLabels.map((tick, position) => renderXAxisTick(h, ctx, tick, position)),
          ),
      ),
    ),
  );
};

/**
 * Pure Effect UI interactive SVG area chart:
 * supports integrated metric-tab headers directly atop the plot (zero detached KPI clutter),
 * smooth cubic gradients, labelled hairline gridlines, hover scrubbing cursor, and `7d`/`14d`/`30d` toggle.
 */
export const PealAreaChart = <M>(h: Html.H<M>, options: PealAreaChartOptions<M>) => {
  const hidePlot = options.hidePlot === true;
  const hasTabs = options.tabs !== undefined && options.tabs.length > 0;
  const allTabsInteractive =
    !hidePlot &&
    options.tabs !== undefined &&
    options.tabs.every((tab) => tab.onSelect !== undefined);

  return h.section
    .class(
      cx(
        "overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-obsidian-700 dark:bg-obsidian-900",
        options.className,
      ),
    )
    .children(
      renderChartTabStrip(h, options, hidePlot, allTabsInteractive),
      !hidePlot && renderChartPlot(h, options, hasTabs),
    );
};
