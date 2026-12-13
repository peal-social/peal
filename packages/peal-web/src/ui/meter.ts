import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Meter as KitMeter } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type MeterParts = Component.Headless.Parts<typeof KitMeter>;

interface ClassOption {
  readonly class?: string | undefined;
}

const meterTones = {
  brand: "bg-brand",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
} as const;

export type MeterTone = keyof typeof meterTones;

export const MeterRoot = <Msg>(h: Html.H<Msg>, meter: MeterParts, options: ClassOption = {}) =>
  meter.root(h.div.class(cn("flex w-full flex-col gap-1.5", options.class)));

export const MeterLabel = <Msg>(h: Html.H<Msg>, meter: MeterParts, options: ClassOption = {}) =>
  meter.label(h.span.class(cn("text-xs font-medium text-ink-primary", options.class)));

export const MeterValue = <Msg>(h: Html.H<Msg>, meter: MeterParts, options: ClassOption = {}) =>
  meter.value(h.span.class(cn("text-xs tabular-nums text-ink-tertiary", options.class)));

export const MeterTrack = <Msg>(h: Html.H<Msg>, meter: MeterParts, options: ClassOption = {}) =>
  meter.track(
    h.div.class(
      cn(
        "relative h-1.5 w-full overflow-hidden rounded-full bg-canvas ring-1 ring-inset ring-control",
        options.class,
      ),
    ),
  );

export const MeterIndicator = <Msg>(
  h: Html.H<Msg>,
  meter: MeterParts,
  options: ClassOption & { readonly tone?: MeterTone | undefined } = {},
) =>
  meter.indicator(
    h.div.class(
      cn(
        "h-full rounded-full transition-[width] duration-[var(--peal-duration-layout)] ease-[var(--peal-ease-layout)]",
        meterTones[options.tone ?? "brand"],
        options.class,
      ),
    ),
  );
