import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";

export const ThemeModeSchema = Schema.Literals(["light", "dark"]);
export type ThemeMode = typeof ThemeModeSchema.Type;

const THEME_STORAGE_KEY = "peal:theme";
const THEME_COLOR_LIGHT = "#fcfcfd";
const THEME_COLOR_DARK = "#12121a";

export const readDocumentTheme = (): ThemeMode => {
  if (typeof document === "undefined") {
    return "dark";
  }
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
};

/**
 * Applies the requested theme to `<html>`, updates `<meta name="theme-color">`,
 * and persists the preference to `localStorage`.
 */
export const applyThemeEffect = (mode: ThemeMode): Effect.Effect<void> =>
  Effect.sync(() => {
    if (typeof document === "undefined") {
      return;
    }
    const root = document.documentElement;
    root.dataset["themeSwitching"] = "true";
    try {
      root.classList.toggle("dark", mode === "dark");
      root.dataset["theme"] = mode;
      // Force full document style/layout recalc while transitions are suppressed
      // so every descendant control flips in lockstep with the canvas on the same frame.
      root.getBoundingClientRect();
    } finally {
      delete root.dataset["themeSwitching"];
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta !== null) {
      meta.setAttribute("content", mode === "dark" ? THEME_COLOR_DARK : THEME_COLOR_LIGHT);
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Storage unavailable (private browsing / quota); in-memory theme still applies.
    }
  });

export const PersistTheme = Command.make(
  "PersistTheme",
  { args: { theme: ThemeModeSchema } },
  ({ theme }) => applyThemeEffect(theme),
);
