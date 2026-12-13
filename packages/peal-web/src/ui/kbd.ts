import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

/**
 * Keyboard shortcut keycap badge (`21px` height, `3px` radius, `0.5px` hairline).
 */
export const Kbd = <Msg>(h: Html.H<Msg>, options: { readonly class?: string | undefined } = {}) =>
  h.kbd.class(
    cn(
      "rounded-kbd inline-flex h-[21px] min-w-[20px] items-center justify-center " +
        "border-kbd border-[0.5px] bg-transparent px-1 font-sans text-[11px] " +
        "text-ink-tertiary leading-[12px] font-[450] select-none",
      options.class,
    ),
  );
