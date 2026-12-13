import { Toggle as KitToggle, type ToggleElement, type ToggleProps } from "effect/ui/kit";
import { cn } from "#lib/cn";

const toggleVariants = {
  default:
    "bg-transparent text-ink-secondary hover:bg-surface-active hover:text-ink-primary " +
    "data-[pressed]:bg-brand-soft data-[pressed]:text-brand-soft-foreground " +
    "data-[pressed]:ring-1 data-[pressed]:ring-inset data-[pressed]:ring-brand",
  outline:
    "border border-control bg-transparent text-ink-secondary hover:bg-surface-active hover:text-ink-primary " +
    "data-[pressed]:border-brand data-[pressed]:bg-brand-soft data-[pressed]:text-brand-soft-foreground",
} as const;

const toggleSizes = {
  xs: "h-6 px-2 text-xs",
  sm: "h-7 px-2.5 text-xs",
  md: "h-8 px-3 text-[13px]",
  icon: "size-7 p-0",
} as const;

export type ToggleVariant = keyof typeof toggleVariants;
export type ToggleSize = keyof typeof toggleSizes;

export const toggleClass = (
  options: {
    readonly variant?: ToggleVariant | undefined;
    readonly size?: ToggleSize | undefined;
    readonly class?: string | undefined;
  } = {},
) =>
  cn(
    "peal-motion-interactive inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 " +
      "rounded-control font-medium whitespace-nowrap select-none " +
      "disabled:pointer-events-none disabled:opacity-45 data-[disabled]:pointer-events-none data-[disabled]:opacity-45 " +
      "[&_svg:not([class*='size-'])]:size-3.5 [&_svg]:shrink-0",
    toggleVariants[options.variant ?? "default"],
    toggleSizes[options.size ?? "sm"],
    options.class,
  );

export const Toggle = <Msg, R = never>(
  h: { readonly button: ToggleElement<Msg> },
  options: {
    readonly props: ToggleProps;
    readonly variant?: ToggleVariant | undefined;
    readonly size?: ToggleSize | undefined;
    readonly class?: string | undefined;
    readonly element?: ToggleElement<Msg, R> | undefined;
    readonly onToggle?: ((event: { readonly pressed: boolean }) => Msg | undefined) | undefined;
  },
): ToggleElement<Msg, R> =>
  KitToggle<Msg, R>(h, {
    element: options.element,
    props: options.props,
    onToggle: options.onToggle,
  }).class(toggleClass({ variant: options.variant, size: options.size, class: options.class }));
