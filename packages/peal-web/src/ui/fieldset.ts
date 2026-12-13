import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Fieldset as KitFieldset } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type FieldsetParts = Component.Headless.Parts<typeof KitFieldset>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const FieldsetRoot = <Msg>(
  h: Html.H<Msg>,
  fieldset: FieldsetParts,
  options: ClassOption = {},
) =>
  fieldset.root(
    h.fieldset.class(
      cn("m-0 flex min-w-0 flex-col gap-3 border-0 p-0 data-[disabled]:opacity-60", options.class),
    ),
  );

/**
 * Renders a `<div>` wired via `aria-labelledby` by `effect/ui/kit` `Fieldset`,
 * avoiding native `<legend>` flex-layout and `disabled` exemption quirks.
 */
export const FieldsetLegend = <Msg>(
  h: Html.H<Msg>,
  fieldset: FieldsetParts,
  options: ClassOption = {},
) =>
  fieldset.legend(
    h.div.class(
      cn(
        "mb-1 block w-full border-b-[0.5px] border-hairline pb-2 text-[13px] font-medium text-ink-primary",
        options.class,
      ),
    ),
  );
