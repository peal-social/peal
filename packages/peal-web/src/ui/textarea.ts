import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";
import { fieldControlClass } from "#ui/surface";

export const Textarea = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly value?: string | undefined;
    readonly placeholder?: string | undefined;
    readonly rows?: number | undefined;
    readonly disabled?: boolean | undefined;
    readonly invalid?: boolean | undefined;
    readonly label?: string | undefined;
    readonly class?: string | undefined;
  } = {},
) =>
  h.textarea
    .attrs({
      placeholder: options.placeholder,
      rows: options.rows === undefined ? undefined : String(options.rows),
      disabled: options.disabled === true ? "" : undefined,
      "aria-invalid": options.invalid === true ? "true" : undefined,
      "aria-label": options.label,
    })
    .prop("value", options.value ?? "")
    .class(cn(fieldControlClass, "min-h-[84px] resize-y py-2 leading-relaxed", options.class));
