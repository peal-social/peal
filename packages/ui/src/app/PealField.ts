import * as Array from "effect/Array";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { pealFieldLabel } from "./PealFieldLabel.ts";

type PealFieldHintTone = "danger" | "warning" | "neutral";

const hintToneClasses: Readonly<Record<PealFieldHintTone, string>> = {
  danger: "text-ui-fg-error",
  neutral: "text-ui-fg-subtle",
  warning: "text-ui-tag-orange-text",
};

export interface PealInputOptions<M> {
  readonly ariaDescribedBy?: string;
  readonly autoCapitalize?: string;
  readonly autocomplete?: string;
  readonly className?: string;
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly hideLabel?: boolean;
  readonly hint?: string;
  readonly hintTone?: PealFieldHintTone;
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
  hintTone: PealFieldHintTone = "neutral",
) => {
  if (feedback.error !== undefined) {
    return h.p
      .attrs({ id: feedback.errorId, role: "alert" })
      .class("txt-xsmall text-ui-fg-error")
      .children(feedback.error);
  }

  if (feedback.hint !== undefined) {
    return h.p
      .attr("id", feedback.hintId)
      .class(cx("txt-xsmall", hintToneClasses[hintTone]))
      .children(feedback.hint);
  }

  return false;
};

/** Compact text input with Medusa UI tokens and accessible hint/error wiring. */
export const pealInput = <M>(h: Html.H<M>, options: PealInputOptions<M>) => {
  const feedback = resolveFieldFeedback(options);

  return h.div
    .key(options.id)
    .class(cx("space-y-1.5", options.className))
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
            "w-full appearance-none rounded-md h-8 py-1.5 px-2.5 txt-compact-small caret-ui-fg-base transition-fg outline-hidden placeholder:text-ui-fg-muted",
            feedback.hasError
              ? "shadow-borders-error focus-visible:shadow-borders-error focus:shadow-borders-error"
              : "shadow-borders-base focus-visible:shadow-borders-interactive-with-active focus:shadow-borders-interactive-with-active",
            options.disabled === true
              ? "bg-ui-bg-disabled text-ui-fg-disabled placeholder:text-ui-fg-disabled cursor-not-allowed"
              : "bg-ui-bg-field hover:bg-ui-bg-field-hover text-ui-fg-base",
          ),
        )
        .value(options.value)
        .on("input", ({ value }) => options.onInput(value)),
      renderFieldFeedback(h, feedback, options.hintTone),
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
  readonly hintTone?: PealFieldHintTone;
  readonly id: string;
  readonly label: string;
  readonly maxLength?: number;
  readonly onInput: (value: string) => M;
  readonly placeholder?: string;
  readonly rows?: number;
  readonly value: string;
}

/** Multi-line textarea with Medusa UI tokens for post drafts and review feedback. */
export const pealTextarea = <M>(h: Html.H<M>, options: PealTextareaOptions<M>) => {
  const feedback = resolveFieldFeedback(options);

  return h.div
    .key(options.id)
    .class(cx("space-y-1.5", options.className))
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
            "w-full appearance-none resize-y rounded-md min-h-[72px] px-2.5 py-2 txt-small caret-ui-fg-base transition-fg outline-hidden placeholder:text-ui-fg-muted",
            feedback.hasError
              ? "shadow-borders-error focus-visible:shadow-borders-error focus:shadow-borders-error"
              : "shadow-borders-base focus-visible:shadow-borders-interactive-with-active focus:shadow-borders-interactive-with-active",
            options.disabled === true
              ? "bg-ui-bg-disabled text-ui-fg-disabled placeholder:text-ui-fg-disabled cursor-not-allowed"
              : "bg-ui-bg-field hover:bg-ui-bg-field-hover text-ui-fg-base",
          ),
        )
        .value(options.value)
        .on("input", ({ value }) => options.onInput(value)),
      renderFieldFeedback(h, feedback, options.hintTone),
    );
};
