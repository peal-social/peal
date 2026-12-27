import * as Array from "effect/Array";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { pealFieldLabel } from "./PealFieldLabel.ts";

export interface PealInputOptions<M> {
  readonly ariaDescribedBy?: string;
  readonly autoCapitalize?: string;
  readonly autocomplete?: string;
  readonly className?: string;
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly hideLabel?: boolean;
  readonly hint?: string;
  readonly id: string;
  readonly label: string;
  readonly max?: string;
  readonly maxLength?: number;
  readonly min?: string;
  readonly onInput: (value: string) => M;
  readonly pattern?: string;
  readonly placeholder?: string;
  readonly spellCheck?: boolean;
  readonly step?: string;
  readonly type?: "text" | "email" | "url" | "number" | "search" | "datetime-local" | "password";
  readonly value: string;
}

const joinDescribedBy = (
  primary: string | undefined,
  extra: string | undefined,
): string | undefined => {
  const parts = [primary, extra].filter(
    (part): part is string => part !== undefined && part.trim().length > 0,
  );
  return Array.match(parts, { onEmpty: () => undefined, onNonEmpty: () => parts.join(" ") });
};

interface FieldFeedback {
  readonly describedBy: string | undefined;
  readonly error: string | undefined;
  readonly errorId: string;
  readonly hasError: boolean;
  readonly hint: string | undefined;
  readonly hintId: string;
}

/** @internal Shared error/hint state and `aria-describedby` resolution for form fields. */
export const resolveFieldFeedback = (options: {
  readonly ariaDescribedBy?: string | undefined;
  readonly error?: string | null | undefined;
  readonly hint?: string | undefined;
  readonly id: string;
}): FieldFeedback => {
  const error =
    options.error !== undefined && options.error !== null && options.error.trim().length > 0
      ? options.error
      : undefined;
  const hint =
    error === undefined && options.hint !== undefined && options.hint.trim().length > 0
      ? options.hint
      : undefined;
  const errorId = `${options.id}-error`;
  const hintId = `${options.id}-hint`;
  let primaryDescribedBy: string | undefined;
  if (error !== undefined) {
    primaryDescribedBy = errorId;
  } else if (hint !== undefined) {
    primaryDescribedBy = hintId;
  }

  return {
    describedBy: joinDescribedBy(primaryDescribedBy, options.ariaDescribedBy),
    error,
    errorId,
    hasError: error !== undefined,
    hint,
    hintId,
  };
};

/** @internal Shared error/hint helper paragraph rendering for form fields. */
export const renderFieldFeedback = <M>(
  h: Html.H<M>,
  feedback: FieldFeedback,
  hintTone: "danger" | "neutral" = "neutral",
) => {
  if (feedback.error !== undefined) {
    return h.p
      .attrs({ id: feedback.errorId, role: "alert" })
      .class("text-xs text-red-600 dark:text-red-400")
      .children(feedback.error);
  }

  if (feedback.hint !== undefined) {
    return h.p
      .attr("id", feedback.hintId)
      .class(
        hintTone === "danger"
          ? "text-xs text-red-600 dark:text-red-400"
          : "text-xs text-gray-500 dark:text-obsidian-400",
      )
      .children(feedback.hint);
  }

  return false;
};

/** Rounded-xl text input with accessible hint/error wiring. */
export const pealInput = <M>(h: Html.H<M>, options: PealInputOptions<M>) => {
  const feedback = resolveFieldFeedback(options);

  return h.div
    .key(options.id)
    .class(cx("space-y-2", options.className))
    .children(
      pealFieldLabel(h, options),
      h.input
        .attrs({
          "aria-describedby": feedback.describedBy,
          "aria-invalid": feedback.hasError ? "true" : undefined,
          autocapitalize: options.autoCapitalize,
          autocomplete: options.autocomplete,
          "data-slot": "input",
          disabled: options.disabled ? "" : undefined,
          id: options.id,
          max: options.max,
          maxlength: options.maxLength !== undefined ? String(options.maxLength) : undefined,
          min: options.min,
          name: options.id,
          pattern: options.pattern,
          placeholder: options.placeholder,
          spellcheck: options.spellCheck !== undefined ? String(options.spellCheck) : undefined,
          step: options.step,
          type: options.type ?? "text",
        })
        .class(
          cx(
            "block h-10 w-full rounded-xl border px-3 text-sm shadow-xs",
            "placeholder:text-gray-500 dark:placeholder:text-obsidian-400 transition-[border-color,box-shadow] duration-150 focus:outline-none focus:ring-[3px]",
            feedback.hasError
              ? "border-red-400 focus:border-red-500 focus:ring-red-500/20"
              : "border-gray-200 focus:border-blue-400 focus:ring-blue-500/15 dark:border-obsidian-700 dark:focus:border-blue-400 dark:focus:ring-blue-400/20",
            options.disabled === true
              ? "bg-gray-50 text-gray-500 cursor-not-allowed dark:bg-obsidian-900 dark:text-obsidian-400"
              : "bg-white text-gray-950 dark:bg-obsidian-800 dark:text-white",
          ),
        )
        .value(options.value)
        .on("input", ({ value }) => options.onInput(value)),
      renderFieldFeedback(h, feedback),
    );
};

export interface PealTextareaOptions<M> {
  /** Takes focus when the dialog around it opens. */
  readonly autofocus?: boolean;
  readonly className?: string;
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly hideLabel?: boolean;
  readonly hint?: string;
  /** "danger" turns the hint red, for a character count over its limit. */
  readonly hintTone?: "danger" | "neutral";
  readonly id: string;
  readonly label: string;
  readonly maxLength?: number;
  readonly onInput: (value: string) => M;
  readonly placeholder?: string;
  readonly rows?: number;
  readonly value: string;
}

/** Rounded-xl multi-line textarea for post drafts and review feedback. */
export const pealTextarea = <M>(h: Html.H<M>, options: PealTextareaOptions<M>) => {
  const feedback = resolveFieldFeedback(options);

  return h.div
    .key(options.id)
    .class(cx("space-y-2", options.className))
    .children(
      pealFieldLabel(h, options),
      h.textarea
        .attrs({
          "aria-describedby": feedback.describedBy,
          "aria-invalid": feedback.hasError ? "true" : undefined,
          autofocus: options.autofocus === true ? "" : undefined,
          "data-slot": "textarea",
          disabled: options.disabled ? "" : undefined,
          id: options.id,
          maxlength: options.maxLength !== undefined ? String(options.maxLength) : undefined,
          name: options.id,
          placeholder: options.placeholder,
          rows: String(options.rows ?? 4),
        })
        .class(
          cx(
            "block w-full resize-y rounded-xl border px-3 py-2 text-sm leading-relaxed shadow-xs",
            "placeholder:text-gray-500 dark:placeholder:text-obsidian-400 transition-[border-color,box-shadow] duration-150 focus:outline-none focus:ring-[3px]",
            feedback.hasError
              ? "border-red-400 focus:border-red-500 focus:ring-red-500/20"
              : "border-gray-200 focus:border-blue-400 focus:ring-blue-500/15 dark:border-obsidian-700 dark:focus:border-blue-400 dark:focus:ring-blue-400/20",
            options.disabled === true
              ? "bg-gray-50 text-gray-500 cursor-not-allowed dark:bg-obsidian-900 dark:text-obsidian-400"
              : "bg-white text-gray-950 dark:bg-obsidian-800 dark:text-white",
          ),
        )
        .value(options.value)
        .on("input", ({ value }) => options.onInput(value)),
      renderFieldFeedback(h, feedback, options.hintTone),
    );
};
