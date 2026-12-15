import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealInputOptions<M> {
  readonly className?: string;
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly hint?: string;
  readonly id: string;
  readonly label: string;
  readonly onInput: (value: string) => M;
  readonly placeholder?: string;
  readonly type?: "text" | "email" | "url" | "number" | "search" | "datetime-local";
  readonly value: string;
}

/** Labelled single-line text input with Peal blue focus ring and accessible hint/error text. */
export const PealInput = <M>(h: Html.H<M>, options: PealInputOptions<M>) => {
  const hasError = options.error !== undefined && options.error !== null;

  return h.div.class(cx("space-y-1.5", options.className)).children(
    h.label
      .attr("for", options.id)
      .class("block text-xs font-medium text-neutral-800")
      .children(options.label),
    h.input
      .attrs({
        "aria-invalid": hasError ? "true" : undefined,
        disabled: options.disabled ? "" : undefined,
        id: options.id,
        placeholder: options.placeholder,
        type: options.type ?? "text",
      })
      .class(
        cx(
          "block w-full rounded-lg border bg-white px-3 py-2 text-sm text-neutral-950",
          "placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-offset-0",
          hasError
            ? "border-red-400 focus:border-red-500 focus:ring-red-200"
            : "border-neutral-200 focus:border-[#415eee] focus:ring-[#dbe2fd]",
          options.disabled && "bg-neutral-50 text-neutral-500 cursor-not-allowed",
        ),
      )
      .value(options.value)
      .on("input", ({ value }) => options.onInput(value)),
    hasError && h.p.attr("role", "alert").class("text-xs text-red-600").children(options.error),
    !hasError &&
      options.hint !== undefined &&
      h.p.class("text-xs text-neutral-500").children(options.hint),
  );
};

export interface PealTextareaOptions<M> {
  readonly className?: string;
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly hint?: string;
  readonly id: string;
  readonly label: string;
  readonly onInput: (value: string) => M;
  readonly placeholder?: string;
  readonly rows?: number;
  readonly value: string;
}

/** Labelled multi-line textarea (void tag in Effect UI `Html`) for post drafts and review notes. */
export const PealTextarea = <M>(h: Html.H<M>, options: PealTextareaOptions<M>) => {
  const hasError = options.error !== undefined && options.error !== null;

  return h.div.class(cx("space-y-1.5", options.className)).children(
    h.label
      .attr("for", options.id)
      .class("block text-xs font-medium text-neutral-800")
      .children(options.label),
    h.textarea
      .attrs({
        "aria-invalid": hasError ? "true" : undefined,
        disabled: options.disabled ? "" : undefined,
        id: options.id,
        placeholder: options.placeholder,
        rows: String(options.rows ?? 4),
      })
      .class(
        cx(
          "block w-full resize-y rounded-lg border bg-white px-3 py-2.5 text-sm leading-relaxed text-neutral-950",
          "placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-offset-0",
          hasError
            ? "border-red-400 focus:border-red-500 focus:ring-red-200"
            : "border-neutral-200 focus:border-[#415eee] focus:ring-[#dbe2fd]",
          options.disabled && "bg-neutral-50 text-neutral-500 cursor-not-allowed",
        ),
      )
      .value(options.value)
      .on("input", ({ value }) => options.onInput(value)),
    hasError && h.p.attr("role", "alert").class("text-xs text-red-600").children(options.error),
    !hasError &&
      options.hint !== undefined &&
      h.p.class("text-xs text-neutral-500").children(options.hint),
  );
};
