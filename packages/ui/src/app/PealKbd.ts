import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealKbdOptions {
  readonly className?: string;
  readonly keys: string;
}

/** Minimalist shadcn-style keyboard shortcut badge (`⌘K`, `⌘B`, `Esc`). */
export const PealKbd = <M>(h: Html.H<M>, options: PealKbdOptions) =>
  h.kbd
    .class(
      cx(
        "inline-flex h-5 min-w-5 items-center justify-center rounded border border-zinc-200/90 bg-zinc-50 px-1.5 font-mono text-[10px] font-medium text-zinc-600 shadow-[0_1px_0_rgba(0,0,0,0.03)] select-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
        options.className,
      ),
    )
    .children(options.keys);
