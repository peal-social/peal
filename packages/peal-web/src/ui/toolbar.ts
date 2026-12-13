import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Toolbar as KitToolbar } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { buttonVariants, type ButtonSize, type ButtonVariant } from "#ui/button";
import { fieldControlClass } from "#ui/surface";

export type ToolbarParts = Component.Headless.Parts<typeof KitToolbar>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const ToolbarRoot = <Msg>(
  h: Html.H<Msg>,
  toolbar: ToolbarParts,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  toolbar.root(
    h.div
      .attr("aria-label", options.label)
      .class(
        cn(
          "inline-flex items-center gap-1 rounded-row border-[0.5px] border-hairline " +
            "bg-surface-subtle p-1 data-[orientation=vertical]:flex-col",
          options.class,
        ),
      ),
  );

export const ToolbarGroup = <Msg>(
  h: Html.H<Msg>,
  toolbar: ToolbarParts,
  options: ClassOption & { readonly value: string },
) =>
  toolbar.group({
    value: options.value,
    element: h.div.class(
      cn("inline-flex items-center gap-0.5 data-[orientation=vertical]:flex-col", options.class),
    ),
  });

export const ToolbarButton = <Msg>(
  h: Html.H<Msg>,
  toolbar: ToolbarParts,
  options: ClassOption & {
    readonly value: string;
    readonly variant?: ButtonVariant | undefined;
    readonly size?: ButtonSize | undefined;
  },
) =>
  toolbar.button({
    value: options.value,
    element: h.button.key(options.value).class(
      buttonVariants({
        variant: options.variant ?? "ghost",
        size: options.size ?? "sm",
        class: options.class,
      }),
    ),
  });

export const ToolbarLink = <Msg>(
  h: Html.H<Msg>,
  toolbar: ToolbarParts,
  options: ClassOption & {
    readonly value: string;
    readonly href: string;
    readonly variant?: ButtonVariant | undefined;
    readonly size?: ButtonSize | undefined;
  },
) =>
  toolbar.link({
    value: options.value,
    element: h.a
      .key(options.value)
      .attr("href", options.href)
      .class(
        buttonVariants({
          variant: options.variant ?? "ghost",
          size: options.size ?? "sm",
          class: cn("no-underline", options.class),
        }),
      ),
  });

export const ToolbarInput = <Msg>(
  h: Html.H<Msg>,
  toolbar: ToolbarParts,
  options: ClassOption & { readonly value: string },
) =>
  toolbar.input({
    value: options.value,
    element: h.input
      .key(options.value)
      .class(cn(fieldControlClass, "h-7 w-40 text-xs", options.class)),
  });

export const ToolbarSeparator = <Msg>(
  h: Html.H<Msg>,
  toolbar: ToolbarParts,
  options: ClassOption = {},
) =>
  toolbar.separator(
    h.div.class(
      cn(
        "mx-0.5 h-4 w-[0.5px] shrink-0 bg-hairline " +
          "data-[orientation=horizontal]:my-0.5 data-[orientation=horizontal]:h-[0.5px] data-[orientation=horizontal]:w-full",
        options.class,
      ),
    ),
  );
