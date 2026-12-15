import type { Html } from "effect/ui/html";
import { Meter } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";

export interface PealMeterOptions {
  readonly className?: string;
  readonly key: string;
  readonly label: string;
  readonly max: number;
  readonly min?: number;
  readonly value: number;
  readonly valueText?: string;
}

const meterFillClass = (value: number, max: number): string => {
  if (max <= 0) {
    return "bg-zinc-900 dark:bg-zinc-100";
  }

  const ratio = value / max;

  if (ratio >= 1) {
    return "bg-red-500";
  }

  if (ratio >= 0.75) {
    return "bg-amber-500";
  }

  return "bg-zinc-900 dark:bg-zinc-100";
};

/** Calm minimalist measurement meter built on `effect/ui/kit`'s `Meter`. */
export const PealMeter = <M>(h: Html.H<M>, options: PealMeterOptions) =>
  Meter(h, {
    key: options.key,
    props: {
      max: options.max,
      min: options.min ?? 0,
      value: options.value,
      valueText: options.valueText,
    },
    view: (meter) =>
      meter
        .root(h.div.class(cx("space-y-1.5", options.className)))
        .children(
          h.div
            .class("flex items-center justify-between gap-2 text-xs")
            .children(
              meter.label(h.span.class("text-zinc-600 dark:text-zinc-400")).children(options.label),
              meter.value(h.span.class("font-mono text-zinc-700 dark:text-zinc-300 tabular-nums")),
            ),
          meter
            .track(
              h.div.class("h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"),
            )
            .children(
              meter.indicator(
                h.div.class(
                  cx(
                    "h-full rounded-full transition-all",
                    meterFillClass(options.value, options.max),
                  ),
                ),
              ),
            ),
        ),
  });
