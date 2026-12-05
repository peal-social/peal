// Executable design tokens (`design-tokens.ts`), `tokens.css`, and root
// `DESIGN.md` stay in lockstep: every light and dark colour, surface ladder,
// hairline, 4-step ink hierarchy, brand ramp, semantic state, glow, syntax hue
// (with WCAG AA >= 4.5:1 text contrast and >= 3:1 UI/focus contrast in both
// modes), and radius is verified automatically.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { designTokens } from "../src/lib/design-tokens.ts";
import { alertDescriptionClass } from "../src/recipes/alert.ts";
import { badgeVariants } from "../src/recipes/badge.ts";

const repoRoot = path.join(import.meta.dirname, "../../..");

const tokensFile = readFileSync(
  path.join(import.meta.dirname, "../src/styles/tokens.css"),
  "utf-8"
);

const designDocPath = path.join(repoRoot, "DESIGN.md");

const parseVars = (block: string): Map<string, string> =>
  new Map(
    [...block.matchAll(/--(?<name>[a-z0-9-]+):\s*(?<value>[^;]+);/gu)].map(
      (match) => [
        match.groups?.["name"] ?? "",
        (match.groups?.["value"] ?? "")
          .replaceAll(/\s+/gu, " ")
          .replaceAll("( ", "(")
          .replaceAll(" )", ")")
          .trim()
          .toLowerCase(),
      ]
    )
  );

const lightBlockMatch = /:root\s*\{(?<body>[\s\S]*?)\n\}/u.exec(tokensFile);

const darkBlockMatch =
  /:root\.dark,\s*:root\[data-theme="dark"\]\s*\{(?<body>[\s\S]*?)\n\}/u.exec(
    tokensFile
  );

const lightTokens = parseVars(lightBlockMatch?.groups?.["body"] ?? "");
const darkTokens = parseVars(darkBlockMatch?.groups?.["body"] ?? "");

// WCAG 2.1 relative luminance of a `#rrggbb` colour.
const luminance = (hex: string): number => {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;

    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

// WCAG 2.1 contrast ratio of two `#rrggbb` colours.
const contrast = (first: string, second: string): number => {
  const [lighter = 0, darker = 0] = [
    luminance(first),
    luminance(second),
  ].toSorted((a, b) => b - a);

  return (lighter + 0.05) / (darker + 0.05);
};

describe("canonical DESIGN.md and brand invariants", () => {
  it("keeps DESIGN.md at the repository root in lockstep with Peal's fixed anchors", () => {
    expect(existsSync(designDocPath)).toBe(true);
    const doc = readFileSync(designDocPath, "utf-8").toLowerCase();

    for (const anchor of [
      "#415eee",
      "#b9a6ff",
      "#ffca00",
      "#fafaf9",
      "#ffffff",
      "#0c0a09",
      "#d92d20",
      "#090a0f",
    ]) {
      expect(doc).toContain(anchor);
    }
  });

  it("never uses true black #000000 for dark canvas/surfaces or swaps in #5e6ad2", () => {
    const darkSurfaceValues = [
      designTokens.darkNeutrals.background,
      designTokens.darkNeutrals.card,
      designTokens.darkNeutrals.muted,
      designTokens.darkNeutrals.accent,
      designTokens.darkNeutrals.popover,
    ];

    for (const hex of darkSurfaceValues) {
      expect(hex.toLowerCase()).not.toBe("#000000");
    }

    expect(tokensFile.toLowerCase()).not.toContain("#5e6ad2");
  });

  it("never assigns lavender (#b9a6ff) or sun (#ffca00) to text foreground tokens", () => {
    const textTokens = [
      "foreground",
      "ink",
      "ink-muted",
      "ink-subtle",
      "ink-tertiary",
      "muted-foreground",
      "card-foreground",
      "popover-foreground",
      "brand-text",
      "destructive-text",
      "success-text",
      "warning-text",
      "unconfirmed-text",
      "code-foreground",
    ];

    for (const mode of [lightTokens, darkTokens]) {
      for (const token of textTokens) {
        const value = mode.get(token);

        expect(value).not.toBe("#b9a6ff");
        expect(value).not.toBe("#ffca00");
      }
    }
  });
});

describe("design-tokens.ts and tokens.css (light mode)", () => {
  it("declares light color-scheme on :root", () => {
    expect(lightBlockMatch?.groups?.["body"]).toContain("color-scheme: light;");
  });

  it.each(Object.entries(designTokens.neutrals))(
    "gives light --%s the neutral value %s",
    (name, value) => {
      expect(lightTokens.get(name)).toBe(value);
    }
  );

  it.each(Object.entries(designTokens.brand))(
    "gives light --%s the brand value %s",
    (name, value) => {
      expect(lightTokens.get(name)).toBe(value);
    }
  );

  it.each(Object.entries(designTokens.destructive))(
    "gives light --%s the destructive value %s",
    (name, value) => {
      expect(lightTokens.get(name)).toBe(value);
    }
  );

  it.each(Object.entries(designTokens.semantic))(
    "gives light --%s the semantic value %s",
    (name, value) => {
      expect(lightTokens.get(name)).toBe(value);
    }
  );

  it.each(Object.entries(designTokens.charts))(
    "gives light --%s the chart value %s",
    (name, value) => {
      expect(lightTokens.get(name)).toBe(value);
    }
  );

  it("passes WCAG AA (>= 4.5:1) for every light 4-step ink on every light surface", () => {
    const surfaces = [
      lightTokens.get("background") ?? "",
      lightTokens.get("card") ?? "",
      lightTokens.get("muted") ?? "",
      lightTokens.get("accent") ?? "",
    ];

    const inks = [
      lightTokens.get("foreground") ?? "",
      lightTokens.get("ink-muted") ?? "",
      lightTokens.get("ink-subtle") ?? "",
      lightTokens.get("ink-tertiary") ?? "",
      lightTokens.get("muted-foreground") ?? "",
    ];

    for (const fg of inks) {
      for (const bg of surfaces) {
        expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("passes WCAG AA for light brand, semantic text/tints, and focus rings", () => {
    expect(
      contrast("#ffffff", lightTokens.get("brand") ?? "")
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast("#ffffff", lightTokens.get("brand-hover") ?? "")
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast("#ffffff", lightTokens.get("brand-pressed") ?? "")
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        lightTokens.get("brand-text") ?? "",
        lightTokens.get("background") ?? ""
      )
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        lightTokens.get("brand-text") ?? "",
        lightTokens.get("brand-tint") ?? ""
      )
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        lightTokens.get("ring") ?? "",
        lightTokens.get("background") ?? ""
      )
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrast("#ffffff", lightTokens.get("destructive") ?? "")
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        lightTokens.get("destructive-text") ?? "",
        lightTokens.get("destructive-tint") ?? ""
      )
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        lightTokens.get("success-text") ?? "",
        lightTokens.get("success-tint") ?? ""
      )
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        lightTokens.get("warning-text") ?? "",
        lightTokens.get("warning-tint") ?? ""
      )
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        lightTokens.get("unconfirmed-text") ?? "",
        lightTokens.get("unconfirmed-tint") ?? ""
      )
    ).toBeGreaterThanOrEqual(4.5);
  });

  it.each(designTokens.codeSyntax)(
    "gives light --$token the value $hex and passes WCAG 4.5:1 on muted",
    ({ hex, minContrastOnMuted, token }) => {
      expect(lightTokens.get(token)).toBe(hex);
      const measured = contrast(hex, lightTokens.get("muted") ?? "");

      expect(measured).toBeGreaterThanOrEqual(4.5);
      expect(Math.floor(measured * 10) / 10).toBe(minContrastOnMuted);
    }
  );

  it("sets light code on muted", () => {
    expect(lightTokens.get("code-background")).toBe(lightTokens.get("muted"));
  });
});

describe("design-tokens.ts and tokens.css (dark mode)", () => {
  it("declares dark color-scheme on :root.dark and :root[data-theme='dark']", () => {
    expect(darkBlockMatch?.groups?.["body"]).toContain("color-scheme: dark;");
  });

  it.each(Object.entries(designTokens.darkNeutrals))(
    "gives dark --%s the neutral value %s",
    (name, value) => {
      expect(darkTokens.get(name)).toBe(value);
    }
  );

  it.each(Object.entries(designTokens.darkBrand))(
    "gives dark --%s the brand value %s",
    (name, value) => {
      expect(darkTokens.get(name)).toBe(value);
    }
  );

  it.each(Object.entries(designTokens.darkDestructive))(
    "gives dark --%s the destructive value %s",
    (name, value) => {
      expect(darkTokens.get(name)).toBe(value);
    }
  );

  it.each(Object.entries(designTokens.darkSemantic))(
    "gives dark --%s the semantic value %s",
    (name, value) => {
      expect(darkTokens.get(name)).toBe(value);
    }
  );

  it.each(Object.entries(designTokens.darkCharts))(
    "gives dark --%s the chart value %s",
    (name, value) => {
      expect(darkTokens.get(name)).toBe(value);
    }
  );

  it("steps dark surface luminance strictly upward from canvas through surface-4", () => {
    const steps = [
      darkTokens.get("background") ?? "",
      darkTokens.get("card") ?? "",
      darkTokens.get("muted") ?? "",
      darkTokens.get("accent") ?? "",
      darkTokens.get("popover") ?? "",
    ].map(luminance);

    for (let i = 1; i < steps.length; i += 1) {
      expect(steps[i] ?? 0).toBeGreaterThan(steps[i - 1] ?? 0);
    }
  });

  it("passes WCAG AA (>= 4.5:1) for every dark 4-step ink on every dark surface", () => {
    const surfaces = [
      darkTokens.get("background") ?? "",
      darkTokens.get("card") ?? "",
      darkTokens.get("muted") ?? "",
      darkTokens.get("accent") ?? "",
      darkTokens.get("popover") ?? "",
    ];

    const inks = [
      darkTokens.get("foreground") ?? "",
      darkTokens.get("ink-muted") ?? "",
      darkTokens.get("ink-subtle") ?? "",
      darkTokens.get("ink-tertiary") ?? "",
      darkTokens.get("muted-foreground") ?? "",
    ];

    for (const fg of inks) {
      for (const bg of surfaces) {
        expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("passes WCAG AA for dark brand, semantic text/tints, and focus rings", () => {
    expect(
      contrast("#ffffff", darkTokens.get("brand") ?? "")
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast("#ffffff", darkTokens.get("brand-hover") ?? "")
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast("#ffffff", darkTokens.get("brand-pressed") ?? "")
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        darkTokens.get("brand-text") ?? "",
        darkTokens.get("popover") ?? ""
      )
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        darkTokens.get("brand-text") ?? "",
        darkTokens.get("brand-tint") ?? ""
      )
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(darkTokens.get("ring") ?? "", darkTokens.get("popover") ?? "")
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrast("#ffffff", darkTokens.get("destructive") ?? "")
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        darkTokens.get("destructive-text") ?? "",
        darkTokens.get("destructive-tint") ?? ""
      )
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        darkTokens.get("success-text") ?? "",
        darkTokens.get("success-tint") ?? ""
      )
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        darkTokens.get("warning-text") ?? "",
        darkTokens.get("warning-tint") ?? ""
      )
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        darkTokens.get("unconfirmed-text") ?? "",
        darkTokens.get("unconfirmed-tint") ?? ""
      )
    ).toBeGreaterThanOrEqual(4.5);
  });

  it.each(designTokens.darkCodeSyntax)(
    "gives dark --$token the value $hex and passes WCAG 4.5:1 on dark muted",
    ({ hex, minContrastOnMuted, token }) => {
      expect(darkTokens.get(token)).toBe(hex);
      const measured = contrast(hex, darkTokens.get("muted") ?? "");

      expect(measured).toBeGreaterThanOrEqual(4.5);
      expect(Math.floor(measured * 10) / 10).toBe(minContrastOnMuted);
    }
  );

  it("sets dark code on dark muted", () => {
    expect(darkTokens.get("code-background")).toBe(darkTokens.get("muted"));
  });
});

describe("BrandField, geometry, and brand marks", () => {
  it("gives the brand field's base to --field-base", () => {
    expect(lightTokens.get("field-base")).toBe(
      designTokens.fieldBase.toLowerCase()
    );
  });

  it.each(designTokens.fieldGlows)(
    "gives the $token glow its colour, geometry and blend",
    ({ blend, blur, colour, height, opacity, token, width, x, y }) => {
      const value = (property: string) =>
        lightTokens.get(`field-${token}-${property}`);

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
      expect(lightTokens.get(token)).toBe(`rgb(255 255 255 / ${percent}%)`);
    }
  );

  it("gives the field's grain its opacity", () => {
    expect(Number(lightTokens.get("field-grain-opacity"))).toBe(
      designTokens.fieldGrainOpacity
    );
  });

  it("gives the radius of controls and showcase frames to --radius and --radius-frame", () => {
    expect(lightTokens.get("radius")).toBe(`${designTokens.radiusPx / 16}rem`);
    expect(lightTokens.get("radius-frame")).toBe(
      `${designTokens.radiiPx.frame / 16}rem`
    );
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
