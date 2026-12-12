import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const stylesDir = path.resolve(import.meta.dirname, "../src/styles");

describe("peal-web design tokens and responsive variants", () => {
  const tokensCss = readFileSync(path.join(stylesDir, "tokens.css"), "utf-8");
  const tailwindCss = readFileSync(path.join(stylesDir, "tailwind.css"), "utf-8");

  it("declares complete Light and Dark surface, border, ink, and ring tokens", () => {
    const requiredTokens = [
      "--peal-chrome",
      "--peal-canvas",
      "--peal-surface-subtle",
      "--peal-surface-control",
      "--peal-surface-active",
      "--peal-surface-tab-active",
      "--peal-surface-overlay",
      "--peal-glass-bg",
      "--peal-border-hairline",
      "--peal-border-subtle",
      "--peal-border-overlay",
      "--peal-border-kbd",
      "--peal-ink-primary",
      "--peal-ink-secondary",
      "--peal-ink-tertiary",
      "--peal-ink-quaternary",
      "--peal-accent",
      "--peal-shadow-pill-ring",
      "--peal-shadow-pill-ring-active",
      "--peal-shadow-canvas",
      "--peal-shadow-popover",
      "--peal-shadow-palette",
      "--peal-shadow-glass",
    ];

    const darkSplit = tokensCss.split(":root.dark");
    expect(darkSplit).toHaveLength(2);
    const lightBlock = darkSplit[0] ?? "";
    const darkBlock = darkSplit[1] ?? "";

    for (const token of requiredTokens) {
      expect(lightBlock).toContain(token);
      expect(darkBlock).toContain(token);
    }

    // Peal brand accent must be anchored at #415eee in light mode
    expect(lightBlock).toContain("--peal-accent: #415eee");
  });

  it("defines the four responsive shell breakpoints matching the spec", () => {
    expect(tailwindCss).toContain("@custom-variant desktop (@media (width > 1024px));");
    expect(tailwindCss).toContain("@custom-variant sidebar (@media (width > 880px));");
    expect(tailwindCss).toContain("@custom-variant tablet (@media (width > 640px));");
    expect(tailwindCss).toContain("@custom-variant mobile (@media (width <= 640px));");
  });
});
