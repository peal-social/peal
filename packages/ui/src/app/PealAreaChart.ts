import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { formatCompactCount } from "../tokens/format.ts";

export interface PealAreaChartPoint {
  readonly label: string;
  readonly primary: number;
  readonly secondary?: number;
}

export interface PealAreaChartOptions<M> {
  readonly activeRange?: "7d" | "14d" | "30d";
  readonly className?: string;
  readonly description?: string;
  readonly formatValue?: (value: number) => string;
  readonly idPrefix: string;
  readonly onSelectRange?: (range: "7d" | "14d" | "30d") => M;
  readonly points: readonly PealAreaChartPoint[];
  readonly primaryColor?: string;
  readonly primaryLabel: string;
  readonly secondaryColor?: string;
  readonly secondaryLabel?: string;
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

/**
 * Pure Effect UI interactive SVG area chart modeled on shadcn/ui `charts/area` (`chart-area-interactive`):
 * smooth cubic gradients, hairline horizontal gridlines, tabular-nums legend, and zero Recharts/React.
 */
export const PealAreaChart = <M>(h: Html.H<M>, options: PealAreaChartOptions<M>) => {
  const width = 680;
  const height = 188;
  const padTop = 10;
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

  return h.section
    .class(
      cx(
        "rounded-xl border border-zinc-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.02)]",
        options.className,
      ),
    )
    .children(
      h.div.class("flex flex-wrap items-start justify-between gap-3").children(
        h.div
          .class("space-y-0.5")
          .children(
            h.h2
              .class("text-[14px] font-medium tracking-[-0.01em] text-zinc-950")
              .children(options.title),
            options.description !== undefined &&
              h.p.class("text-xs text-zinc-500").children(options.description),
          ),
        h.div.class("flex flex-wrap items-center gap-3").children(
          h.div
            .class("flex items-center gap-3 text-xs text-zinc-600")
            .children(
              h.span
                .class("inline-flex items-center gap-1.5 tabular-nums")
                .children(
                  h.span
                    .attr("style", `background-color:${primaryColor}`)
                    .class("h-2 w-2 rounded-full"),
                  `${options.primaryLabel}: ${formatter(primaryTotal)}`,
                ),
              hasSecondary &&
                options.secondaryLabel !== undefined &&
                h.span
                  .class("inline-flex items-center gap-1.5 tabular-nums")
                  .children(
                    h.span
                      .attr("style", `background-color:${secondaryColor}`)
                      .class("h-2 w-2 rounded-full"),
                    `${options.secondaryLabel}: ${formatter(secondaryTotal)}`,
                  ),
            ),
          onSelectRange !== undefined &&
            h.div
              .attrs({ "aria-label": "Chart time range", role: "group" })
              .class("inline-flex rounded-lg bg-zinc-100/90 p-0.5")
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
                        "h-6 rounded-md px-2 text-[11px] font-medium transition-all cursor-pointer",
                        active
                          ? "bg-white text-zinc-950 shadow-2xs"
                          : "text-zinc-500 hover:text-zinc-900",
                      ),
                    )
                    .on("click", onSelectRange(range))
                    .children(range);
                }),
              ),
        ),
      ),
      h.div.class("mt-4 w-full").children(
        h.svg
          .attrs({
            "aria-label": options.title,
            preserveAspectRatio: "none",
            role: "img",
            viewBox: `0 0 ${String(width)} ${String(height)}`,
          })
          .class("block h-[200px] w-full overflow-visible")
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
                    "stop-opacity": "0.22",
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
                      "stop-opacity": "0.18",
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

              return h.line.key(`grid-${String(level)}`).attrs({
                stroke: "#e4e4e7",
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
          ),
        h.div
          .class(
            "mt-2 flex items-center justify-between gap-2 px-0.5 text-[11px] tabular-nums text-zinc-400",
          )
          .children(
            axisLabels.map((point) => h.span.key(`axis-${point.label}`).children(point.label)),
          ),
      ),
    );
};
