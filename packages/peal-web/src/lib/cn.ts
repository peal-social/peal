import { twMerge } from "tailwind-merge";

/**
 * Joins class names, drops falsy values, and resolves conflicting Tailwind
 * utilities so the last class always wins.
 */
export const cn = (...classes: ReadonlyArray<string | false | null | undefined>): string =>
  twMerge(classes.filter(Boolean).join(" "));
