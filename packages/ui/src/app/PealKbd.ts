import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

interface PealKbdOptions {
  readonly className?: string;
  readonly keys: string;
}

/** Medusa UI keyboard shortcut badge (`⌘K`, `⌘B`, `Esc`). */
export const pealKbd = <M>(h: Html.H<M>, options: PealKbdOptions) =>
  h.kbd
    .class(
      cx(
        "inline-flex h-5 w-fit min-w-5 items-center justify-center rounded-md border border-ui-tag-neutral-border bg-ui-tag-neutral-bg px-1 txt-compact-xsmall-plus text-ui-tag-neutral-text max-sm:hidden pointer-coarse:hidden",
        options.className,
      ),
    )
    .children(options.keys);
