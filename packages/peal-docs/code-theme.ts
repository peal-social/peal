import type { CodeTheme } from "blume/markdown";
import { buildPealCodeTheme } from "peal-ui/lib/highlighted-code";

// Peal's Shiki theme registrations backed by peal-ui's `--code-*` CSS variables.

/** Light-mode Shiki theme registration driven by `--code-*` CSS variables. */
export const pealLightCodeTheme: CodeTheme = buildPealCodeTheme(
  "peal-light",
  "light"
);

/** Dark-mode Shiki theme registration driven by `--code-*` CSS variables. */
export const pealDarkCodeTheme: CodeTheme = buildPealCodeTheme(
  "peal-dark",
  "dark"
);
