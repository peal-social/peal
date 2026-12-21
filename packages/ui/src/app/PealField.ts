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
  readonly step?: string;
  readonly type?: "text" | "email" | "url" | "number" | "search" | "datetime-local" | "password";
  readonly value: string;
}

/** Rounded-xl text input with accessible hint/error wiring. */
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
            : "block text-[13px] font-medium text-gray-700 dark:text-obsidian-200",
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
          step: options.step,
          type: options.type ?? "text",
        })
        .class(
          cx(
            "block h-10 w-full rounded-xl border px-3.5 text-sm shadow-xs",
            "placeholder:text-gray-400 dark:placeholder:text-obsidian-500 transition-[border-color,box-shadow] duration-150 focus:outline-none focus:ring-[3px]",
            hasError
              ? "border-red-400 focus:border-red-500 focus:ring-red-500/20"
              : "border-gray-200 focus:border-blue-400 focus:ring-blue-500/15 dark:border-obsidian-700 dark:focus:border-obsidian-500 dark:focus:ring-obsidian-500/20",
            options.disabled === true
              ? "bg-zinc-50 text-gray-500 cursor-not-allowed dark:bg-obsidian-900 dark:text-obsidian-500"
              : "bg-white text-gray-950 dark:bg-obsidian-800 dark:text-white",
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
          .class("text-xs text-gray-500 dark:text-obsidian-400")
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

/** Rounded-xl multi-line textarea for post drafts and review feedback. */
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
            : "block text-[13px] font-medium text-gray-700 dark:text-obsidian-200",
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
            "block w-full resize-y rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed shadow-xs",
            "placeholder:text-gray-400 dark:placeholder:text-obsidian-500 transition-[border-color,box-shadow] duration-150 focus:outline-none focus:ring-[3px]",
            hasError
              ? "border-red-400 focus:border-red-500 focus:ring-red-500/20"
              : "border-gray-200 focus:border-blue-400 focus:ring-blue-500/15 dark:border-obsidian-700 dark:focus:border-obsidian-500 dark:focus:ring-obsidian-500/20",
            options.disabled === true
              ? "bg-zinc-50 text-gray-500 cursor-not-allowed dark:bg-obsidian-900 dark:text-obsidian-500"
              : "bg-white text-gray-950 dark:bg-obsidian-800 dark:text-white",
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
          .class("text-xs text-gray-500 dark:text-obsidian-400")
          .children(options.hint),
    );
};
