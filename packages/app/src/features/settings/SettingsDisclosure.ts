import { PealIcon, pealIcons } from "@peal/ui/app";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

/** Row of a settings group that keeps a longer form folded until someone needs it. */
export const SettingsDisclosure = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: {
    readonly children: C;
    readonly key: string;
    readonly open: boolean;
    readonly title: string;
  },
) =>
  h.details
    .key(options.key)
    .attr("open", options.open ? "" : undefined)
    .class("group")
    .children(
      h.summary
        .class(
          "flex cursor-pointer list-none items-center justify-between gap-4 rounded-2xl px-4 py-4 text-sm font-medium text-gray-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-6 dark:text-white [&::-webkit-details-marker]:hidden",
        )
        .children(
          options.title,
          PealIcon(
            h,
            pealIcons.chevronDown,
            "h-4 w-4 shrink-0 text-gray-500 transition-transform group-open:rotate-180 dark:text-obsidian-400",
          ),
        ),
      h.div.class("space-y-4 px-4 pb-6 sm:px-6").children(options.children),
    );
