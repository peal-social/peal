// Executable design tokens (`design-tokens.ts`) and `tokens.css` say the same
// thing: every colour, glow, syntax hue (with WCAG >= 4.5:1 contrast), and
// radius is verified against the CSS custom properties consumed by the web app,
// docs, and site.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { designTokens } from "../src/lib/design-tokens.ts";
import { alertDescriptionClass } from "../src/recipes/alert.ts";
import { badgeVariants } from "../src/recipes/badge.ts";

const tokensFile = readFileSync(
  path.join(import.meta.dirname, "../src/styles/tokens.css"),
  "utf-8"
);

const tokens = new Map(
  [...tokensFile.matchAll(/--(?<name>[a-z0-9-]+):\s*(?<value>[^;]+);/gu)].map(
    (match) => [
      match.groups?.["name"] ?? "",
      // The formatter breaks a long value, such as a gradient, over lines.
      (match.groups?.["value"] ?? "")
        .replaceAll(/\s+/gu, " ")
        .replaceAll("( ", "(")
        .replaceAll(" )", ")")
        .trim()
        .toLowerCase(),
    ]
  )
);

// WCAG's relative luminance of a `#rrggbb` colour.
const luminance = (hex: string) => {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;

    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

// WCAG's contrast ratio of two colours, the lighter one first.
const contrast = (first: string, second: string) => {
  const [lighter = 0, darker = 0] = [
    luminance(first),
    luminance(second),
  ].toSorted((a, b) => b - a);

  return (lighter + 0.05) / (darker + 0.05);
};

describe("design-tokens.ts and tokens.css", () => {
  it.each(Object.entries(designTokens.neutrals))(
    "gives --%s the neutral value %s",
    (name, value) => {
      expect(tokens.get(name)).toBe(value);
    }
  );

  it.each(Object.entries(designTokens.brand))(
    "gives --%s the brand value %s",
    (name, value) => {
      expect(tokens.get(name)).toBe(value);
    }
  );

  it.each(Object.entries(designTokens.destructive))(
    "gives --%s the destructive value %s",
    (name, value) => {
      expect(tokens.get(name)).toBe(value);
    }
  );

  it("gives the brand field's base to --field-base", () => {
    expect(tokens.get("field-base")).toBe(designTokens.fieldBase.toLowerCase());
  });

  it.each(designTokens.fieldGlows)(
    "gives the $token glow its colour, geometry and blend",
    ({ blend, blur, colour, height, opacity, token, width, x, y }) => {
      const value = (property: string) =>
        tokens.get(`field-${token}-${property}`);

      expect(value("colour")).toBe(colour);
      expect(Number(value("width"))).toBe(width);
      expect(Number(value("height"))).toBe(height);
      expect(value("x")).toBe(x);
      expect(value("y")).toBe(y);
      expect(Number(value("opacity"))).toBe(opacity);
      expect(Number(value("blur"))).toBe(blur);
      expect(value("blend")).toBe(blend);
    }
  );

  it.each(Object.entries(designTokens.fieldOverlays))(
    "gives --%s its white opacity (%i%%)",
    (token, percent) => {
      expect(tokens.get(token)).toBe(`rgb(255 255 255 / ${percent}%)`);
    }
  );

  it("gives the field's grain its opacity", () => {
    expect(Number(tokens.get("field-grain-opacity"))).toBe(
      designTokens.fieldGrainOpacity
    );
  });

  it.each(designTokens.codeSyntax)(
    "gives --$token the value $hex and passes WCAG 4.5:1 on muted",
    ({ hex, minContrastOnMuted, token }) => {
      expect(tokens.get(token)).toBe(hex);
      const measured = contrast(hex, tokens.get("muted") ?? "");

      expect(measured).toBeGreaterThanOrEqual(4.5);
      expect(Math.floor(measured * 10) / 10).toBe(minContrastOnMuted);
    }
  );

  it("sets code on muted", () => {
    expect(tokens.get("code-background")).toBe(tokens.get("muted"));
  });

  it("gives the radius of controls and cards to --radius", () => {
    expect(tokens.get("radius")).toBe(`${designTokens.radiusPx / 16}rem`);
  });

  it("declares light-only color-scheme", () => {
    expect(tokensFile).toContain("color-scheme: light;");
  });

  it("bakes tabular-nums into notice and badge recipes so numeric figures align by default", () => {
    expect(alertDescriptionClass).toContain("tabular-nums");
    expect(badgeVariants()).toContain("tabular-nums");
  });

  it("documents every SVG file under src/brand-marks/ in src/brand-marks/README.md", () => {
    const marksDir = path.join(import.meta.dirname, "../src/brand-marks");
    const readme = readFileSync(path.join(marksDir, "README.md"), "utf-8");

    const svgs = readdirSync(marksDir)
      .filter((name) => name.endsWith(".svg"))
      .toSorted();

    expect(svgs.length).toBeGreaterThan(0);

    for (const svg of svgs) {
      expect(readme, `Undocumented brand mark SVG: ${svg}`).toContain(
        `\`${svg}\``
      );
    }
  });
});
