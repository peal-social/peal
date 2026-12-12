import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

const base =
  "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border-[0.5px] px-2 " +
  "text-xs leading-none font-[450] whitespace-nowrap select-none";

const variants = {
  neutral: "border-subtle bg-canvas text-ink-tertiary",
  subtle: "border-transparent bg-surface-subtle text-ink-secondary",
  brand: "border-transparent bg-brand-soft text-brand-soft-foreground",
  success: "border-transparent bg-success-soft text-success-text",
  warning: "border-transparent bg-warning-soft text-warning-text",
  danger: "border-transparent bg-danger-soft text-danger-text",
} as const;

export type BadgeVariant = keyof typeof variants;

export const badgeVariants = (
  options: {
    readonly variant?: BadgeVariant | undefined;
    readonly class?: string | undefined;
  } = {},
): string => cn(base, variants[options.variant ?? "neutral"], options.class);

/** Small circular indicator dot for inside `Badge` or status labels. */
export const BadgeDot = <Msg>(
  h: Html.H<Msg>,
  color: string,
  options: { readonly class?: string | undefined } = {},
) =>
  h.span
    .attr("aria-hidden", "true")
    .class(cn("size-2 shrink-0 rounded-full", options.class))
    .style({ backgroundColor: color });

/**
 * Compact 24px rounded-pill tag/status badge matching Peal's list metadata pills.
 */
export const Badge = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly variant?: BadgeVariant | undefined;
    readonly class?: string | undefined;
  } = {},
) => h.span.class(badgeVariants(options));
