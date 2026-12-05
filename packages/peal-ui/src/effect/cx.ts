import { Html } from "effect/ui/html";

/**
 * Joins CSS class names cleanly without external `cn`/`clsx`/`cva` dependencies.
 */
export const cx = (
  ...parts: readonly (string | false | null | undefined)[]
): string => Html.classNames(...parts);
