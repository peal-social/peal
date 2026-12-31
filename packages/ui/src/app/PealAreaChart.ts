import * as Array from "effect/Array";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { formatCompactCount } from "../tokens/format.ts";
import { pealSegmented } from "./PealSegmented.ts";

export interface PealAreaChartPoint {
  readonly label: string;
  /** `null` leaves a gap: the value isn't known, which is not the same as `0`. */
  readonly primary: number | null;
  readonly secondary?: number | null;
}

export interface PealChartMetricTab<M> {
  readonly active?: boolean;
  readonly id: string;
  readonly label: string;
  readonly onSelect?: M;
  readonly value: string;
}

export interface PealAreaChartOptions<M, R = never> {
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
  /** Says why there is no line to draw. The metric and range can still be changed. */
  readonly placeholder?: View.Content<M, R>;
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

  for (let index = 0; index < coords.length - 1; index += 1) {
    const current = coords[index];
    const next = coords[index + 1];

    if (current !== undefined && next !== undefined) {
      const midX = ((current.x + next.x) / 2).toFixed(1);
      path += ` C${midX},${current.y.toFixed(1)} ${midX},${next.y.toFixed(1)} ${next.x.toFixed(1)},${next.y.toFixed(1)}`;
    }
  }

  return path;
};

/** The stretches of the line between its gaps. */
const splitAtGaps = (coords: readonly (Coord | undefined)[]): readonly (readonly Coord[])[] => {
  const stretches: Coord[][] = [];
  let stretch: Coord[] | undefined;
  for (const coord of coords) {
    if (coord === undefined) {
      stretch = undefined;
    } else if (stretch === undefined) {
      stretch = [coord];
      stretches.push(stretch);
    } else {
      stretch.push(coord);
    }
  }

  return stretches;
};

/** A value with a gap on both sides has no line to belong to, so it is drawn as a dot. */
const buildLineWithGaps = (coords: readonly (Coord | undefined)[]): string =>
  splitAtGaps(coords)
    .map((stretch) => `${buildSmoothLinePath(stretch)}${stretch.length === 1 ? " h0.01" : ""}`)
    .join(" ");

const buildAreaWithGaps = (coords: readonly (Coord | undefined)[], baselineY: number): string =>
  splitAtGaps(coords)
    .filter((stretch) => stretch.length > 1)
    .map((stretch) => buildAreaPath(stretch, baselineY))
    .join(" ");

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
  h.span
    .class("block truncate text-xs text-gray-500 sm:text-sm dark:text-obsidian-400")
    .children(tab.label),
  h.span
    .class(
      "mt-1 block truncate text-xl leading-tight font-figure tabular-nums text-gray-950 sm:text-3xl dark:text-white",
    )
    .children(tab.value),
];

const renderMetricTab = <M>(
  h: Html.H<M>,
  tab: PealChartMetricTab<M>,
  {
    allTabsInteractive,
    hidePlot,
  }: { readonly allTabsInteractive: boolean; readonly hidePlot: boolean },
) => {
  const tabInner = renderMetricTabInner(h, tab);

  if (hidePlot || tab.onSelect === undefined) {
    return h.div
      .key(`metric-tab-${tab.id}`)
      .class("bg-card px-3 py-4 sm:p-6")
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
        "relative flex flex-col bg-card px-3 py-4 sm:p-6 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring cursor-pointer",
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
  readonly lastIndex: number;
  readonly options: PealAreaChartOptions<M>;
  readonly padTop: number;
  readonly padX: number;
  readonly primaryColor: string;
  readonly primaryCoords: readonly (Coord | undefined)[];
  readonly primaryReadout: string;
  readonly secondaryColor: string;
  readonly secondaryCoords: readonly (Coord | undefined)[];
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

/** Shifts the tooltip by the same share of its own width, so it never leaves the plot. */
const computeHorizontalTooltipOffset = (activeLeftPct: number): string => {
  const pct = activeLeftPct.toFixed(2);

  return `left:${pct}%;transform:translateX(-${pct}%);`;
};

/** Puts the tooltip above both points, or where it covers neither when there is no room above. */
const computeTooltipTopPx = (highestPx: number, lowestPx: number): number => {
  if (highestPx >= 64) {
    return highestPx - 72;
  }

  const fitsBetween = lowestPx - highestPx >= 82;

  return (fitsBetween ? highestPx : lowestPx) + 14;
};

const computeTooltipStyle = (
  coord: Coord | undefined,
  secondaryCoord: Coord | undefined,
  width: number,
  height: number,
): string => {
  if (coord === undefined) {
    return "";
  }

  const activeLeftPct = (coord.x / width) * 100;
  const primaryPx = (coord.y / height) * PLOT_HEIGHT_PX;
  const secondaryPx = ((secondaryCoord ?? coord).y / height) * PLOT_HEIGHT_PX;
  const topPx = computeTooltipTopPx(
    Math.min(primaryPx, secondaryPx),
    Math.max(primaryPx, secondaryPx),
  );

  return `${computeHorizontalTooltipOffset(activeLeftPct)}top:${topPx.toFixed(1)}px;`;
};

const CHART_PLOT_HEIGHT = CHART_HEIGHT - CHART_PAD_TOP - CHART_PAD_BOTTOM;
const CHART_PLOT_WIDTH = CHART_WIDTH - CHART_PAD_X * 2;
const CHART_BASELINE_Y = CHART_PAD_TOP + CHART_PLOT_HEIGHT;

const buildChartScale = (points: readonly PealAreaChartPoint[]) => {
  const maxVal = Math.max(
    1,
    ...points.map((point) => Math.max(point.primary ?? 0, point.secondary ?? 0)),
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

  return {
    gridValues: [0, 1, 2, 3, 4].map((step) => step * gridStep),
    xOf,
    yOf,
  };
};

const readoutOf = (
  value: number | null | undefined,
  formatter: (value: number) => string,
): string => (value === null || value === undefined ? "—" : formatter(value));

const coordOf = (
  value: number | null | undefined,
  { left, yOf }: { readonly left: number; readonly yOf: (value: number) => number },
): Coord | undefined =>
  value === null || value === undefined ? undefined : { x: left, y: yOf(value) };

const resolveChartReadouts = (
  points: readonly PealAreaChartPoint[],
  activePoint: PealAreaChartPoint | undefined,
  formatter: (value: number) => string,
) => {
  const primaryTotal = points.reduce((sum, point) => sum + (point.primary ?? 0), 0);
  const secondaryTotal = points.reduce((sum, point) => sum + (point.secondary ?? 0), 0);

  return {
    primaryReadout: readoutOf(
      activePoint === undefined ? primaryTotal : activePoint.primary,
      formatter,
    ),
    secondaryReadout: readoutOf(
      activePoint === undefined ? secondaryTotal : activePoint.secondary,
      formatter,
    ),
  };
};

const resolveSinglePointDots = (
  pointCount: number,
  hasSecondary: boolean,
  primaryCoords: readonly (Coord | undefined)[],
  secondaryCoords: readonly (Coord | undefined)[],
) => ({
  singlePrimaryCoord: pointCount === 1 ? primaryCoords[0] : undefined,
  singleSecondaryCoord: pointCount === 1 && hasSecondary ? secondaryCoords[0] : undefined,
});

const itemAt = <Item>(items: readonly Item[], index: number | null): Item | undefined =>
  index === null ? undefined : items[index];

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
  const { gridValues, xOf, yOf } = buildChartScale(options.points);
  const primaryCoords = options.points.map((point, index) =>
    coordOf(point.primary, { left: xOf(index), yOf }),
  );
  const secondaryCoords = hasSecondary
    ? options.points.map((point, index) => coordOf(point.secondary, { left: xOf(index), yOf }))
    : [];
  const activeIdx = resolveActiveIndex(options.hoveredIndex, options.points.length);
  const activePoint = itemAt(options.points, activeIdx);
  const activePrimaryCoord = itemAt(primaryCoords, activeIdx);
  const activeSecondaryCoord = itemAt(secondaryCoords, activeIdx);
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
    tooltipStyle: computeTooltipStyle(
      activePrimaryCoord ?? activeSecondaryCoord,
      activeSecondaryCoord,
      CHART_WIDTH,
      CHART_HEIGHT,
    ),
    width: CHART_WIDTH,
    xOf,
    yOf,
  };
};

const renderSeriesLegendSwatch = <M>(h: Html.H<M>, color: string) =>
  h.span.attr("aria-hidden", "true").attr("style", `background-color:${color}`).class("h-0.5 w-3");

const renderChartTabStrip = <M>(
  h: Html.H<M>,
  options: PealAreaChartOptions<M>,
  {
    allTabsInteractive,
    hidePlot,
  }: { readonly allTabsInteractive: boolean; readonly hidePlot: boolean },
) => {
  if (options.tabs === undefined || Array.isReadonlyArrayEmpty(options.tabs)) {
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
    .children(options.tabs.map((tab) => renderMetricTab(h, tab, { allTabsInteractive, hidePlot })));
};

const renderRangeSwitch = <M>(
  h: Html.H<M>,
  {
    activeRange,
    idPrefix,
  }: { readonly activeRange?: "7d" | "14d" | "30d"; readonly idPrefix: string },
  onSelectRange: (range: "7d" | "14d" | "30d") => M,
) =>
  pealSegmented(h, {
    ariaLabel: "Chart time range",
    items: ranges.map((range) => ({ children: [range], id: range })),
    key: `${idPrefix}-range`,
    onSelect: onSelectRange,
    value: activeRange ?? "14d",
  });

const renderChartHeader = <M>(h: Html.H<M>, context: ChartPlotContext<M>) => {
  const { options } = context;
  const onSelectRange = options.onSelectRange;

  return h.div
    .class("flex flex-wrap items-center justify-between gap-3")
    .children(
      h.div
        .class(
          "flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-gray-500 dark:text-obsidian-400",
        )
        .children(
          !context.hasTabs &&
            h.h2.class("text-base text-gray-950 dark:text-white").children(options.title),
          h.span
            .class("inline-flex items-center gap-2")
            .children(renderSeriesLegendSwatch(h, context.primaryColor), options.primaryLabel),
          context.hasSecondary &&
            options.secondaryLabel !== undefined &&
            h.span
              .class("inline-flex items-center gap-2")
              .children(
                renderSeriesLegendSwatch(h, context.secondaryColor),
                options.secondaryLabel,
              ),
        ),
      onSelectRange !== undefined && renderRangeSwitch(h, options, onSelectRange),
    );
};

const renderGradientStops = <M>(
  h: Html.H<M>,
  { color, topOpacity }: { readonly color: string; readonly topOpacity: string },
) => [
  h.stop.attrs({ offset: "5%", "stop-color": color, "stop-opacity": topOpacity }),
  h.stop.attrs({ offset: "95%", "stop-color": color, "stop-opacity": "0.01" }),
];

const renderChartGradientDefs = <M>(h: Html.H<M>, context: ChartPlotContext<M>) =>
  h.defs(
    h.linearGradient
      .attrs({
        id: `${context.options.idPrefix}-grad-primary`,
        x1: "0",
        x2: "0",
        y1: "0",
        y2: "1",
      })
      .children(...renderGradientStops(h, { color: context.primaryColor, topOpacity: "0.20" })),
    context.hasSecondary &&
      h.linearGradient
        .attrs({
          id: `${context.options.idPrefix}-grad-secondary`,
          x1: "0",
          x2: "0",
          y1: "0",
          y2: "1",
        })
        .children(...renderGradientStops(h, { color: context.secondaryColor, topOpacity: "0.16" })),
  );

const renderChartSvg = <M>(h: Html.H<M>, context: ChartPlotContext<M>) => {
  const activeCoord = context.activePrimaryCoord ?? context.activeSecondaryCoord;

  return h.svg
    .attrs({
      "aria-label": context.options.title,
      preserveAspectRatio: "none",
      role: "img",
      viewBox: `0 0 ${String(context.width)} ${String(context.height)}`,
    })
    .class("block h-[210px] w-full overflow-visible")
    .children(
      renderChartGradientDefs(h, context),
      ...context.gridValues.map((value) => {
        const lineY = context.yOf(value).toFixed(1);

        return h.line
          .key(`grid-${String(value)}`)
          .class("text-gray-200 dark:text-obsidian-700")
          .attrs({
            stroke: "currentColor",
            "stroke-width": "1",
            "vector-effect": "non-scaling-stroke",
            x1: String(context.padX),
            x2: String(context.width - context.padX),
            y1: lineY,
            y2: lineY,
          });
      }),
      context.hasSecondary &&
        h.path.attrs({
          d: buildAreaWithGaps(context.secondaryCoords, context.baselineY),
          fill: `url(#${context.options.idPrefix}-grad-secondary)`,
        }),
      h.path.attrs({
        d: buildAreaWithGaps(context.primaryCoords, context.baselineY),
        fill: `url(#${context.options.idPrefix}-grad-primary)`,
      }),
      context.hasSecondary &&
        h.path.attrs({
          d: buildLineWithGaps(context.secondaryCoords),
          fill: "none",
          stroke: context.secondaryColor,
          "stroke-linecap": "round",
          "stroke-width": "1.75",
          "vector-effect": "non-scaling-stroke",
        }),
      h.path.attrs({
        d: buildLineWithGaps(context.primaryCoords),
        fill: "none",
        stroke: context.primaryColor,
        "stroke-linecap": "round",
        "stroke-width": "2",
        "vector-effect": "non-scaling-stroke",
      }),
      activeCoord !== undefined &&
        h.line.class("text-gray-400 dark:text-obsidian-500").attrs({
          stroke: "currentColor",
          "stroke-dasharray": "2 2",
          "stroke-width": "1",
          "vector-effect": "non-scaling-stroke",
          x1: activeCoord.x.toFixed(1),
          x2: activeCoord.x.toFixed(1),
          y1: String(context.padTop),
          y2: String(context.baselineY),
        }),
    );
};

const formatHitBandAriaLabel = <M>(
  context: ChartPlotContext<M>,
  point: PealAreaChartPoint,
): string => {
  const base = `${point.label}: ${context.options.primaryLabel} ${readoutOf(point.primary, context.formatter)}`;
  if (
    !context.hasSecondary ||
    context.options.secondaryLabel === undefined ||
    point.secondary === undefined
  ) {
    return base;
  }

  return `${base}, ${context.options.secondaryLabel} ${readoutOf(point.secondary, context.formatter)}`;
};

const renderChartHitBand = <M>(
  h: Html.H<M>,
  context: ChartPlotContext<M>,
  onHoverPoint: (index: number | null) => M,
  point: PealAreaChartPoint,
  index: number,
) => {
  const isActive = context.activeIdx === index;
  // Points sit on the plot's edges, so the outer bands are half as wide to stay centred on theirs.
  const isOuterBand = context.lastIndex > 0 && (index === 0 || index === context.lastIndex);
  const bandGrow = isOuterBand ? "0.5" : "1";

  return h.button
    .key(`${context.options.idPrefix}-hit-${String(index)}-${point.label}`)
    .attrs({
      "aria-label": formatHitBandAriaLabel(context, point),
      style: `flex:${bandGrow} 1 0%;`,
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
    .on("click", onHoverPoint(index));
};

const renderChartHitBands = <M>(h: Html.H<M>, context: ChartPlotContext<M>) => {
  const onHoverPoint = context.options.onHoverPoint;
  if (onHoverPoint === undefined) {
    return false;
  }

  return h.div
    .class("absolute inset-x-0 top-0 flex h-[210px] items-stretch")
    .on("pointerleave", onHoverPoint(null))
    .children(
      context.options.points.map((point, index) =>
        renderChartHitBand(h, context, onHoverPoint, point, index),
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

const renderActiveTooltip = <M>(h: Html.H<M>, context: ChartPlotContext<M>) => {
  if (context.activePoint === undefined || context.tooltipStyle === "") {
    return false;
  }

  return h.div
    .attrs({ "aria-hidden": "true", style: context.tooltipStyle })
    .class(
      "pointer-events-none absolute z-10 min-w-28 whitespace-nowrap rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] leading-snug shadow-md dark:border-obsidian-700 dark:bg-obsidian-900 dark:shadow-black/50",
    )
    .children(
      h.p.class("font-medium text-gray-900 dark:text-white").children(context.activePoint.label),
      h.p
        .class("inline-flex items-center gap-1.5 tabular-nums text-muted-foreground")
        .children(
          h.span
            .attr("style", `background-color:${context.primaryColor}`)
            .class("h-1.5 w-1.5 shrink-0 rounded-[1px]"),
          `${context.options.primaryLabel}: ${context.primaryReadout}`,
        ),
      context.hasSecondary &&
        context.options.secondaryLabel !== undefined &&
        h.p
          .class("flex items-center gap-1.5 tabular-nums text-muted-foreground")
          .children(
            h.span
              .attr("style", `background-color:${context.secondaryColor}`)
              .class("h-1.5 w-1.5 shrink-0 rounded-[1px]"),
            `${context.options.secondaryLabel}: ${context.secondaryReadout}`,
          ),
    );
};

const isAxisTickHiddenOnMobile = ({
  index,
  labelCount,
  lastIndex,
  pointCount,
  position,
}: {
  readonly index: number;
  readonly labelCount: number;
  readonly lastIndex: number;
  readonly pointCount: number;
  readonly position: number;
}): boolean => {
  if (pointCount > 14) {
    return index !== 0 && index !== lastIndex && position !== Math.floor((labelCount - 1) / 2);
  }

  if (index === 0 || index === lastIndex) {
    return false;
  }

  // The label right before the last one would run into it on a phone.
  return position % 2 === 1 || position === labelCount - 2;
};

const renderXAxisTick = <M>(
  h: Html.H<M>,
  context: ChartPlotContext<M>,
  tick: AxisLabelTick,
  position: number,
) => {
  const { index, label } = tick;
  const hideOnMobile = isAxisTickHiddenOnMobile({
    index,
    labelCount: context.axisLabels.length,
    lastIndex: context.lastIndex,
    pointCount: context.options.points.length,
    position,
  });
  let alignClass = "-translate-x-1/2";
  if (index === 0) {
    alignClass = "";
  } else if (index === context.lastIndex) {
    alignClass = "-translate-x-full";
  }

  return h.span
    .key(`axis-${String(index)}-${label}`)
    .attr("style", `left:${((context.xOf(index) / context.width) * 100).toFixed(2)}%`)
    .class(cx("absolute top-0 whitespace-nowrap", alignClass, hideOnMobile && "max-sm:hidden"))
    .children(label);
};

const renderChartPlot = <M>(h: Html.H<M>, options: PealAreaChartOptions<M>, hasTabs: boolean) => {
  const context = buildChartPlotContext(options, hasTabs);
  const primaryDot = context.activePrimaryCoord ?? context.singlePrimaryCoord;
  const secondaryDot = context.hasSecondary
    ? (context.activeSecondaryCoord ?? context.singleSecondaryCoord)
    : undefined;

  return h.div.class("p-6").children(
    renderChartHeader(h, context),
    h.div.class("relative mt-6 w-full pl-14").children(
      h.div.class("relative w-full").children(
        renderChartSvg(h, context),
        context.gridValues.map((value) =>
          h.span
            .key(`grid-label-${String(value)}`)
            .attrs({
              "aria-hidden": "true",
              style: `top:${((context.yOf(value) / context.height) * PLOT_HEIGHT_PX).toFixed(1)}px`,
            })
            .class(
              "pointer-events-none absolute -left-14 w-12 -translate-y-1/2 text-right text-[11px] leading-none tabular-nums text-muted-foreground",
            )
            .children(context.formatter(value)),
        ),
        renderChartHitBands(h, context),
        renderSeriesPointDot(h, primaryDot, context.primaryColor, context.width, context.height),
        renderSeriesPointDot(
          h,
          secondaryDot,
          context.secondaryColor,
          context.width,
          context.height,
        ),
        renderActiveTooltip(h, context),
        h.div
          .class("relative mt-3 h-4 text-[11px] tabular-nums text-muted-foreground")
          .children(
            context.axisLabels.map((tick, position) => renderXAxisTick(h, context, tick, position)),
          ),
      ),
    ),
  );
};

const renderChartPlaceholder = <M, R>(
  h: Html.H<M>,
  options: PealAreaChartOptions<M, R>,
  placeholder: View.Content<M, R>,
) =>
  h.div
    .class("space-y-6 p-6")
    .children(
      options.onSelectRange !== undefined &&
        h.div
          .class("flex justify-end")
          .children(renderRangeSwitch(h, options, options.onSelectRange)),
      placeholder,
    );

/**
 * Pure Effect UI interactive SVG area chart:
 * supports integrated metric-tab headers directly atop the plot (zero detached KPI clutter),
 * smooth cubic gradients, labelled hairline gridlines, hover scrubbing cursor, and `7d`/`14d`/`30d` toggle.
 */
export const pealAreaChart = <M, R = never>(
  h: Html.H<M>,
  { placeholder, ...options }: PealAreaChartOptions<M, R>,
) => {
  const hidePlot = options.hidePlot === true;
  const hasTabs = options.tabs !== undefined && Array.isReadonlyArrayNonEmpty(options.tabs);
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
      renderChartTabStrip(h, options, { allTabsInteractive, hidePlot }),
      !hidePlot &&
        (placeholder === undefined
          ? renderChartPlot(h, options, hasTabs)
          : renderChartPlaceholder(h, options, placeholder)),
    );
};
