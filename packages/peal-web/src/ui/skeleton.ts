import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

const skeletonShapes = {
  rect: "rounded-control",
  pill: "rounded-full",
  circle: "rounded-full aspect-square",
} as const;

export type SkeletonShape = keyof typeof skeletonShapes;

export const Skeleton = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly shape?: SkeletonShape | undefined;
    readonly class?: string | undefined;
  } = {},
) =>
  h.div
    .attr("aria-hidden", "true")
    .class(
      cn("animate-pulse bg-surface-active", skeletonShapes[options.shape ?? "rect"], options.class),
    );
