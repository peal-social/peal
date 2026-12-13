import { extendTailwindMerge } from "tailwind-merge";

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      radius: ["kbd", "control", "row", "canvas", "dock"],
    },
  },
});

/**
 * Joins class names, drops falsy values, and resolves conflicting Tailwind
 * utilities (including Peal's custom radius theme tokens) so the last class
 * always wins.
 */
export const cn = (...classes: ReadonlyArray<string | false | null | undefined>): string =>
  twMerge(classes.filter(Boolean).join(" "));
