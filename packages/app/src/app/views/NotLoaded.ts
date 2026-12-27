import { PealButton } from "@peal/ui/app";
import type { Html } from "effect/ui/html";

/** Holds the place of content that didn't load while the toast says so and offers to try again. */
export const NotLoadedPlaceholder = <M>(h: Html.H<M>, label: string) =>
  h.p
    .class(
      "flex min-h-8 items-center justify-between gap-4 text-sm text-gray-500 dark:text-obsidian-400",
    )
    .children(
      h.span.children(label),
      h.span.attr("aria-hidden", "true").children("–"),
      h.span.class("sr-only").children("Not available"),
    );

/** Takes the place of content that didn't load once the toast about it is closed. */
export const NotLoaded = <M>(
  h: Html.H<M>,
  { label = "Not loaded", onRetry }: { readonly label?: string; readonly onRetry: M },
) =>
  h.div
    .class("flex min-h-8 items-center gap-1 text-sm text-gray-500 dark:text-obsidian-400")
    .children(
      h.p.children(label),
      PealButton(h, {
        children: ["Try again"],
        onPress: onRetry,
        size: "sm",
        variant: "ghost",
      }),
    );
