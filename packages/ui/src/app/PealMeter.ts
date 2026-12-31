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
    return "bg-ui-bg-interactive";
  }

  const ratio = value / max;

  if (ratio > 1) {
    return "bg-ui-tag-red-icon";
  }

  if (ratio >= 0.75) {
    return "bg-ui-tag-orange-icon";
  }

  return "bg-ui-bg-interactive";
};

/** Calm minimalist measurement meter built on `effect/ui/kit`'s `Meter`. */
export const pealMeter = <M>(h: Html.H<M>, options: PealMeterOptions) =>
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
            .class("flex items-center justify-between gap-2")
            .children(
              meter
                .label(h.span.class("txt-compact-xsmall text-ui-fg-subtle"))
                .children(options.label),
              meter.value(
                h.span.class(
                  "whitespace-nowrap txt-compact-xsmall-plus tabular-nums text-ui-fg-base",
                ),
              ),
            ),
          meter
            .track(h.div.class("h-1.5 w-full overflow-hidden rounded-full bg-ui-bg-switch-off"))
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
