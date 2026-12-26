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
        "inline-flex h-5 min-w-5 items-center justify-center rounded border border-gray-200/90 bg-gray-50 px-1.5 font-mono text-[10px] font-medium text-gray-600 shadow-[0_1px_0_rgba(0,0,0,0.03)] select-none max-sm:hidden pointer-coarse:hidden dark:border-obsidian-600 dark:bg-obsidian-800 dark:text-obsidian-200",
        options.className,
      ),
    )
    .children(options.keys);
