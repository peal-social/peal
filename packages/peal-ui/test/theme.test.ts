import { describe, expect, it } from "@effect/vitest";
import { darkNeutrals, neutrals } from "../src/lib/design-tokens.ts";
import {
  parseThemePreference,
  resolveTheme,
  THEME_STORAGE_KEY,
  themeInitScript,
} from "../src/lib/theme.ts";

describe("dual-theme preference and zero-FOUC script", () => {
  it("parses valid preferences and falls back to system", () => {
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("system")).toBe("system");
    expect(parseThemePreference(null)).toBe("system");
    expect(parseThemePreference(undefined)).toBe("system");
    expect(parseThemePreference("invalid")).toBe("system");
  });

  it("resolves explicit preferences and follows system otherwise", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("light", false)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("dark", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("system", true)).toBe("dark");
  });

  it("ships a compact self-contained pre-paint script with the exact storage key and canvas colours", () => {
    expect(themeInitScript).toContain(THEME_STORAGE_KEY);
    expect(themeInitScript).toContain(neutrals.background);
    expect(themeInitScript).toContain(darkNeutrals.background);
    expect(themeInitScript).toContain('classList.toggle("dark"');
    expect(themeInitScript.length).toBeLessThan(600);
  });
});
