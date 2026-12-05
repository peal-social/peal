import type { Html } from "effect/ui/html";

import { cx } from "./cx";

export interface ChartSeriesPoint {
  readonly label: string;
  readonly value: number;
  readonly secondary?: number;
}

const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
] as const;

const chartColorAt = (index: number): string =>
  CHART_COLORS[index % CHART_COLORS.length] ?? "var(--chart-1)";

/**
 * Crisp, accessible zero-React SVG bar chart built on `--chart-1..5` and
 * Peal's hairline grid tokens (replaces `recharts`).
 */
export const uiBarChart = <Msg>(
  h: Html.H<Msg>,
  data: readonly ChartSeriesPoint[],
  options: {
    readonly ariaLabel: string;
    readonly height?: number;
    readonly colorIndex?: number;
    readonly secondaryColorIndex?: number;
    readonly className?: string;
  }
) => {
  const height = options.height ?? 200;
  const width = 560;
  const padTop = 14;
  const padBottom = 26;
  const innerHeight = Math.max(40, height - padTop - padBottom);

  const maxVal = Math.max(
    1,
    ...data.map((d) => Math.max(d.value, d.secondary ?? 0))
  );

  const slotWidth = data.length > 0 ? width / data.length : width;
  const hasSecondary = data.some((d) => d.secondary !== undefined);

  const barWidth = Math.max(
    4,
    Math.min(hasSecondary ? 14 : 26, slotWidth * (hasSecondary ? 0.34 : 0.58))
  );

  const primaryFill = chartColorAt(options.colorIndex ?? 0);
  const secondaryFill = chartColorAt(options.secondaryColorIndex ?? 3);

  const gridLines = [0.25, 0.5, 0.75, 1].map((fraction, idx) => {
    const y = padTop + innerHeight * (1 - fraction);

    return h.line.key(`grid-${String(idx)}`).attrs({
      stroke: "var(--hairline-tertiary)",
      "stroke-dasharray": "2 3",
      "stroke-width": "1",
      x1: "0",
      x2: String(width),
      y1: String(y),
      y2: String(y),
    });
  });

  return h.svg
    .attr("data-slot", "bar-chart")
    .class(cx("w-full overflow-visible tabular-nums", options.className))
    .attrs({
      "aria-label": options.ariaLabel,
      role: "img",
      viewBox: `0 0 ${String(width)} ${String(height)}`,
    })
    .children(
      ...gridLines,
      h.line.attrs({
        stroke: "var(--border)",
        "stroke-width": "1",
        x1: "0",
        x2: String(width),
        y1: String(padTop + innerHeight),
        y2: String(padTop + innerHeight),
      }),
      ...data.map((datum, i) => {
        const primaryH = (datum.value / maxVal) * innerHeight;
        const primaryY = padTop + innerHeight - primaryH;
        const centerX = i * slotWidth + slotWidth / 2;

        const primaryX = hasSecondary
          ? centerX - barWidth - 1.5
          : centerX - barWidth / 2;

        const secondaryVal = datum.secondary ?? 0;
        const secondaryH = (secondaryVal / maxVal) * innerHeight;
        const secondaryY = padTop + innerHeight - secondaryH;
        const secondaryX = centerX + 1.5;

        const showLabel =
          data.length <= 12 ||
          i === 0 ||
          i === data.length - 1 ||
          i % Math.ceil(data.length / 8) === 0;

        return h.g.key(String(i)).children(
          h.rect.attrs({
            fill: primaryFill,
            height: String(Math.max(1, primaryH)),
            rx: "3",
            width: String(barWidth),
            x: String(primaryX),
            y: String(primaryY),
          }),
          hasSecondary &&
            h.rect.attrs({
              fill: secondaryFill,
              height: String(Math.max(1, secondaryH)),
              rx: "3",
              width: String(barWidth),
              x: String(secondaryX),
              y: String(secondaryY),
            }),
          showLabel &&
            h.svgText
              .attrs({
                fill: "var(--muted-foreground)",
                "font-size": "10",
                "text-anchor": "middle",
                x: String(centerX),
                y: String(height - 6),
              })
              .children(datum.label)
        );
      })
    );
};

/**
 * Crisp zero-React SVG line chart built on `--chart-1..5`.
 */
export const uiLineChart = <Msg>(
  h: Html.H<Msg>,
  data: readonly ChartSeriesPoint[],
  options: {
    readonly ariaLabel: string;
    readonly height?: number;
    readonly colorIndex?: number;
    readonly className?: string;
  }
) => {
  const height = options.height ?? 180;
  const width = 560;
  const padTop = 14;
  const padBottom = 26;
  const padX = 12;
  const innerHeight = Math.max(40, height - padTop - padBottom);
  const innerWidth = width - padX * 2;
  const maxVal = Math.max(1, ...data.map((d) => d.value));
  const stroke = chartColorAt(options.colorIndex ?? 0);

  const points = data.map((d, i) => {
    const x =
      data.length <= 1
        ? padX + innerWidth / 2
        : padX + (i / (data.length - 1)) * innerWidth;

    const y = padTop + innerHeight - (d.value / maxVal) * innerHeight;

    return { label: d.label, x, y };
  });

  const pathD = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");

  return h.svg
    .attr("data-slot", "line-chart")
    .class(cx("w-full overflow-visible tabular-nums", options.className))
    .attrs({
      "aria-label": options.ariaLabel,
      role: "img",
      viewBox: `0 0 ${String(width)} ${String(height)}`,
    })
    .children(
      h.line.attrs({
        stroke: "var(--border)",
        "stroke-width": "1",
        x1: "0",
        x2: String(width),
        y1: String(padTop + innerHeight),
        y2: String(padTop + innerHeight),
      }),
      pathD !== "" &&
        h.path.attrs({
          d: pathD,
          fill: "none",
          stroke,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "stroke-width": "2",
        }),
      ...points.map((p, i) => {
        const showLabel =
          data.length <= 10 ||
          i === 0 ||
          i === data.length - 1 ||
          i % Math.ceil(data.length / 7) === 0;

        return h.g.key(String(i)).children(
          h.circle.attrs({
            cx: p.x.toFixed(1),
            cy: p.y.toFixed(1),
            fill: stroke,
            r: "3",
          }),
          showLabel &&
            h.svgText
              .attrs({
                fill: "var(--muted-foreground)",
                "font-size": "10",
                "text-anchor": "middle",
                x: p.x.toFixed(1),
                y: String(height - 6),
              })
              .children(p.label)
        );
      })
    );
};
