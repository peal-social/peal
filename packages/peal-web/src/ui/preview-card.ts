import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { PreviewCard as KitPreviewCard } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { overlayPopupClass, overlayPositionerClass } from "#ui/surface";

export type PreviewCardParts = Component.Headless.Parts<typeof KitPreviewCard>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const PreviewCardTrigger = <Msg>(
  h: Html.H<Msg>,
  card: PreviewCardParts,
  options: ClassOption & {
    readonly href: string;
    readonly delay?: number | undefined;
    readonly closeDelay?: number | undefined;
  },
) =>
  card.trigger({
    delay: options.delay,
    closeDelay: options.closeDelay,
    element: h.a
      .attr("href", options.href)
      .class(
        cn(
          "peal-motion-interactive font-medium text-brand-soft-foreground underline-offset-2 hover:underline",
          options.class,
        ),
      ),
  });

export const PreviewCardPortal = <Msg>(
  h: Html.H<Msg>,
  card: PreviewCardParts,
  options: ClassOption = {},
) => card.portal(h.div.class(cn(options.class)));

export const PreviewCardPositioner = <Msg>(
  h: Html.H<Msg>,
  card: PreviewCardParts,
  options: ClassOption & { readonly key?: string | undefined } = {},
) =>
  card.positioner(
    h.div
      .key(options.key ?? "preview-card-positioner")
      .class(cn(overlayPositionerClass, options.class)),
  );

export const PreviewCardPopup = <Msg>(
  h: Html.H<Msg>,
  card: PreviewCardParts,
  options: ClassOption = {},
) => card.popup(h.div.class(cn(overlayPopupClass, "w-72 p-3.5", options.class)));
