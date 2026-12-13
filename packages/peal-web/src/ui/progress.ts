import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Progress as KitProgress } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type ProgressParts = Component.Headless.Parts<typeof KitProgress>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const ProgressRoot = <Msg>(
  h: Html.H<Msg>,
  progress: ProgressParts,
  options: ClassOption = {},
) => progress.root(h.div.class(cn("flex w-full flex-col gap-1.5", options.class)));

export const ProgressLabel = <Msg>(
  h: Html.H<Msg>,
  progress: ProgressParts,
  options: ClassOption = {},
) => progress.label(h.span.class(cn("text-xs font-medium text-ink-primary", options.class)));

export const ProgressValue = <Msg>(
  h: Html.H<Msg>,
  progress: ProgressParts,
  options: ClassOption = {},
) => progress.value(h.span.class(cn("text-xs tabular-nums text-ink-tertiary", options.class)));

export const ProgressTrack = <Msg>(
  h: Html.H<Msg>,
  progress: ProgressParts,
  options: ClassOption = {},
) =>
  progress.track(
    h.div.class(
      cn(
        "relative h-1.5 w-full overflow-hidden rounded-full bg-canvas ring-1 ring-inset ring-control",
        options.class,
      ),
    ),
  );

export const ProgressIndicator = <Msg>(
  h: Html.H<Msg>,
  progress: ProgressParts,
  options: ClassOption = {},
) =>
  progress.indicator(
    h.div.class(
      cn(
        "h-full rounded-full bg-brand transition-[width] duration-[var(--peal-duration-layout)] ease-[var(--peal-ease-layout)] " +
          "data-[complete]:bg-success data-[indeterminate]:w-1/3 data-[indeterminate]:animate-pulse",
        options.class,
      ),
    ),
  );
