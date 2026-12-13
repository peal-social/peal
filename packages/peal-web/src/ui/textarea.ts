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

export const Textarea = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly element?: TextareaBuilder<Msg, R> | undefined;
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
  const base = (options.element ?? h.textarea)
    .attrs(
      definedAttrs({
        name: options.name,
        placeholder: options.placeholder,
        rows: options.rows === undefined ? undefined : String(options.rows),
        disabled: options.disabled === true ? "" : undefined,
        "aria-invalid": options.invalid === true ? "true" : undefined,
        "aria-label": options.label,
      }),
    )
    .class(cn(fieldControlClass, "min-h-[84px] resize-y py-2 leading-relaxed", options.class));

  const withValue = options.value === undefined ? base : base.prop("value", options.value);
  const { onUpdate } = options;
  return onUpdate === undefined
    ? withValue
    : withValue.on("input", (event) => onUpdate({ value: event.value }));
};
