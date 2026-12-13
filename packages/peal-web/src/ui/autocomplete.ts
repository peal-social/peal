import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Autocomplete, type InputElement, makeAutocompleteFilter } from "effect/ui/kit";
import { ChevronDown, X } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import {
  definedAttrs,
  fieldControlClass,
  optionItemClass,
  overlayPopupClass,
  overlayPositionerClass,
} from "#ui/surface";

export { Autocomplete, makeAutocompleteFilter };

export type AutocompleteParts = Component.Headless.Parts<typeof Autocomplete>;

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

export const AutocompleteInputGroup = <Msg>(
  h: Html.H<Msg>,
  autocomplete: AutocompleteParts,
  options: ClassOption = {},
) => autocomplete.inputGroup(h.div.class(cn("relative flex w-full items-center", options.class)));

/** Right-aligned inline slot holding `AutocompleteClear` and/or `AutocompleteTrigger` without overlap. */
export const AutocompleteActions = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("absolute right-1 flex items-center gap-0.5", options.class));

export const AutocompleteInput = <Msg, R = never>(
  h: Html.H<Msg>,
  autocomplete: AutocompleteParts,
  options: ClassOption & {
    readonly element?: InputBuilder<Msg, R> | undefined;
    readonly placeholder?: string | undefined;
    readonly label?: string | undefined;
  } = {},
) =>
  autocomplete.input(
    (options.element ?? h.input)
      .attrs(
        definedAttrs({
          placeholder: options.placeholder,
          "aria-label": options.label,
        }),
      )
      .class(cn(fieldControlClass, "h-8 pr-14", options.class)),
  );

export const AutocompleteTrigger = <Msg, R = never>(
  h: Html.H<Msg>,
  autocomplete: AutocompleteParts,
  options: ClassOption & {
    readonly element?: ButtonBuilder<Msg, R> | undefined;
    readonly label?: string | undefined;
    readonly variant?: "icon" | "button" | undefined;
  } = {},
) => {
  if (options.variant === "button") {
    return autocomplete.trigger(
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

  return autocomplete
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
      autocomplete
        .icon(h.span.class("inline-flex"))
        .children(icon(h, ChevronDown, { class: "size-3.5" })),
    );
};

export const AutocompleteClear = <Msg>(
  h: Html.H<Msg>,
  autocomplete: AutocompleteParts,
  options: ClassOption & {
    readonly label?: string | undefined;
    readonly keepMounted?: boolean | undefined;
  } = {},
) =>
  autocomplete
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

export const AutocompletePositioner = <Msg>(
  h: Html.H<Msg>,
  autocomplete: AutocompleteParts,
  options: ClassOption = {},
) => autocomplete.positioner(h.div.class(cn(overlayPositionerClass, options.class)));

export const AutocompletePopup = <Msg>(
  h: Html.H<Msg>,
  autocomplete: AutocompleteParts,
  options: ClassOption = {},
) =>
  autocomplete.popup(
    h.div.class(
      cn(
        overlayPopupClass,
        "max-h-[var(--available-height)] min-w-[max(180px,var(--anchor-width))] overflow-y-auto p-1",
        options.class,
      ),
    ),
  );

export const AutocompleteList = <Msg>(
  h: Html.H<Msg>,
  autocomplete: AutocompleteParts,
  options: ClassOption = {},
) => autocomplete.list(h.div.class(cn("flex flex-col gap-0.5 outline-none", options.class)));

export const AutocompleteItem = <Msg>(
  h: Html.H<Msg>,
  autocomplete: AutocompleteParts,
  options: ClassOption & { readonly value: string },
) =>
  autocomplete.item({
    value: options.value,
    element: h.div.key(options.value).class(cn(optionItemClass, options.class)),
  });

export const AutocompleteGroup = <Msg>(
  h: Html.H<Msg>,
  autocomplete: AutocompleteParts,
  options: ClassOption & { readonly group: string },
) =>
  autocomplete.group({
    group: options.group,
    element: h.div.class(cn("flex flex-col gap-0.5 py-0.5", options.class)),
  });

export const AutocompleteGroupLabel = <Msg>(
  h: Html.H<Msg>,
  autocomplete: AutocompleteParts,
  options: ClassOption & { readonly group: string },
) =>
  autocomplete.groupLabel({
    group: options.group,
    element: h.div.class(
      cn("px-2 pt-1.5 pb-0.5 text-[11px] font-medium text-ink-tertiary select-none", options.class),
    ),
  });

export const AutocompleteSeparator = <Msg>(
  h: Html.H<Msg>,
  autocomplete: AutocompleteParts,
  options: ClassOption = {},
) => autocomplete.separator(h.div.class(cn("my-1 h-[0.5px] bg-hairline", options.class)));

export const AutocompleteEmpty = <Msg>(
  h: Html.H<Msg>,
  autocomplete: AutocompleteParts,
  options: ClassOption = {},
) =>
  autocomplete.empty(
    h.div.class(
      cn(
        "px-2.5 py-4 text-center text-xs text-ink-tertiary empty:h-0 empty:overflow-hidden empty:p-0",
        options.class,
      ),
    ),
  );
