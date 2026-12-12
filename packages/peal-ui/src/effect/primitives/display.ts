import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { Check, Copy, X } from "lucide";
import type { IconNode } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";

export type StatusTone =
  | "brand"
  | "destructive"
  | "neutral"
  | "success"
  | "unconfirmed"
  | "warning";

const statusDotToneClass: Readonly<Record<StatusTone, string>> = {
  brand: "bg-brand",
  destructive: "bg-destructive",
  neutral: "bg-ink-tertiary",
  success: "bg-success",
  unconfirmed: "bg-unconfirmed",
  warning: "bg-warning",
};

/**
 * Compact semantic 8px status dot (zero decorative color drift); `small` is
 * `6px`, a calendar event's (DESIGN.md, Calendar).
 */
export const uiStatusDot = <Msg>(
  h: Html.H<Msg>,
  tone: StatusTone,
  options: {
    readonly ariaLabel?: string;
    readonly className?: string;
    readonly size?: "default" | "small";
  } = {},
) =>
  h.span
    .attrs({
      ...(options.ariaLabel !== undefined
        ? { "aria-label": options.ariaLabel, role: "img" }
        : { "aria-hidden": "true" }),
      "data-slot": "status-dot",
      "data-tone": tone,
    })
    .class(
      cx(
        "inline-block shrink-0 rounded-full",
        options.size === "small" ? "size-1.5" : "size-2",
        statusDotToneClass[tone],
        options.className,
      ),
    );

/** Dense KPI metric tile with mandatory `tabular-nums` alignment. */
export const uiMetricTile = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly value: string;
    readonly delta?: string;
    readonly tone?: StatusTone;
    readonly caption?: string;
    readonly className?: string;
  },
) =>
  h.div
    .attr("data-slot", "metric-tile")
    .class(
      cx(
        "hairline rounded-card flex flex-col gap-1 bg-surface-2/45 px-4 py-3 shadow-card",
        options.className,
      ),
    )
    .children(
      h.div
        .class("flex items-center justify-between gap-2")
        .children(
          h.span.class("text-xs font-medium text-ink-tertiary").children(options.label),
          options.tone !== undefined && uiStatusDot(h, options.tone),
        ),
      h.div
        .class("flex items-baseline gap-2")
        .children(
          h.span
            .class("font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground")
            .children(options.value),
          options.delta !== undefined &&
            h.span.class("font-mono text-xs tabular-nums text-ink-subtle").children(options.delta),
        ),
      options.caption !== undefined &&
        h.span.class("text-xs text-ink-tertiary").children(options.caption),
    );

/** Two-column inspector property row (`label` + inline editable/read-only `value`). */
export const uiKeyValueRow = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly className?: string;
    readonly children?: View.Input<Msg, R>;
  },
) =>
  h.div
    .attr("data-slot", "key-value-row")
    .class(cx("grid grid-cols-3 items-center gap-2 py-1.5 text-xs", options.className))
    .children(
      h.span.class("truncate font-medium text-ink-tertiary").children(options.label),
      h.div
        .class("col-span-2 flex min-w-0 items-center gap-1.5 text-foreground")
        .children(options.children),
    );

/** Filter chip (`24px` dense height, `6px` radius) with optional remove button. */
export const uiFilterChip = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly value?: string;
    readonly icon?: IconNode;
    readonly tone?: StatusTone;
    readonly onRemove?: Msg;
    readonly removeAriaLabel?: string;
    readonly className?: string;
  },
) =>
  h.span
    .attr("data-slot", "filter-chip")
    .class(
      cx(
        "hairline inline-flex h-6 max-w-full items-center gap-1.5 rounded-md bg-surface-2/65 px-2 text-ui-xs font-medium text-ink-muted",
        options.className,
      ),
    )
    .children(
      options.tone !== undefined && uiStatusDot(h, options.tone, { className: "size-1.5" }),
      options.icon !== undefined && icon(h, options.icon, "size-3 text-ink-tertiary"),
      h.span
        .class(
          options.value === undefined
            ? "max-w-48 truncate text-foreground"
            : "shrink-0 text-ink-tertiary",
        )
        .children(options.label),
      options.value !== undefined &&
        h.span.class("max-w-48 truncate text-foreground").children(options.value),
      options.onRemove !== undefined &&
        Button(h, {
          element: h.button
            .attrs({
              "aria-label": options.removeAriaLabel ?? `Remove ${options.label}`,
              "data-slot": "filter-chip-remove",
              type: "button",
            })
            .class(
              "ml-0.5 inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-tertiary outline-none transition-colors hover:bg-surface-3 hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus",
            ),
          onPress: options.onRemove,
          props: {},
        }).children(icon(h, X, "size-3")),
    );

/**
 * Compact copy-to-clipboard trigger button (caller owns `copied` state &
 * clipboard Command): a `28px` pill with its label, or `28×28` with no label
 * (name it with `ariaLabel`; `copiedLabel` only applies to a labelled one),
 * its icon a check in `--success` once copied. The caller announces the
 * outcome as a toast ("Copied", or the failure), as the label alone isn't
 * announced.
 */
export const uiCopyButton = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly copied: boolean;
    readonly onCopy: Msg;
    readonly label?: string;
    readonly copiedLabel?: string;
    readonly ariaLabel?: string;
    readonly className?: string;
  },
) => {
  // Icon-only exactly when there is no label: a `copiedLabel` alone would
  // leave the button with no name until it is pressed.
  const iconOnly = options.label === undefined;

  return Button(h, {
    element: h.button
      .attrs({
        // A labelled button is named by its label (WCAG 2.5.3, label in name).
        "aria-label":
          options.ariaLabel ?? (iconOnly ? (options.copied ? "Copied" : "Copy") : undefined),
        "data-copied": options.copied ? "" : undefined,
        "data-icon-only": iconOnly ? "" : undefined,
        "data-slot": "copy-button",
        type: "button",
      })
      .class(
        cx(
          "hairline inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-surface-2/65 text-ui-xs font-medium text-ink-muted outline-none transition-[background-color,color] duration-150 hover:bg-surface-3 hover:text-foreground focus-visible:border-brand-focus focus-visible:ring-1 focus-visible:ring-brand-focus",
          iconOnly ? "w-7" : "px-2.5",
          options.className,
        ),
      ),
    onPress: options.onCopy,
    props: {},
  }).children(
    icon(h, options.copied ? Check : Copy, options.copied ? "size-3.5 text-success" : "size-3.5"),
    options.label !== undefined &&
      h.span.children(options.copied ? (options.copiedLabel ?? options.label) : options.label),
  );
};
