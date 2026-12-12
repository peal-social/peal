import { cx } from "./cx";

type ButtonVariant =
  | "brand"
  | "default"
  | "destructive"
  | "destructive-solid"
  | "ghost"
  | "link"
  | "outline"
  | "secondary";

type ButtonSize =
  | "2xs"
  | "default"
  | "icon"
  | "icon-lg"
  | "icon-sm"
  | "icon-xs"
  | "inline"
  | "lg"
  | "sm"
  | "xl"
  | "xs";

type ButtonCorners = "default" | "round";

const buttonBaseClass =
  "group/button focus-visible:ring-brand-focus aria-invalid:border-destructive aria-invalid:ring-destructive/20 inline-flex shrink-0 cursor-pointer items-center justify-center bg-clip-padding whitespace-nowrap transition-[background-color,border-color,color,opacity,box-shadow] duration-(--speed-control-fade) ease-control outline-none select-none focus-visible:ring-1 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 aria-invalid:ring-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5";

const buttonPressedClass =
  "aria-pressed:bg-control-pressed aria-pressed:text-foreground aria-pressed:shadow-control-ring-pressed data-[pressed]:bg-control-pressed data-[pressed]:text-foreground data-[pressed]:shadow-control-ring-pressed";

const buttonRingClass = cx(
  "bg-transparent text-ink-muted shadow-control-ring hover:bg-control-hover hover:text-foreground active:shadow-control-ring-pressed aria-expanded:bg-control-hover aria-expanded:text-foreground aria-expanded:shadow-control-ring-pressed",
  buttonPressedClass,
);

const buttonVariantClasses: Readonly<Record<ButtonVariant, string>> = {
  brand:
    "bg-brand text-white shadow-panel hover:bg-brand-hover active:bg-brand-pressed focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
  default:
    "bg-primary text-primary-foreground shadow-button hover:bg-primary/88 focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
  destructive:
    "hairline border-destructive/35 bg-destructive-tint text-destructive-text hover:bg-destructive/15 focus-visible:border-destructive/50 focus-visible:ring-destructive",
  "destructive-solid":
    "bg-destructive text-white shadow-panel hover:bg-destructive-hover focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
  ghost: cx(
    "text-ink-tertiary hover:bg-control-hover hover:text-foreground aria-expanded:bg-control-hover aria-expanded:text-foreground",
    buttonPressedClass,
  ),
  link: "text-brand-text underline-offset-4 hover:underline",
  outline: buttonRingClass,
  secondary: buttonRingClass,
};

const buttonToolbarSizeClass =
  "h-7 gap-1 rounded-full px-2.5 text-ui-xs font-medium has-[>svg:first-child]:pl-2 [&_svg:not([class*='size-'])]:size-3.5";

const buttonSizeClasses: Readonly<Record<ButtonSize, string>> = {
  "2xs":
    "h-6 gap-1 rounded-full px-2 text-ui-xs font-medium has-[>svg:first-child]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
  default: "h-8 gap-1 rounded-full px-3 text-ui font-medium",
  icon: "size-8 rounded-full font-medium",
  "icon-lg": "size-9.5 rounded-full font-medium",
  "icon-sm": "size-7 rounded-full font-medium",
  "icon-xs": "size-7 rounded-full font-medium",
  inline: "gap-1 rounded-lg px-1 py-0.25 text-ui-xs font-normal",
  lg: "h-9.5 gap-1.5 rounded-full px-4 text-ui font-medium",
  sm: buttonToolbarSizeClass,
  xl: "h-11 gap-1.5 rounded-full px-4.5 text-ui font-medium",
  xs: buttonToolbarSizeClass,
};

const buttonClasses = (
  variant: ButtonVariant = "default",
  size: ButtonSize = "default",
  extra?: string,
  corners: ButtonCorners = "default",
): string =>
  cx(
    buttonBaseClass,
    buttonVariantClasses[variant],
    buttonSizeClasses[size],
    corners === "round" && "rounded-full",
    extra,
  );

export { buttonClasses };
export type { ButtonCorners, ButtonSize, ButtonVariant };
