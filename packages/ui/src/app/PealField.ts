import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { PealCopyButton } from "./PealCopyButton.ts";
import { PealIcon, pealIcons } from "./PealIcon.ts";

interface PealFieldShellOptions {
  readonly className?: string;
  readonly error?: string | null;
  readonly hideLabel?: boolean;
  readonly hint?: string;
  readonly id: string;
  readonly label: string;
}

interface ResolvedFieldMeta {
  readonly describedBy: string | undefined;
  readonly errorId: string;
  readonly hasError: boolean;
  readonly hasHint: boolean;
  readonly hintId: string;
}

const resolveFieldMeta = (options: PealFieldShellOptions): ResolvedFieldMeta => {
  const hasError =
    options.error !== undefined && options.error !== null && options.error.trim().length > 0;
  const hasHint = !hasError && options.hint !== undefined && options.hint.trim().length > 0;
  const errorId = `${options.id}-error`;
  const hintId = `${options.id}-hint`;
  let describedBy: string | undefined;

  if (hasError) {
    describedBy = errorId;
  } else if (hasHint) {
    describedBy = hintId;
  }

  return { describedBy, errorId, hasError, hasHint, hintId };
};

const fieldBorderAndSurface = (hasError: boolean, disabled: boolean): string =>
  cx(
    "placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition-[border-color,box-shadow] duration-150 focus:outline-none focus:ring-2",
    hasError
      ? "border-red-400 focus:border-red-500 focus:ring-red-500/15"
      : "border-zinc-300 focus:border-zinc-500 focus:ring-zinc-900/8 dark:border-zinc-700 dark:focus:border-zinc-500 dark:focus:ring-zinc-400/15",
    disabled
      ? "bg-zinc-50 text-zinc-500 cursor-not-allowed dark:bg-zinc-900 dark:text-zinc-500"
      : "bg-white text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50",
  );

const renderFieldShell = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: PealFieldShellOptions,
  meta: ResolvedFieldMeta,
  control: C,
) =>
  h.div
    .key(options.id)
    .class(cx("space-y-1.5", options.className))
    .children(
      h.label
        .attr("for", options.id)
        .class(
          options.hideLabel === true
            ? "sr-only"
            : "block text-[13px] font-medium text-zinc-700 dark:text-zinc-300",
        )
        .children(options.label),
      ...control,
      meta.hasError &&
        h.p
          .attrs({ id: meta.errorId, role: "alert" })
          .class("text-xs text-red-600 dark:text-red-400")
          .children(options.error),
      meta.hasHint &&
        h.p
          .attr("id", meta.hintId)
          .class("text-xs text-zinc-500 dark:text-zinc-400")
          .children(options.hint),
    );

export interface PealInputOptions<M> {
  readonly autocomplete?: string;
  readonly className?: string;
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly hideLabel?: boolean;
  readonly hint?: string;
  readonly id: string;
  readonly inputClassName?: string;
  readonly inputMode?: "text" | "numeric" | "email" | "url" | "decimal";
  readonly label: string;
  readonly monospace?: boolean;
  readonly onInput: (value: string) => M;
  readonly placeholder?: string;
  readonly prefix?: string;
  readonly type?: "text" | "email" | "url" | "number" | "search" | "datetime-local" | "password";
  readonly value: string;
}

/** Calm effectcn-style text input with hairline zinc borders, optional prefix group, and accessible hint/error states. */
export const PealInput = <M>(h: Html.H<M>, options: PealInputOptions<M>) => {
  const meta = resolveFieldMeta(options);
  const inputAttrs = {
    "aria-describedby": meta.describedBy,
    "aria-invalid": meta.hasError ? ("true" as const) : undefined,
    autocomplete: options.autocomplete,
    "data-slot": "input",
    disabled: options.disabled ? "" : undefined,
    id: options.id,
    inputmode: options.inputMode,
    name: options.id,
    placeholder: options.placeholder,
    type: options.type ?? "text",
  };

  const control =
    options.prefix !== undefined
      ? h.div
          .class(
            cx(
              "flex min-h-9.5 overflow-hidden rounded-md border bg-background transition-[border-color,box-shadow] duration-150 focus-within:ring-2",
              meta.hasError
                ? "border-red-400 focus-within:border-red-500 focus-within:ring-red-500/15"
                : "border-zinc-300 focus-within:border-zinc-500 focus-within:ring-zinc-900/8 dark:border-zinc-700 dark:focus-within:border-zinc-500 dark:focus-within:ring-zinc-400/15",
            ),
          )
          .children(
            h.span
              .class(
                "inline-flex shrink-0 items-center border-r border-border bg-sidebar px-3 font-mono text-xs text-muted-foreground select-none",
              )
              .children(options.prefix),
            h.input
              .attrs(inputAttrs)
              .class(
                cx(
                  "min-w-0 flex-1 bg-transparent px-3 font-mono text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none",
                  options.inputClassName,
                ),
              )
              .value(options.value)
              .on("input", ({ value }) => options.onInput(value)),
          )
      : h.input
          .attrs(inputAttrs)
          .class(
            cx(
              "block h-9.5 w-full rounded-md border px-3 text-[13.5px]",
              options.monospace === true && "font-mono text-[13px]",
              fieldBorderAndSurface(meta.hasError, options.disabled === true),
              options.inputClassName,
            ),
          )
          .value(options.value)
          .on("input", ({ value }) => options.onInput(value));

  return renderFieldShell(h, options, meta, [control]);
};

export interface PealTextareaOptions<M> {
  readonly className?: string;
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly hideLabel?: boolean;
  readonly hint?: string;
  readonly id: string;
  readonly label: string;
  readonly onInput: (value: string) => M;
  readonly placeholder?: string;
  readonly rows?: number;
  readonly value: string;
}

/** Calm effectcn-style multi-line textarea for post drafts and review feedback. */
export const PealTextarea = <M>(h: Html.H<M>, options: PealTextareaOptions<M>) => {
  const meta = resolveFieldMeta(options);

  return renderFieldShell(h, options, meta, [
    h.textarea
      .attrs({
        "aria-describedby": meta.describedBy,
        "aria-invalid": meta.hasError ? "true" : undefined,
        "data-slot": "textarea",
        disabled: options.disabled ? "" : undefined,
        id: options.id,
        name: options.id,
        placeholder: options.placeholder,
        rows: String(options.rows ?? 4),
      })
      .class(
        cx(
          "block w-full resize-y rounded-md border px-3 py-2 text-[13.5px] leading-relaxed",
          fieldBorderAndSurface(meta.hasError, options.disabled === true),
        ),
      )
      .value(options.value)
      .on("input", ({ value }) => options.onInput(value)),
  ]);
};

export interface PealSelectOption {
  readonly label: string;
  readonly value: string;
}

export interface PealSelectOptions<M> {
  readonly className?: string;
  readonly compact?: boolean;
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly hideLabel?: boolean;
  readonly hint?: string;
  readonly id: string;
  readonly label: string;
  readonly onChange: (value: string) => M;
  readonly options: readonly PealSelectOption[];
  readonly title?: string;
  readonly value: string;
}

/** Calm effectcn-style native select with accessible label, custom chevron, and touch sizing. */
export const PealSelect = <M>(h: Html.H<M>, options: PealSelectOptions<M>) => {
  const meta = resolveFieldMeta(options);
  const compact = options.compact === true;

  return renderFieldShell(h, options, meta, [
    h.div.class(compact ? "relative inline-flex items-center" : "relative").children(
      h.select
        .attrs({
          "aria-describedby": meta.describedBy,
          "aria-invalid": meta.hasError ? "true" : undefined,
          "data-slot": "select",
          disabled: options.disabled ? "" : undefined,
          id: options.id,
          name: options.id,
          title: options.title,
        })
        .class(
          cx(
            "appearance-none rounded-md border transition-colors focus:outline-none focus:ring-2",
            compact
              ? "h-8 pr-7 pl-2.5 text-xs font-medium"
              : "h-9.5 w-full pr-8 pl-3 text-[13.5px]",
            meta.hasError
              ? "border-red-400 focus:border-red-500 focus:ring-red-500/15"
              : "border-zinc-300 focus:border-zinc-500 focus:ring-zinc-900/8 dark:border-zinc-700 dark:focus:border-zinc-500 dark:focus:ring-zinc-400/15",
            options.disabled === true
              ? "bg-zinc-50 text-zinc-500 cursor-not-allowed opacity-60 dark:bg-zinc-900"
              : "bg-background text-foreground cursor-pointer hover:border-zinc-400 dark:hover:border-zinc-600",
          ),
        )
        .value(options.value)
        .on("change", ({ value }) => options.onChange(value))
        .children(
          options.options.map((opt) =>
            h.option
              .key(`${options.id}-${opt.value}`)
              .attr("value", opt.value)
              .class("bg-card text-foreground")
              .children(opt.label),
          ),
        ),
      PealIcon(
        h,
        pealIcons.chevronDown,
        "pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground",
      ),
    ),
  ]);
};

export interface PealCopyFieldOptions<M> {
  readonly className?: string;
  readonly copied: boolean;
  readonly copyAriaLabel?: string;
  readonly copyLabel?: string;
  readonly disabled?: boolean;
  readonly hideLabel?: boolean;
  readonly hint?: string;
  readonly id: string;
  readonly inputClassName?: string;
  readonly label: string;
  readonly onCopy: M;
  readonly value: string;
}

/** Read-only monospace input paired with a `PealCopyButton` for IDs, URLs, tokens, and secrets. */
export const PealCopyField = <M>(h: Html.H<M>, options: PealCopyFieldOptions<M>) => {
  const meta = resolveFieldMeta(options);

  return renderFieldShell(h, options, meta, [
    h.div
      .class(
        "flex min-h-9.5 items-center gap-1.5 rounded-md border border-border bg-sidebar/60 py-1 pr-1 pl-3 transition-[border-color,box-shadow] duration-150 focus-within:border-zinc-400 focus-within:ring-2 focus-within:ring-zinc-900/8 dark:focus-within:border-zinc-600 dark:focus-within:ring-zinc-400/15",
      )
      .children(
        h.input
          .attrs({
            "aria-describedby": meta.describedBy,
            "data-slot": "input",
            id: options.id,
            name: options.id,
            readonly: "",
            type: "text",
          })
          .class(
            cx(
              "min-w-0 flex-1 bg-transparent font-mono text-xs text-muted-foreground focus:outline-none",
              options.inputClassName,
            ),
          )
          .value(options.value),
        options.disabled !== true &&
          PealCopyButton(h, {
            ariaLabel: options.copyAriaLabel ?? `Copy ${options.label}`,
            copied: options.copied,
            ...(options.copyLabel !== undefined ? { label: options.copyLabel } : {}),
            onCopy: options.onCopy,
          }),
      ),
  ]);
};
