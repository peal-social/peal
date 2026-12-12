import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";

export const ThemeModeSchema = Schema.Literals(["light", "dark"]);
export type ThemeMode = typeof ThemeModeSchema.Type;

const THEME_STORAGE_KEY = "peal:theme";

export const readDocumentTheme = (): ThemeMode => {
  if (typeof document === "undefined") {
    return "dark";
  }
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
};

/** Applies the requested theme to `<html>` and persists it to `localStorage`. */
export const applyThemeEffect = (mode: ThemeMode): Effect.Effect<void> =>
  Effect.sync(() => {
    if (typeof document === "undefined") {
      return;
    }
    const root = document.documentElement;
    root.classList.toggle("dark", mode === "dark");
    root.dataset["theme"] = mode;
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
