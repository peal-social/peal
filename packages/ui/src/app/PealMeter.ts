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
    return "bg-[#415eee]";
  }

  const ratio = value / max;

  if (ratio >= 1) {
    return "bg-red-600";
  }

  if (ratio >= 0.75) {
    return "bg-[#e3a800]";
  }

  return "bg-[#415eee]";
};

/** Accessible measurement meter built on `effect/ui/kit`'s `Meter` for caps and limits. */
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
              meter.label(h.span.class("font-medium text-neutral-700")).children(options.label),
              meter.value(h.span.class("font-mono text-neutral-600")),
            ),
          meter
            .track(h.div.class("h-2 w-full overflow-hidden rounded-full bg-neutral-100"))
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
