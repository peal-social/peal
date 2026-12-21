import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { formatCompactCount } from "../tokens/format.ts";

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
    .class("flex items-center justify-between gap-2")
    .children(
      h.span
        .class("inline-flex items-center gap-2 text-xs font-medium text-muted-foreground")
        .children(
          h.span
            .attr("aria-hidden", "true")
            .attr("style", `background-color:${tab.color}`)
            .class("h-2 w-2 shrink-0 rounded-[2px]"),
          tab.label,
        ),
      tab.badge !== undefined &&
        h.span
          .class(
            "rounded-md border border-border bg-sidebar px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground",
          )
          .children(tab.badge),
    ),
  h.p
    .class(
      "mt-2 text-[26px] leading-none font-semibold tracking-[-0.025em] tabular-nums text-foreground",
    )
    .children(tab.value),
  tab.detail !== undefined &&
    h.p.class("mt-1.5 text-[11px] text-muted-foreground").children(tab.detail),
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
      .class("px-5 py-4 bg-sidebar/30")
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
        "relative px-5 py-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
        isSelected
          ? "bg-card after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-foreground"
          : "bg-sidebar/40 hover:bg-sidebar/80",
      ),
    )
    .on("click", tab.onSelect)
    .children(...tabInner);
};

/**
 * Pure Effect UI interactive SVG area chart:
 * supports integrated metric-tab headers directly atop the plot (zero detached KPI clutter),
 * smooth cubic gradients, hairline gridlines, hover scrubbing cursor, and `7d`/`14d`/`30d` toggle.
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
  const niceMax = maxVal * 1.12;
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

  const gridLevels = [0.25, 0.5, 0.75, 1];
  const labelStride = Math.max(1, Math.ceil(options.points.length / 6));
  const axisLabels = options.points.filter(
    (_, index) => index === 0 || index === options.points.length - 1 || index % labelStride === 0,
  );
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
              "grid divide-x divide-y divide-gray-200 lg:divide-y-0 dark:divide-obsidian-700",
              !hidePlot && "border-b border-gray-200 dark:border-obsidian-700",
              tabGridClass(options.tabs.length),
            ),
          )
          .children(
            options.tabs.map((tab) => renderMetricTab(h, tab, hidePlot, allTabsInteractive)),
          ),

      // Chart plot container (omitted when hidePlot is true, e.g. live totals without a time series)
      !hidePlot &&
        h.div.class("p-5").children(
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
                  h.span
                    .class(
                      "rounded-md border border-border bg-sidebar px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-foreground",
                    )
                    .children(activePoint.label),
              ),
            onSelectRange !== undefined &&
              h.div
                .attrs({ "aria-label": "Chart time range", role: "group" })
                .class("inline-flex rounded-lg border border-border bg-sidebar p-0.5")
                .children(
                  ranges.map((range) => {
                    const active = (options.activeRange ?? "14d") === range;

                    return h.button
                      .key(`${options.idPrefix}-range-${range}`)
                      .attrs({
                        "aria-pressed": active ? "true" : "false",
                        type: "button",
                      })
                      .class(
                        cx(
                          "h-6 rounded-md px-2 text-[11px] font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                          active
                            ? "bg-card text-foreground shadow-2xs"
                            : "text-muted-foreground hover:text-foreground",
                        ),
                      )
                      .on("click", onSelectRange(range))
                      .children(range);
                  }),
                ),
          ),
          h.div.class("relative mt-4 w-full").children(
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
                ...gridLevels.map((level) => {
                  const y = (padTop + plotHeight * (1 - level)).toFixed(1);

                  return h.line
                    .key(`grid-${String(level)}`)
                    .class("text-zinc-200 dark:text-zinc-800")
                    .attrs({
                      stroke: "currentColor",
                      "stroke-dasharray": "3 3",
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
                  h.line.class("text-zinc-400 dark:text-zinc-600").attrs({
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
            onHoverPoint !== undefined &&
              h.div
                .class("absolute inset-0 flex h-[210px] items-stretch")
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
                          "relative h-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#415eee]/45 dark:focus-visible:ring-[#6c83f3]/55 cursor-crosshair",
                          isActive ? "bg-zinc-950/[0.015] dark:bg-white/[0.025]" : "bg-transparent",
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
                  `left:${((activePrimaryCoord.x / width) * 100).toFixed(2)}%;top:${((activePrimaryCoord.y / height) * 210).toFixed(1)}px;background-color:${primaryColor};`,
                )
                .class(
                  "pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white shadow-xs dark:ring-zinc-950",
                ),
            hasSecondary &&
              activeSecondaryCoord !== undefined &&
              h.span
                .attr("aria-hidden", "true")
                .attr(
                  "style",
                  `left:${((activeSecondaryCoord.x / width) * 100).toFixed(2)}%;top:${((activeSecondaryCoord.y / height) * 210).toFixed(1)}px;background-color:${secondaryColor};`,
                )
                .class(
                  "pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white shadow-xs dark:ring-zinc-950",
                ),
            h.div
              .class(
                "mt-2.5 flex items-center justify-between gap-2 px-0.5 text-[11px] tabular-nums text-muted-foreground",
              )
              .children(
                axisLabels.map((point, index) =>
                  h.span.key(`axis-${String(index)}-${point.label}`).children(point.label),
                ),
              ),
          ),
        ),
    );
};
