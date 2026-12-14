import * as Schema from "effect/Schema";
import { Button as KitButton, type ButtonElement, type ButtonProps } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { definedAttrs } from "#ui/surface";

const base =
  "inline-flex shrink-0 items-center justify-center gap-1.5 border border-transparent " +
  "font-medium whitespace-nowrap no-underline select-none cursor-pointer peal-motion-interactive " +
  "active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 " +
  "data-[disabled]:pointer-events-none data-[disabled]:opacity-45 " +
  "[&_svg:not([class*='size-'])]:size-3.5 [&_svg]:shrink-0 " +
  "data-[loading]:before:size-3 data-[loading]:before:animate-spin data-[loading]:before:rounded-full " +
  "data-[loading]:before:border-2 data-[loading]:before:border-current data-[loading]:before:border-r-transparent";

const variants = {
  default: "rounded-control bg-brand text-brand-foreground hover:bg-brand-hover shadow-xs",
  secondary:
    "rounded-control bg-surface-control text-ink-secondary shadow-pill-ring hover:bg-surface-active hover:text-ink-primary",
  outline:
    "rounded-control border-[0.5px] border-subtle bg-transparent text-ink-secondary hover:bg-surface-active hover:text-ink-primary",
  ghost:
    "rounded-control bg-transparent text-ink-tertiary hover:bg-surface-active hover:text-ink-primary",
  /** Signature circular / pill header control with 0.5px ring elevation */
  pill: "rounded-full bg-surface-control text-ink-secondary shadow-pill-ring hover:bg-surface-active hover:text-ink-primary",
  /** Active view tab or pressed pill toggle */
  "pill-active": "rounded-full bg-surface-tab-active text-ink-primary shadow-pill-ring-active",
  /** Header row 1 ghost pill action (e.g. "+ New post", bell, star) */
  "pill-ghost":
    "rounded-full bg-transparent text-ink-tertiary hover:bg-surface-active hover:text-ink-primary",
  destructive: "rounded-control bg-danger text-destructive-foreground hover:opacity-90",
  link: "h-auto rounded-none px-0 text-ink-primary underline decoration-transparent underline-offset-4 hover:decoration-current",
} as const;

const sizes = {
  default: "h-8 px-3 text-[13px] leading-none",
  sm: "h-7 px-2.5 text-xs leading-none",
  pill: "h-7 px-2.5 text-xs leading-none mobile:h-8 mobile:px-3",
  "pill-compact": "h-6 px-2 text-xs leading-[1.35]",
  lg: "h-9 px-4 text-[13px] leading-none",
  icon: "size-8 px-0",
  "icon-pill": "size-7 px-0 mobile:size-8",
  "icon-sm": "size-7 px-0",
  "icon-xs": "size-6 px-0",
} as const;

export const ButtonVariantSchema = Schema.Literals([
  "default",
  "secondary",
  "outline",
  "ghost",
  "pill",
  "pill-active",
  "pill-ghost",
  "destructive",
  "link",
]);

export const ButtonSizeSchema = Schema.Literals([
  "default",
  "sm",
  "pill",
  "pill-compact",
  "lg",
  "icon",
  "icon-pill",
  "icon-sm",
  "icon-xs",
]);

export type ButtonVariant = keyof typeof variants;
export type ButtonSize = keyof typeof sizes;

/** Returns composed Tailwind classes for buttons, links, or kit triggers. */
export const buttonVariants = (
  options: {
    readonly variant?: ButtonVariant | undefined;
    readonly size?: ButtonSize | undefined;
    readonly class?: string | undefined;
  } = {},
): string =>
  cn(base, variants[options.variant ?? "default"], sizes[options.size ?? "default"], options.class);

/**
 * Peal-styled wrapper over `effect/ui/kit` `Button`.
 */
export const Button = <Msg, R = never>(
  h: { readonly button: ButtonElement<Msg> },
  options: {
    readonly variant?: ButtonVariant | undefined;
    readonly size?: ButtonSize | undefined;
    readonly class?: string | undefined;
    readonly loading?: boolean | undefined;
    readonly element?: ButtonElement<Msg, R> | undefined;
    readonly props?: ButtonProps | undefined;
    readonly onPress?: NoInfer<Msg> | undefined;
  } = {},
): ButtonElement<Msg, R> =>
  KitButton<Msg, R>(h, {
    element: options.element,
    onPress: options.onPress,
    props:
      options.loading === true
        ? { ...options.props, disabled: true, focusableWhenDisabled: true }
        : options.props,
  })
    .class(buttonVariants(options))
    .attrs(
      definedAttrs({
        "data-loading": options.loading === true ? "" : undefined,
        "aria-busy": options.loading === true ? "true" : undefined,
      }),
    );
