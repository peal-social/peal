import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealInputOptions<M> {
  readonly className?: string;
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly hideLabel?: boolean;
  readonly hint?: string;
  readonly id: string;
  readonly label: string;
  readonly onInput: (value: string) => M;
  readonly placeholder?: string;
  readonly type?: "text" | "email" | "url" | "number" | "search" | "datetime-local";
  readonly value: string;
}

/** Calm effectcn-style text input with hairline zinc borders and accessible hint/error states. */
export const PealInput = <M>(h: Html.H<M>, options: PealInputOptions<M>) => {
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

  return h.div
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
      h.input
        .attrs({
          "aria-describedby": describedBy,
          "aria-invalid": hasError ? "true" : undefined,
          "data-slot": "input",
          disabled: options.disabled ? "" : undefined,
          id: options.id,
          name: options.id,
          placeholder: options.placeholder,
          type: options.type ?? "text",
        })
        .class(
          cx(
            "block h-9.5 w-full rounded-md border px-3 text-[13.5px]",
            "placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition-[border-color,box-shadow] duration-150 focus:outline-none focus:ring-2",
            hasError
              ? "border-red-400 focus:border-red-500 focus:ring-red-500/15"
              : "border-zinc-300 focus:border-zinc-500 focus:ring-zinc-900/8 dark:border-zinc-700 dark:focus:border-zinc-500 dark:focus:ring-zinc-400/15",
            options.disabled === true
              ? "bg-zinc-50 text-zinc-500 cursor-not-allowed dark:bg-zinc-900 dark:text-zinc-500"
              : "bg-white text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50",
          ),
        )
        .value(options.value)
        .on("input", ({ value }) => options.onInput(value)),
      hasError &&
        h.p
          .attrs({ id: errorId, role: "alert" })
          .class("text-xs text-red-600 dark:text-red-400")
          .children(options.error),
      hasHint &&
        h.p
          .attr("id", hintId)
          .class("text-xs text-zinc-500 dark:text-zinc-400")
          .children(options.hint),
    );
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

  return h.div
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
      h.textarea
        .attrs({
          "aria-describedby": describedBy,
          "aria-invalid": hasError ? "true" : undefined,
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
            "placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition-[border-color,box-shadow] duration-150 focus:outline-none focus:ring-2",
            hasError
              ? "border-red-400 focus:border-red-500 focus:ring-red-500/15"
              : "border-zinc-300 focus:border-zinc-500 focus:ring-zinc-900/8 dark:border-zinc-700 dark:focus:border-zinc-500 dark:focus:ring-zinc-400/15",
            options.disabled === true
              ? "bg-zinc-50 text-zinc-500 cursor-not-allowed dark:bg-zinc-900 dark:text-zinc-500"
              : "bg-white text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50",
          ),
        )
        .value(options.value)
        .on("input", ({ value }) => options.onInput(value)),
      hasError &&
        h.p
          .attrs({ id: errorId, role: "alert" })
          .class("text-xs text-red-600 dark:text-red-400")
          .children(options.error),
      hasHint &&
        h.p
          .attr("id", hintId)
          .class("text-xs text-zinc-500 dark:text-zinc-400")
          .children(options.hint),
    );
};
