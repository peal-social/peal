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
  readonly color: string;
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
    .class("flex h-5 items-center justify-between gap-2")
    .children(
      h.span
        .class("inline-flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground")
        .children(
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

/**
 * Pure Effect UI interactive SVG area chart:
 * supports integrated metric-tab headers directly atop the plot (zero detached KPI clutter),
 * smooth cubic gradients, labelled hairline gridlines, hover scrubbing cursor, and `7d`/`14d`/`30d` toggle.
 */
export const PealAreaChart = <M>(h: Html.H<M>, options: PealAreaChartOptions<M>) => {
  const width = 680;
  const height = 196;
  const padTop = 14;
  const padBottom = 6;
  const padX = 4;
  const plotHeight = height - padTop - padBottom;
  const plotWidth = width - padX * 2;
  const baselineY = padTop + plotHeight;

  const primaryColor = options.primaryColor ?? "#415eee";
  const secondaryColor = options.secondaryColor ?? "#9278f5";
  const formatter = options.formatValue ?? formatCompactCount;

  const hasSecondary =
    options.secondaryLabel !== undefined &&
    options.points.some((point) => point.secondary !== undefined);

  const maxVal = Math.max(
    1,
    ...options.points.map((point) => Math.max(point.primary, point.secondary ?? 0)),
  );
  const gridStep = niceGridStep(maxVal);
  const niceMax = gridStep * GRID_STEPS;
  const count = Math.max(1, options.points.length);

  const xOf = (index: number): number =>
    count === 1 ? padX + plotWidth / 2 : padX + (index / (count - 1)) * plotWidth;
  const yOf = (value: number): number => padTop + plotHeight - (value / niceMax) * plotHeight;

  const primaryCoords: readonly Coord[] = options.points.map((point, index) => ({
    x: xOf(index),
    y: yOf(point.primary),
  }));

  const secondaryCoords: readonly Coord[] = hasSecondary
    ? options.points.map((point, index) => ({
        x: xOf(index),
        y: yOf(point.secondary ?? 0),
      }))
    : [];

  const gridValues = [0, 1, 2, 3, 4].map((step) => step * gridStep);
  const lastIndex = options.points.length - 1;
  const labelStride = Math.max(1, Math.ceil(lastIndex / 5));
  const axisLabels = options.points.flatMap((point, index) => {
    const leavesRoomForLast = lastIndex - index >= Math.min(2, labelStride);

    return index === lastIndex || (index % labelStride === 0 && leavesRoomForLast)
      ? [{ index, label: point.label }]
      : [];
  });
  const primaryTotal = options.points.reduce((sum, point) => sum + point.primary, 0);
  const secondaryTotal = options.points.reduce((sum, point) => sum + (point.secondary ?? 0), 0);
  const onSelectRange = options.onSelectRange;
  const onHoverPoint = options.onHoverPoint;

  const activeIdx =
    options.hoveredIndex !== undefined &&
    options.hoveredIndex !== null &&
    options.hoveredIndex >= 0 &&
    options.hoveredIndex < options.points.length
      ? options.hoveredIndex
      : null;

  const activePoint = activeIdx === null ? undefined : options.points[activeIdx];
  const activePrimaryCoord = activeIdx === null ? undefined : primaryCoords[activeIdx];
  const activeSecondaryCoord = activeIdx === null ? undefined : secondaryCoords[activeIdx];

  const primaryReadout =
    activePoint !== undefined ? formatter(activePoint.primary) : formatter(primaryTotal);
  const secondaryReadout =
    activePoint !== undefined ? formatter(activePoint.secondary ?? 0) : formatter(secondaryTotal);

  const hitBandWidth = count === 1 ? plotWidth : plotWidth / Math.max(1, count - 1);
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
      // Integrated metric-tab strip directly atop the chart card
      hasTabs &&
        options.tabs !== undefined &&
        h.div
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
          .children(
            options.tabs.map((tab) => renderMetricTab(h, tab, hidePlot, allTabsInteractive)),
          ),

      // Chart plot container (omitted when hidePlot is true, e.g. live totals without a time series)
      !hidePlot &&
        h.div.class("p-6").children(
          h.div.class("flex flex-wrap items-center justify-between gap-3").children(
            h.div
              .class("flex flex-wrap items-center gap-3 text-xs text-muted-foreground")
              .children(
                !hasTabs &&
                  h.h2
                    .class("text-[14px] font-medium tracking-[-0.01em] text-foreground")
                    .children(options.title),
                h.span
                  .class("inline-flex items-center gap-1.5 tabular-nums text-foreground")
                  .children(
                    h.span
                      .attr("aria-hidden", "true")
                      .attr("style", `background-color:${primaryColor}`)
                      .class("h-2 w-2 rounded-[2px]"),
                    `${options.primaryLabel}: ${primaryReadout}`,
                  ),
                hasSecondary &&
                  options.secondaryLabel !== undefined &&
                  h.span
                    .class("inline-flex items-center gap-1.5 tabular-nums")
                    .children(
                      h.span
                        .attr("aria-hidden", "true")
                        .attr("style", `background-color:${secondaryColor}`)
                        .class("h-2 w-2 rounded-[2px]"),
                      `${options.secondaryLabel}: ${secondaryReadout}`,
                    ),
                activePoint !== undefined &&
                  h.span.class("tabular-nums text-muted-foreground").children(activePoint.label),
              ),
            onSelectRange !== undefined &&
              PealSegmented(h, {
                ariaLabel: "Chart time range",
                items: ranges.map((range) => ({ children: [range], id: range })),
                key: `${options.idPrefix}-range`,
                onSelect: onSelectRange,
                value: options.activeRange ?? "14d",
              }),
          ),
          h.div.class("relative mt-6 w-full pl-11").children(
            h.div.class("relative w-full").children(
              h.svg
                .attrs({
                  "aria-label": options.title,
                  preserveAspectRatio: "none",
                  role: "img",
                  viewBox: `0 0 ${String(width)} ${String(height)}`,
                })
                .class("block h-[210px] w-full overflow-visible")
                .children(
                  h.defs(
                    h.linearGradient
                      .attrs({
                        id: `${options.idPrefix}-grad-primary`,
                        x1: "0",
                        x2: "0",
                        y1: "0",
                        y2: "1",
                      })
                      .children(
                        h.stop.attrs({
                          offset: "5%",
                          "stop-color": primaryColor,
                          "stop-opacity": "0.20",
                        }),
                        h.stop.attrs({
                          offset: "95%",
                          "stop-color": primaryColor,
                          "stop-opacity": "0.01",
                        }),
                      ),
                    hasSecondary &&
                      h.linearGradient
                        .attrs({
                          id: `${options.idPrefix}-grad-secondary`,
                          x1: "0",
                          x2: "0",
                          y1: "0",
                          y2: "1",
                        })
                        .children(
                          h.stop.attrs({
                            offset: "5%",
                            "stop-color": secondaryColor,
                            "stop-opacity": "0.16",
                          }),
                          h.stop.attrs({
                            offset: "95%",
                            "stop-color": secondaryColor,
                            "stop-opacity": "0.01",
                          }),
                        ),
                  ),
                  ...gridValues.map((value) => {
                    const y = yOf(value).toFixed(1);

                    return h.line
                      .key(`grid-${String(value)}`)
                      .class("text-gray-100 dark:text-obsidian-700")
                      .attrs({
                        stroke: "currentColor",
                        "stroke-width": "1",
                        "vector-effect": "non-scaling-stroke",
                        x1: String(padX),
                        x2: String(width - padX),
                        y1: y,
                        y2: y,
                      });
                  }),
                  hasSecondary &&
                    h.path.attrs({
                      d: buildAreaPath(secondaryCoords, baselineY),
                      fill: `url(#${options.idPrefix}-grad-secondary)`,
                    }),
                  h.path.attrs({
                    d: buildAreaPath(primaryCoords, baselineY),
                    fill: `url(#${options.idPrefix}-grad-primary)`,
                  }),
                  hasSecondary &&
                    h.path.attrs({
                      d: buildSmoothLinePath(secondaryCoords),
                      fill: "none",
                      stroke: secondaryColor,
                      "stroke-linecap": "round",
                      "stroke-width": "1.75",
                      "vector-effect": "non-scaling-stroke",
                    }),
                  h.path.attrs({
                    d: buildSmoothLinePath(primaryCoords),
                    fill: "none",
                    stroke: primaryColor,
                    "stroke-linecap": "round",
                    "stroke-width": "2",
                    "vector-effect": "non-scaling-stroke",
                  }),
                  activePrimaryCoord !== undefined &&
                    h.line.class("text-gray-400 dark:text-obsidian-500").attrs({
                      stroke: "currentColor",
                      "stroke-dasharray": "2 2",
                      "stroke-width": "1",
                      "vector-effect": "non-scaling-stroke",
                      x1: activePrimaryCoord.x.toFixed(1),
                      x2: activePrimaryCoord.x.toFixed(1),
                      y1: String(padTop),
                      y2: String(baselineY),
                    }),
                ),
              gridValues.map((value) =>
                h.span
                  .key(`grid-label-${String(value)}`)
                  .attrs({
                    "aria-hidden": "true",
                    style: `top:${((yOf(value) / height) * PLOT_HEIGHT_PX).toFixed(1)}px`,
                  })
                  .class(
                    "pointer-events-none absolute -left-11 -translate-y-1/2 text-[11px] leading-none tabular-nums text-muted-foreground",
                  )
                  .children(formatter(value)),
              ),
              onHoverPoint !== undefined &&
                h.div
                  .class("absolute inset-x-0 top-0 flex h-[210px] items-stretch")
                  .on("pointerleave", onHoverPoint(null))
                  .children(
                    options.points.map((point, index) => {
                      const isActive = activeIdx === index;
                      const bandFraction = `${String((hitBandWidth / width) * 100)}%`;
                      const pointAriaLabel =
                        hasSecondary &&
                        options.secondaryLabel !== undefined &&
                        point.secondary !== undefined
                          ? `${point.label}: ${options.primaryLabel} ${formatter(point.primary)}, ${options.secondaryLabel} ${formatter(point.secondary)}`
                          : `${point.label}: ${options.primaryLabel} ${formatter(point.primary)}`;

                      return h.button
                        .key(`${options.idPrefix}-hit-${String(index)}-${point.label}`)
                        .attrs({
                          "aria-label": pointAriaLabel,
                          style: `flex:1 1 ${bandFraction};`,
                          type: "button",
                        })
                        .class(
                          cx(
                            "relative h-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring cursor-crosshair",
                            isActive
                              ? "bg-gray-950/[0.015] dark:bg-white/[0.025]"
                              : "bg-transparent",
                          ),
                        )
                        .on("pointerenter", onHoverPoint(index))
                        .on("focus", onHoverPoint(index))
                        .on("click", onHoverPoint(isActive ? null : index));
                    }),
                  ),
              activePrimaryCoord !== undefined &&
                h.span
                  .attr("aria-hidden", "true")
                  .attr(
                    "style",
                    `left:${((activePrimaryCoord.x / width) * 100).toFixed(2)}%;top:${((activePrimaryCoord.y / height) * PLOT_HEIGHT_PX).toFixed(1)}px;background-color:${primaryColor};`,
                  )
                  .class(
                    "pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white shadow-xs dark:ring-obsidian-950",
                  ),
              hasSecondary &&
                activeSecondaryCoord !== undefined &&
                h.span
                  .attr("aria-hidden", "true")
                  .attr(
                    "style",
                    `left:${((activeSecondaryCoord.x / width) * 100).toFixed(2)}%;top:${((activeSecondaryCoord.y / height) * PLOT_HEIGHT_PX).toFixed(1)}px;background-color:${secondaryColor};`,
                  )
                  .class(
                    "pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white shadow-xs dark:ring-obsidian-950",
                  ),
              h.div
                .class("relative mt-3 h-4 text-[11px] tabular-nums text-muted-foreground")
                .children(
                  axisLabels.map(({ index, label }, position) =>
                    h.span
                      .key(`axis-${String(index)}-${label}`)
                      .attr("style", `left:${((xOf(index) / width) * 100).toFixed(2)}%`)
                      .class(
                        cx(
                          "absolute top-0 whitespace-nowrap",
                          index > 0 && index < lastIndex && "-translate-x-1/2",
                          index > 0 && index === lastIndex && "-translate-x-full",
                          position % 2 === 1 && index !== lastIndex && "max-sm:hidden",
                        ),
                      )
                      .children(label),
                  ),
                ),
            ),
          ),
        ),
    );
};
