import { PealButton } from "@peal/ui/app";
import type { Html } from "effect/ui/html";

/** Stands where content that didn't load would be. A toast says what went wrong. */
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
