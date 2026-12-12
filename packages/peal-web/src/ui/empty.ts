import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

export interface EmptyOptions<Msg> {
  readonly illustration?: View.Content<Msg> | undefined;
  readonly title: string;
  readonly description?: string | undefined;
  readonly action?: View.Content<Msg> | undefined;
  readonly class?: string | undefined;
}

/**
 * Centered empty state for Peal workspaces, lists, and drawers.
 */
export const Empty = <Msg>(h: Html.H<Msg>, options: EmptyOptions<Msg>) =>
  h.div
    .class(
      cn("flex flex-1 flex-col items-center justify-center px-6 py-16 text-center", options.class),
    )
    .children(
      options.illustration !== undefined
        ? h.div.class("mb-5").children(options.illustration)
        : undefined,
      h.h3
        .class("m-0 text-[14px] leading-snug font-medium text-ink-primary")
        .children(options.title),
      options.description !== undefined
        ? h.p
            .class("mt-1.5 mb-0 max-w-[340px] text-[13px] leading-relaxed text-ink-tertiary")
            .children(options.description)
        : undefined,
      options.action !== undefined
        ? h.div.class("mt-4 flex items-center gap-2").children(options.action)
        : undefined,
    );
