import type { ClassNameValue } from "tailwind-merge";
import { twMerge } from "tailwind-merge";

/** Accepted Tailwind class token inputs for `cn` / `cx` (`tailwind-merge`). */
export type ClassValue = ClassNameValue;

/** Merges optional Tailwind CSS class tokens with conflict resolution via `tailwind-merge`. */
export const cn = (...tokens: readonly ClassValue[]): string => twMerge(...tokens);

/** Backwards-compatible alias of `cn` backed by `tailwind-merge`. */
export const cx = cn;

export { twMerge };
