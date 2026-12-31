import { pealIcon, pealIcons } from "@peal/ui/app";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

/** Row of a settings group that keeps a longer form folded until someone needs it. */
export const settingsDisclosure = <M, C extends View.Children<M> = []>(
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
          "transition-fg txt-compact-small-plus flex cursor-pointer list-none items-center justify-between gap-4 rounded-lg px-4 py-4 text-ui-fg-base hover:bg-ui-bg-base-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ui-border-interactive sm:px-6 [&::-webkit-details-marker]:hidden",
        )
        .children(
          options.title,
          pealIcon(
            h,
            pealIcons.chevronDown,
            "h-4 w-4 shrink-0 text-ui-fg-muted transition-transform group-open:rotate-180",
          ),
        ),
      h.div.class("space-y-4 px-4 pt-3 pb-6 sm:px-6").children(options.children),
    );
