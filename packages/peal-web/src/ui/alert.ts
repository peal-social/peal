import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

const alertVariants = {
  neutral: "border-hairline bg-surface-subtle text-ink-primary",
  info: "border-brand/25 bg-brand-soft text-brand-soft-foreground",
  success: "border-success/25 bg-success-soft text-success-text",
  warning: "border-warning/25 bg-warning-soft text-warning-text",
  danger: "border-danger/25 bg-danger-soft text-danger-text",
} as const;

export type AlertVariant = keyof typeof alertVariants;

export const Alert = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly variant?: AlertVariant | undefined;
    readonly role?: "alert" | "status" | "none" | undefined;
    readonly class?: string | undefined;
  } = {},
) => {
  const variant = options.variant ?? "neutral";
  const role = options.role ?? (variant === "danger" || variant === "warning" ? "alert" : "status");
  const base = h.div.class(
    cn(
      "rounded-row relative flex items-start gap-2.5 border-[0.5px] px-3 py-2.5 text-[13px] leading-snug " +
        "[&>svg]:mt-0.5 [&>svg]:shrink-0 [&>svg:not([class*='size-'])]:size-4",
      alertVariants[variant],
      options.class,
    ),
  );
  return role === "none" ? base : base.attr("role", role);
};

export const AlertTitle = <Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {},
) => h.div.class(cn("text-[13px] leading-snug font-medium", options.class));

export const AlertDescription = <Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {},
) => h.div.class(cn("text-xs leading-relaxed opacity-90", options.class));
