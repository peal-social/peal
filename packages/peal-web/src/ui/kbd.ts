import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

/**
 * Keyboard shortcut keycap badge (`21px` height, `3px` radius, `0.5px` hairline).
 */
export const Kbd = <Msg>(h: Html.H<Msg>, options: { readonly class?: string | undefined } = {}) =>
  h.kbd.class(
    cn(
      "inline-flex h-[21px] min-w-[20px] items-center justify-center rounded-kbd " +
        "border-[0.5px] border-kbd bg-transparent px-1 font-sans text-[11px] " +
        "leading-[12px] font-[450] text-ink-tertiary select-none",
      options.class,
    ),
  );
