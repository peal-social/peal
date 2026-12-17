import type { PealAreaChartPoint } from "@peal/ui/app";
import { PealCard, PealCallout, PealMarkSvg } from "@peal/ui/app";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

export type ChartRange = "7d" | "14d" | "30d";

const SERIES_DATE_LABELS: readonly string[] = [
  "Nov 18",
  "Nov 21",
  "Nov 24",
  "Nov 27",
  "Nov 30",
  "Dec 02",
  "Dec 04",
  "Dec 06",
  "Dec 08",
  "Dec 10",
  "Dec 12",
  "Dec 14",
];

/** Builds a windowed 6/9/12-point weighted area-chart series shared by Organic Analytics and Ads. */
export const buildWeightedAreaSeries = (
  range: ChartRange,
  weights: readonly number[],
  primaryTotal: number,
  secondaryTotal: number,
): readonly PealAreaChartPoint[] => {
  let windowCount = SERIES_DATE_LABELS.length;

  if (range === "7d") {
    windowCount = 6;
  } else if (range === "14d") {
    windowCount = 9;
  }

  const labels = SERIES_DATE_LABELS.slice(-windowCount);
  const slicedWeights = weights.slice(-windowCount);
  const weightSum = slicedWeights.reduce((sum, weight) => sum + weight, 0) || 1;

  return labels.map((label, index) => {
    const share = (slicedWeights[index] ?? 0) / weightSum;

    return {
      label,
      primary: Math.round(primaryTotal * share),
      secondary: Math.round(secondaryTotal * share),
    };
  });
};

/** Compact inline error or status notice shared across auth screens and modals. */
export const renderInlineAlert = <M>(
  h: Html.H<M>,
  message: string,
  tone: "error" | "status" = "error",
  marginClass = "",
) =>
  h.div
    .attr("role", tone === "error" ? "alert" : "status")
    .class(
      `${marginClass ? `${marginClass} ` : ""}rounded-lg border px-3 py-2 text-xs ${
        tone === "error"
          ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
          : "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
      }`,
    )
    .children(message);

export interface PublicVisitorShellOptions<
  M,
  B extends View.Children<M> = [],
  H extends View.Children<M> = [],
> {
  readonly badge: H;
  readonly children: B;
  readonly error?: string | null;
  readonly errorTitle: string;
  readonly idPrefix: string;
  readonly loading?: boolean;
  readonly loadingMessage: string;
  readonly loadingTitle: string;
  readonly subtitle: string;
  readonly title: string;
}

/** Shared public zero-login shell for `/review/:token` and `/connect/:token` visitor pages. */
export const PublicVisitorShell = <
  M,
  B extends View.Children<M> = [],
  H extends View.Children<M> = [],
>(
  h: Html.H<M>,
  options: PublicVisitorShellOptions<M, B, H>,
) => {
  const isLoading = options.loading === true;
  const hasError = options.error !== undefined && options.error !== null;

  return h.main
    .class("min-h-screen bg-zinc-50 px-4 py-8 dark:bg-[#09090b] dark:text-zinc-50")
    .children(
      h.div.class("mx-auto max-w-2xl space-y-5").children(
        h.header
          .class(
            "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none",
          )
          .children(
            h.div
              .class("flex items-center gap-2.5")
              .children(
                PealMarkSvg(h, { idPrefix: options.idPrefix, size: 26 }),
                h.div.children(
                  h.h1
                    .class("text-sm font-medium tracking-[-0.01em] text-zinc-950 dark:text-zinc-50")
                    .children(options.title),
                  h.p.class("text-xs text-zinc-500 dark:text-zinc-400").children(options.subtitle),
                ),
              ),
            h.div.class("flex items-center gap-2").children(options.badge),
          ),
        isLoading &&
          PealCard(h, {
            children: [h.p.class("text-xs text-muted-foreground").children(options.loadingMessage)],
            title: options.loadingTitle,
          }),
        !isLoading &&
          hasError &&
          PealCallout(h, {
            body: options.error,
            title: options.errorTitle,
            tone: "danger",
          }),
        !isLoading && !hasError && h.div.class("space-y-5").children(options.children),
      ),
    );
};
