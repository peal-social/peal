import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button, Checkbox, Switch } from "effect/ui/kit";

export type ButtonVariant = "default" | "destructive" | "ghost" | "link" | "outline" | "secondary";

export type ButtonSize = "default" | "icon" | "icon-sm" | "lg" | "sm" | "xs";

const buttonBase =
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-transparent text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 cursor-pointer";

const variantMap: Readonly<Record<ButtonVariant, string>> = {
  default: "bg-primary text-primary-foreground hover:bg-primary/80",
  destructive:
    "bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20",
  ghost: "hover:bg-muted hover:text-foreground aria-expanded:bg-muted",
  link: "text-primary underline-offset-4 hover:underline",
  outline:
    "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted",
  secondary:
    "bg-secondary text-secondary-foreground hover:bg-secondary/80 aria-expanded:bg-secondary",
};

const sizeMap: Readonly<Record<ButtonSize, string>> = {
  default: "h-8 px-2.5",
  icon: "size-8",
  "icon-sm": "size-7 rounded-md",
  lg: "h-9 px-3.5",
  sm: "h-7 rounded-md px-2.5 text-[0.8rem]",
  xs: "h-6 rounded-md px-2 text-xs",
};

export const buttonClasses = (
  variant: ButtonVariant = "default",
  size: ButtonSize = "default",
  extra?: string,
): string => Html.classNames(buttonBase, variantMap[variant], sizeMap[size], extra);

export const uiButton = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly variant?: ButtonVariant;
    readonly size?: ButtonSize;
    readonly className?: string;
    readonly type?: "button" | "reset" | "submit";
    readonly disabled?: boolean;
    readonly focusableWhenDisabled?: boolean;
    readonly onPress?: Msg;
    readonly ariaLabel?: string;
  } = {},
) => {
  const btn = Button(h, {
    onPress: options.onPress,
    props: {
      disabled: options.disabled,
      focusableWhenDisabled: options.focusableWhenDisabled,
      type: options.type ?? "button",
    },
  }).class(buttonClasses(options.variant, options.size, options.className));

  return options.ariaLabel === undefined ? btn : btn.attr("aria-label", options.ariaLabel);
};

export const uiLinkButton = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly href: string;
    readonly variant?: ButtonVariant;
    readonly size?: ButtonSize;
    readonly className?: string;
    readonly ariaLabel?: string;
  },
) => {
  const link = h.a
    .attr("href", options.href)
    .class(buttonClasses(options.variant, options.size, options.className));

  return options.ariaLabel === undefined ? link : link.attr("aria-label", options.ariaLabel);
};

export const inputClasses =
  "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20";

export const textareaClasses =
  "flex min-h-20 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20";

export const selectClasses =
  "h-8 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 py-1 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50";

export const labelClasses =
  "flex items-center gap-2 text-sm leading-none font-medium select-none peer-disabled:cursor-not-allowed peer-disabled:opacity-50";

export type BadgeVariant = "default" | "destructive" | "outline" | "secondary";

const badgeVariants: Readonly<Record<BadgeVariant, string>> = {
  default: "bg-primary text-primary-foreground",
  destructive: "bg-destructive/10 text-destructive",
  outline: "border-border text-foreground",
  secondary: "bg-secondary text-secondary-foreground",
};

export const uiBadge = <Msg>(
  h: Html.H<Msg>,
  text: string,
  variant: BadgeVariant = "secondary",
  className?: string,
) =>
  h.span
    .class(
      Html.classNames(
        "inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 rounded-sm border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        badgeVariants[variant],
        className,
      ),
    )
    .children(text);

export const uiCard = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div.class(
    Html.classNames(
      "flex flex-col gap-4 rounded-xl bg-card p-4 text-sm text-card-foreground ring-1 ring-foreground/10",
      className,
    ),
  );

export const uiAlert = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly variant?: "default" | "destructive";
    readonly title?: string;
    readonly description?: string;
    readonly className?: string;
  },
) =>
  h.div
    .attr("role", "alert")
    .class(
      Html.classNames(
        "rounded-lg border px-3.5 py-3 text-sm",
        options.variant === "destructive"
          ? "border-destructive/30 bg-destructive/5 text-destructive-text"
          : "border-border bg-muted/40 text-foreground",
        options.className,
      ),
    )
    .children(
      options.title !== undefined && h.p.class("font-medium").children(options.title),
      options.description !== undefined &&
        h.p
          .class(options.title === undefined ? "text-current" : "mt-1 text-muted-foreground")
          .children(options.description),
    );

export const uiSeparator = <Msg>(
  h: Html.H<Msg>,
  orientation: "horizontal" | "vertical" = "horizontal",
  className?: string,
) =>
  h.div
    .attrs({
      "aria-orientation": orientation,
      role: "separator",
    })
    .class(
      Html.classNames(
        "shrink-0 bg-border",
        orientation === "horizontal" ? "h-px w-full" : "h-full w-px",
        className,
      ),
    );

export const uiSkeleton = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div.class(Html.classNames("rounded-md bg-shimmer", className));

export const uiSwitch = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly checked: boolean;
    readonly disabled?: boolean;
    readonly id?: string;
    readonly name?: string;
    readonly ariaLabel?: string;
    readonly onToggle: (checked: boolean) => Msg;
  },
) =>
  Switch(h, {
    onToggle: ({ checked }) => options.onToggle(checked),
    props: {
      checked: options.checked,
      disabled: options.disabled,
      name: options.name,
    },
    view: (parts) => {
      const root = parts
        .root(
          h.button.class(
            "relative inline-flex h-[18.4px] w-[32px] shrink-0 items-center rounded-full border border-transparent bg-input transition-all outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-[checked]:bg-primary data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 cursor-pointer",
          ),
        )
        .children(
          parts.thumb(
            h.span.class(
              "pointer-events-none block size-4 rounded-full bg-background ring-0 transition-transform data-[checked]:translate-x-[calc(100%-2px)] data-[unchecked]:translate-x-0",
            ),
          ),
        );

      const withId = options.id === undefined ? root : root.attr("id", options.id);

      return options.ariaLabel === undefined
        ? withId
        : withId.attr("aria-label", options.ariaLabel);
    },
  });

export const uiCheckbox = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly checked: boolean;
    readonly disabled?: boolean;
    readonly id?: string;
    readonly name?: string;
    readonly ariaLabel?: string;
    readonly onToggle: (checked: boolean) => Msg;
  },
) =>
  Checkbox(h, {
    key: options.id ?? options.name ?? "checkbox",
    onEmit: {
      Toggled: ({ checked }) => options.onToggle(checked),
    },
    props: {
      checked: options.checked,
      disabled: options.disabled,
      name: options.name,
    },
    view: (parts) => {
      const root = parts
        .root(
          h.button.class(
            "relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-[checked]:border-primary data-[checked]:bg-primary data-[checked]:text-primary-foreground data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 cursor-pointer",
          ),
        )
        .children(
          parts.indicator(
            h.span.class("grid place-content-center text-current").children(
              h.svg
                .class("size-3")
                .attrs({
                  "aria-hidden": "true",
                  fill: "none",
                  stroke: "currentColor",
                  "stroke-linecap": "round",
                  "stroke-linejoin": "round",
                  "stroke-width": "3",
                  viewBox: "0 0 24 24",
                })
                .children(h.path.attr("d", "M20 6 9 17l-5-5")),
            ),
          ),
        );

      const withId = options.id === undefined ? root : root.attr("id", options.id);

      return options.ariaLabel === undefined
        ? withId
        : withId.attr("aria-label", options.ariaLabel);
    },
  });

export const uiProgress = <Msg>(h: Html.H<Msg>, value: number, max = 100, className?: string) => {
  const pct = Math.max(0, Math.min(100, max > 0 ? (value / max) * 100 : 0));

  return h.div
    .attrs({
      "aria-valuemax": String(max),
      "aria-valuemin": "0",
      "aria-valuenow": String(value),
      role: "progressbar",
    })
    .class(
      Html.classNames("relative h-1.5 w-full overflow-hidden rounded-full bg-muted", className),
    )
    .children(h.div.class("h-full bg-primary transition-all").style({ width: `${String(pct)}%` }));
};

// Settings layout primitives (DESIGN.md, "Settings")
export const uiSettingsPage = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) => h.div.class("mx-auto flex w-full max-w-2xl flex-col gap-8 px-6 py-6").children(...children);

export const uiSettingsGroup = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly description?: string;
    readonly danger?: boolean;
  },
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.section
    .class("flex flex-col gap-3")
    .children(
      h.div
        .class("flex flex-col gap-0.5")
        .children(
          h.h2
            .class(
              Html.classNames(
                "text-sm font-medium",
                options.danger ? "text-destructive-text" : "text-foreground",
              ),
            )
            .children(options.title),
          options.description !== undefined &&
            h.p.class("text-xs text-muted-foreground").children(options.description),
        ),
      ...children,
    );

export const uiSettingsCard = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .class("divide-y divide-border overflow-hidden rounded-xl border border-border bg-card")
    .children(...children);

export const uiSettingsRow = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly description?: string;
    readonly htmlFor?: string;
  },
  control: View.Input<Msg, R>,
) =>
  h.div
    .class(
      "flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4",
    )
    .children(
      h.div
        .class("min-w-0 flex-1")
        .children(
          options.htmlFor === undefined
            ? h.p.class("text-sm font-medium text-foreground").children(options.label)
            : h.label
                .attr("for", options.htmlFor)
                .class("block text-sm font-medium text-foreground")
                .children(options.label),
          options.description !== undefined &&
            h.p.class("mt-0.5 text-xs text-muted-foreground").children(options.description),
        ),
      h.div.class("shrink-0").children(control),
    );

export const uiSettingsCardBody = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) => h.div.class("flex flex-col gap-4 p-4").children(...children);

export const uiListFrame = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .class("divide-y divide-border overflow-hidden rounded-xl border border-border bg-card")
    .children(...children);

export const uiEmptyState = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly description?: string;
    readonly action?: View.Content<Msg, R>;
  },
) =>
  h.div
    .class(
      "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center",
    )
    .children(
      h.p.class("text-sm font-medium text-foreground").children(options.title),
      options.description !== undefined &&
        h.p.class("max-w-sm text-xs text-muted-foreground").children(options.description),
      options.action !== undefined && h.div.class("mt-2").children(options.action),
    );
