import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";
import { definedAttrs, fieldControlClass } from "#ui/surface";

type TextareaBuilder<Msg, R = never> = Html.VoidElement<
  Msg,
  R,
  Html.EventsOf<"textarea">,
  HTMLTextAreaElement,
  "textarea"
>;

const embeddedClass =
  "block w-full min-w-0 min-h-[112px] resize-y border-0 bg-transparent px-2.5 py-2 " +
  "text-[13px] leading-relaxed text-ink-primary placeholder:text-ink-tertiary outline-none " +
  "disabled:cursor-not-allowed disabled:opacity-50 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50";

export type TextareaVariant = "default" | "embedded";

export const Textarea = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly element?: TextareaBuilder<Msg, R> | undefined;
    readonly variant?: TextareaVariant | undefined;
    readonly value?: string | undefined;
    readonly name?: string | undefined;
    readonly placeholder?: string | undefined;
    readonly rows?: number | undefined;
    readonly disabled?: boolean | undefined;
    readonly invalid?: boolean | undefined;
    readonly label?: string | undefined;
    readonly class?: string | undefined;
    readonly onUpdate?: ((event: { readonly value: string }) => Msg) | undefined;
  } = {},
) => {
  const { onUpdate } = options;
  return (options.element ?? h.textarea)
    .attrs(
      definedAttrs({
        name: options.name,
        placeholder: options.placeholder,
        rows: options.rows === undefined ? undefined : String(options.rows),
        "aria-invalid": options.invalid === true ? "true" : undefined,
        "aria-label": options.label,
      }),
    )
    .class(
      options.variant === "embedded"
        ? cn(embeddedClass, options.class)
        : cn(fieldControlClass, "min-h-[84px] resize-y py-2 leading-relaxed", options.class),
    )
    .forward((node) => {
      const isDisabled = options.disabled === true || node.elementAttrs["disabled"] !== undefined;
      const gated = node.attrs(
        definedAttrs({
          disabled: isDisabled ? "" : undefined,
          "data-disabled": isDisabled ? "" : undefined,
        }),
      );
      const withValue = options.value === undefined ? gated : gated.prop("value", options.value);
      return !isDisabled && onUpdate !== undefined
        ? withValue.on("input", (event) => onUpdate({ value: event.value }))
        : withValue;
    });
};
