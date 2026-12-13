import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Combobox, type InputElement, makeCombobox, makeComboboxFilter } from "effect/ui/kit";
import { Check, ChevronDown, X } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import {
  definedAttrs,
  fieldControlClass,
  optionItemClass,
  overlayPopupClass,
  overlayPositionerClass,
} from "#ui/surface";

export { Combobox, makeCombobox, makeComboboxFilter };

export type ComboboxParts = Component.Headless.Parts<typeof Combobox>;

interface ClassOption {
  readonly class?: string | undefined;
}

type InputBuilder<Msg, R = never> = InputElement<Msg, R>;

type ButtonBuilder<Msg, R = never> = Html.Element<
  Msg,
  R,
  Html.EventsOf<"button">,
  HTMLButtonElement,
  "button"
>;

export const ComboboxInputGroup = <Msg>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption = {},
) => combobox.inputGroup(h.div.class(cn("relative flex w-full items-center", options.class)));

/** Right-aligned inline slot holding `ComboboxClear` and/or `ComboboxTrigger` without overlap. */
export const ComboboxActions = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("absolute right-1 flex items-center gap-0.5", options.class));

export const ComboboxInput = <Msg, R = never>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption & {
    readonly element?: InputBuilder<Msg, R> | undefined;
    readonly placeholder?: string | undefined;
    readonly label?: string | undefined;
  } = {},
) =>
  combobox.input(
    (options.element ?? h.input)
      .attrs(
        definedAttrs({
          placeholder: options.placeholder,
          "aria-label": options.label,
        }),
      )
      .class(cn(fieldControlClass, "h-8 pr-14", options.class)),
  );

export const ComboboxTrigger = <Msg, R = never>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption & {
    readonly element?: ButtonBuilder<Msg, R> | undefined;
    readonly label?: string | undefined;
    readonly variant?: "icon" | "button" | undefined;
  } = {},
) => {
  if (options.variant === "button") {
    return combobox.trigger(
      (options.element ?? h.button)
        .attrs(definedAttrs({ "aria-label": options.label }))
        .class(
          cn(
            "peal-motion-interactive flex h-8 w-full cursor-pointer items-center justify-between gap-2 " +
              "rounded-control border border-control bg-canvas px-2.5 text-[13px] text-ink-primary " +
              "hover:bg-surface-subtle data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
            options.class,
          ),
        ),
    );
  }

  return combobox
    .trigger(
      (options.element ?? h.button)
        .attrs(definedAttrs({ "aria-label": options.label }))
        .class(
          cn(
            "peal-motion-interactive inline-flex size-6 cursor-pointer items-center justify-center " +
              "rounded-control text-ink-tertiary hover:bg-surface-active hover:text-ink-primary " +
              "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
            options.class,
          ),
        ),
    )
    .children(
      combobox
        .icon(h.span.class("inline-flex"))
        .children(icon(h, ChevronDown, { class: "size-3.5" })),
    );
};

export const ComboboxClear = <Msg>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption & {
    readonly label?: string | undefined;
    readonly keepMounted?: boolean | undefined;
  } = {},
) =>
  combobox
    .clear({
      keepMounted: options.keepMounted,
      element: h.button
        .attrs(definedAttrs({ "aria-label": options.label }))
        .class(
          cn(
            "peal-motion-interactive inline-flex size-5 cursor-pointer items-center justify-center " +
              "rounded-full text-ink-tertiary hover:bg-surface-active hover:text-ink-primary",
            options.class,
          ),
        ),
    })
    ?.children(icon(h, X, { class: "size-3" }));

export const ComboboxChips = <Msg>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption = {},
) =>
  combobox.chips(
    h.div.class(
      cn(
        "flex min-h-8 flex-wrap items-center gap-1 rounded-control border border-control " +
          "bg-canvas px-1.5 py-1 text-[13px] " +
          "focus-within:border-brand focus-within:ring-2 focus-within:ring-[var(--peal-focus-ring)]",
        options.class,
      ),
    ),
  );

export const ComboboxChip = <Msg>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption & {
    readonly value: string;
    readonly label: string;
    readonly removeLabel?: string | undefined;
  },
) =>
  combobox
    .chip({
      value: options.value,
      element: h.div
        .key(options.value)
        .class(
          cn(
            "inline-flex h-5 items-center gap-1 rounded-full bg-surface-active px-2 text-[11px] " +
              "font-medium text-ink-primary",
            options.class,
          ),
        ),
    })
    .children(
      h.span.class("max-w-[160px] truncate").children(options.label),
      combobox
        .chipRemove({
          value: options.value,
          element: h.button
            .attrs(definedAttrs({ "aria-label": options.removeLabel }))
            .class(
              "peal-motion-interactive -mr-0.5 inline-flex size-3.5 cursor-pointer items-center justify-center " +
                "rounded-full text-ink-tertiary hover:bg-surface-overlay-active hover:text-ink-primary",
            ),
        })
        .children(icon(h, X, { class: "size-2.5" })),
    );

export const ComboboxPositioner = <Msg>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption = {},
) => combobox.positioner(h.div.class(cn(overlayPositionerClass, options.class)));

export const ComboboxPopup = <Msg>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption = {},
) =>
  combobox.popup(
    h.div.class(
      cn(
        overlayPopupClass,
        "max-h-[var(--available-height)] min-w-[max(180px,var(--anchor-width))] overflow-y-auto p-1",
        options.class,
      ),
    ),
  );

export const ComboboxList = <Msg>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption = {},
) => combobox.list(h.div.class(cn("flex flex-col gap-0.5 outline-none", options.class)));

export const ComboboxItem = <Msg>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption & { readonly value: string; readonly label: string },
) =>
  combobox
    .item({
      value: options.value,
      element: h.div.key(options.value).class(cn(optionItemClass, options.class)),
    })
    .children(
      h.span.class("min-w-0 flex-1 truncate").children(options.label),
      combobox
        .itemIndicator({
          value: options.value,
          element: h.span.class("inline-flex shrink-0 text-ink-primary"),
        })
        ?.children(icon(h, Check, { class: "size-3" })),
    );

export const ComboboxGroup = <Msg>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption & { readonly group: string },
) =>
  combobox.group({
    group: options.group,
    element: h.div.class(cn("flex shrink-0 flex-col gap-0.5 py-0.5", options.class)),
  });

export const ComboboxGroupLabel = <Msg>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption & { readonly group: string },
) =>
  combobox.groupLabel({
    group: options.group,
    element: h.div.class(
      cn(
        "shrink-0 px-2 pt-1.5 pb-0.5 text-[11px] font-medium text-ink-tertiary select-none",
        options.class,
      ),
    ),
  });

export const ComboboxSeparator = <Msg>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption = {},
) => combobox.separator(h.div.class(cn("my-1 h-[0.5px] bg-hairline", options.class)));

export const ComboboxEmpty = <Msg>(
  h: Html.H<Msg>,
  combobox: ComboboxParts,
  options: ClassOption = {},
) =>
  combobox.empty(
    h.div.class(
      cn(
        "px-2.5 py-4 text-center text-xs text-ink-tertiary empty:h-0 empty:overflow-hidden empty:p-0",
        options.class,
      ),
    ),
  );
