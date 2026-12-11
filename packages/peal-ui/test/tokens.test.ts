// `tokens.css` keeps the neutrals `design-tokens.ts` gives the browser
// theme-color, and every ink, brand, semantic and syntax colour it ships meets
// WCAG AA (4.5:1 text, 3:1 focus rings) in light and dark mode.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { designTokens } from "../src/lib/design-tokens.ts";

const tokensFile = readFileSync(
  path.join(import.meta.dirname, "../src/styles/tokens.css"),
  "utf-8",
);

const parseVars = (block: string): Map<string, string> =>
  new Map(
    [...block.matchAll(/--(?<name>[a-z0-9-]+):\s*(?<value>[^;]+);/gu)].map((match) => [
      match.groups?.["name"] ?? "",
      (match.groups?.["value"] ?? "")
        .replaceAll(/\s+/gu, " ")
        .replaceAll("( ", "(")
        .replaceAll(" )", ")")
        .trim()
        .toLowerCase(),
    ]),
  );

const lightBlockMatch = /:root\s*\{(?<body>[\s\S]*?)\n\}/u.exec(tokensFile);

const darkBlockMatch = /:root\.dark,\s*:root\[data-theme="dark"\]\s*\{(?<body>[\s\S]*?)\n\}/u.exec(
  tokensFile,
);

const lightTokens = parseVars(lightBlockMatch?.groups?.["body"] ?? "");
const darkTokens = parseVars(darkBlockMatch?.groups?.["body"] ?? "");

// WCAG 2.1 relative luminance of a `#rrggbb` colour.
const luminance = (hex: string): number => {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;

    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

// WCAG 2.1 contrast ratio of two `#rrggbb` colours.
const contrast = (first: string, second: string): number => {
  const [lighter = 0, darker = 0] = [luminance(first), luminance(second)].toSorted((a, b) => b - a);

  return (lighter + 0.05) / (darker + 0.05);
};

describe("design-tokens.ts and tokens.css (light mode)", () => {
  it.each(Object.entries(designTokens.neutrals))(
    "gives light --%s the neutral value %s",
    (name, value) => {
      expect(lightTokens.get(name)).toBe(value);
    },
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
    expect(contrast("#ffffff", lightTokens.get("brand") ?? "")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", lightTokens.get("brand-hover") ?? "")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", lightTokens.get("brand-pressed") ?? "")).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(lightTokens.get("brand-text") ?? "", lightTokens.get("background") ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(lightTokens.get("brand-text") ?? "", lightTokens.get("brand-tint") ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(lightTokens.get("ring") ?? "", lightTokens.get("background") ?? ""),
    ).toBeGreaterThanOrEqual(3);
    expect(contrast("#ffffff", lightTokens.get("destructive") ?? "")).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        lightTokens.get("destructive-text") ?? "",
        lightTokens.get("destructive-tint") ?? "",
      ),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(lightTokens.get("success-text") ?? "", lightTokens.get("success-tint") ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(lightTokens.get("warning-text") ?? "", lightTokens.get("warning-tint") ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(
        lightTokens.get("unconfirmed-text") ?? "",
        lightTokens.get("unconfirmed-tint") ?? "",
      ),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it.each(Object.entries(designTokens.shadows))(
    "gives light --%s the measured value %s",
    (name, value) => {
      expect(lightTokens.get(name)).toBe(value);
    },
  );

  it.each(designTokens.codeSyntax)(
    "gives light --$token the value $hex and passes WCAG 4.5:1 on muted",
    ({ hex, minContrastOnMuted, token }) => {
      expect(lightTokens.get(token)).toBe(hex);
      const measured = contrast(hex, lightTokens.get("muted") ?? "");

      expect(measured).toBeGreaterThanOrEqual(4.5);
      expect(Math.floor(measured * 10) / 10).toBe(minContrastOnMuted);
    },
  );
});

describe("design-tokens.ts and tokens.css (dark mode)", () => {
  it.each(Object.entries(designTokens.darkNeutrals))(
    "gives dark --%s the neutral value %s",
    (name, value) => {
      expect(darkTokens.get(name)).toBe(value);
    },
  );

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
    expect(contrast("#ffffff", darkTokens.get("brand") ?? "")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", darkTokens.get("brand-hover") ?? "")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#ffffff", darkTokens.get("brand-pressed") ?? "")).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(darkTokens.get("brand-text") ?? "", darkTokens.get("popover") ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(darkTokens.get("brand-text") ?? "", darkTokens.get("brand-tint") ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(darkTokens.get("ring") ?? "", darkTokens.get("popover") ?? ""),
    ).toBeGreaterThanOrEqual(3);
    expect(contrast("#ffffff", darkTokens.get("destructive") ?? "")).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(darkTokens.get("destructive-text") ?? "", darkTokens.get("destructive-tint") ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(darkTokens.get("success-text") ?? "", darkTokens.get("success-tint") ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(darkTokens.get("warning-text") ?? "", darkTokens.get("warning-tint") ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(darkTokens.get("unconfirmed-text") ?? "", darkTokens.get("unconfirmed-tint") ?? ""),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it.each(Object.entries(designTokens.darkShadows))(
    "gives dark --%s the measured value %s",
    (name, value) => {
      expect(darkTokens.get(name)).toBe(value);
    },
  );

  it.each(designTokens.darkCodeSyntax)(
    "gives dark --$token the value $hex and passes WCAG 4.5:1 on dark muted",
    ({ hex, minContrastOnMuted, token }) => {
      expect(darkTokens.get(token)).toBe(hex);
      const measured = contrast(hex, darkTokens.get("muted") ?? "");

      expect(measured).toBeGreaterThanOrEqual(4.5);
      expect(Math.floor(measured * 10) / 10).toBe(minContrastOnMuted);
    },
  );
});

describe("tooltip and keycap text on --popover", () => {
  it.each([
    ["light", lightTokens],
    ["dark", darkTokens],
  ] as const)("passes WCAG AA (>= 4.5:1) in %s mode", (_mode, tokens) => {
    const popover = tokens.get("popover") ?? "";

    for (const ink of ["popover-foreground", "ink-subtle"]) {
      expect(contrast(tokens.get(ink) ?? "", popover), ink).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("text field borders on --card", () => {
  it.each([
    ["light", lightTokens],
    ["dark", darkTokens],
  ] as const)("makes --input-hover a stronger edge than --input in %s mode", (_mode, tokens) => {
    const card = tokens.get("card") ?? "";
    const rest = contrast(tokens.get("input") ?? "", card);
    const hover = contrast(tokens.get("input-hover") ?? "", card);

    // The hover border is a cue on top of the rest border and the label,
    // never the field's only boundary, so it is not held to 3:1 (DESIGN.md,
    // Form controls); focus adds the --brand-focus outline, which is.
    expect(hover).toBeGreaterThan(rest);
    expect(contrast(tokens.get("brand-focus") ?? "", card)).toBeGreaterThanOrEqual(3);
  });
});

// A `color-mix(in oklab, var(--foreground) N%, transparent)` tint is
// `--foreground` at N% opacity; the browser lays it over the surface below.
const tintPercent = (value: string): number =>
  Number(
    /^color-mix\(in oklab, var\(--foreground\) (?<percent>[\d.]+)%, transparent\)$/u.exec(value)
      ?.groups?.["percent"] ?? Number.NaN,
  );

const overlay = (ink: string, percent: number, surface: string): string => {
  const channels = (hex: string) =>
    [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  const [inkChannels, surfaceChannels] = [channels(ink), channels(surface)];

  return `#${surfaceChannels
    .map((channel, index) =>
      Math.round(channel + ((inkChannels[index] ?? 0) - channel) * (percent / 100))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
};

describe("control tints over every surface", () => {
  it.each([
    ["light", lightTokens, designTokens.controlFillPercent.light],
    ["dark", darkTokens, designTokens.controlFillPercent.dark],
  ] as const)(
    "shows hover and pressed on canvas, card and popover in %s mode",
    (_mode, tokens, percent) => {
      const ink = tokens.get("foreground") ?? "";
      const hover = tintPercent(tokens.get("control-hover") ?? "");
      const pressed = tintPercent(tokens.get("control-pressed") ?? "");

      expect(hover).toBe(percent.hover);
      expect(pressed).toBe(percent.pressed);

      for (const name of ["canvas", "card", "popover"]) {
        const surface = tokens.get(name) ?? "";
        const hovered = overlay(ink, hover, surface);
        const held = overlay(ink, pressed, surface);

        // The tint is visible on the bare surface, pressed more than hovered,
        // and the button's text stays readable on it.
        expect(contrast(hovered, surface), `hover on ${name}`).toBeGreaterThanOrEqual(1.1);
        expect(contrast(held, surface), `pressed on ${name}`).toBeGreaterThanOrEqual(1.18);
        expect(contrast(held, surface)).toBeGreaterThan(contrast(hovered, surface));

        for (const text of ["foreground", "ink-muted"]) {
          expect(
            contrast(tokens.get(text) ?? "", held),
            `${text} on ${name}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );
});

describe("a tab's count", () => {
  it.each([
    ["light", lightTokens, ["#ffffff", "canvas", "surface-1", "card", "popover"]],
    ["dark", darkTokens, ["canvas", "surface-1", "card", "popover"]],
  ] as const)(
    "keeps --ink-muted over 4.5:1 at rest, under the pointer and on the pressed fill in %s mode",
    (_mode, tokens, surfaces) => {
      // `uiTabs` sets a tab's count in --ink-muted (DESIGN.md, Tabs and
      // segmented controls), the same in a current tab as at rest.
      const ink = tokens.get("foreground") ?? "";
      const count = tokens.get("ink-muted") ?? "";
      const hover = tintPercent(tokens.get("control-hover") ?? "");
      const pressed = tintPercent(tokens.get("control-pressed") ?? "");

      for (const name of surfaces) {
        const surface = name.startsWith("#") ? name : (tokens.get(name) ?? "");

        for (const [state, fill] of [
          ["rest", surface],
          ["hover", overlay(ink, hover, surface)],
          ["pressed", overlay(ink, pressed, surface)],
        ] as const) {
          expect(contrast(count, fill), `${state} on ${name}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );
});

describe("dialog answers, toggles and toast icons", () => {
  it.each([
    ["light", lightTokens, designTokens.destructive],
    ["dark", darkTokens, designTokens.darkDestructive],
  ] as const)(
    "keeps the destructive ramp in lockstep and white text on its fills over 4.5:1 in %s mode",
    (_mode, tokens, ramp) => {
      for (const [name, value] of Object.entries(ramp)) {
        expect(tokens.get(name), name).toBe(value);
      }

      for (const fill of ["destructive", "destructive-hover"]) {
        expect(contrast("#ffffff", tokens.get(fill) ?? ""), fill).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it.each([
    ["light", lightTokens],
    ["dark", darkTokens],
  ] as const)(
    "draws the unchecked checkbox border and the toast icons over 3:1 on every surface they sit on in %s mode",
    (_mode, tokens) => {
      // A checkbox sits on a card, a popover, the canvas or a selected row
      // (--brand-tint); WCAG 1.4.11 asks 3:1 for its border.
      for (const surface of ["card", "popover", "background", "brand-tint"]) {
        expect(
          contrast(tokens.get("ink-tertiary") ?? "", tokens.get(surface) ?? ""),
          `checkbox border on ${surface}`,
        ).toBeGreaterThanOrEqual(3);
      }

      // A checked checkbox: its --brand fill against the card, and its white check.
      expect(contrast(tokens.get("brand") ?? "", tokens.get("card") ?? "")).toBeGreaterThanOrEqual(
        3,
      );
      expect(contrast("#ffffff", tokens.get("brand") ?? "")).toBeGreaterThanOrEqual(3);

      for (const icon of ["success-text", "warning-text", "destructive-text", "ink-tertiary"]) {
        expect(
          contrast(tokens.get(icon) ?? "", tokens.get("popover") ?? ""),
          `${icon} toast icon`,
        ).toBeGreaterThanOrEqual(3);
      }
    },
  );
});

// A token's colour in a mode: `var(--other)` follows the reference, read in
// the same mode first (a dark block overrides the light one's value).
const resolved = (tokens: ReadonlyMap<string, string>, name: string): string => {
  const value = tokens.get(name) ?? lightTokens.get(name) ?? "";
  const reference = /^var\(--(?<other>[a-z0-9-]+)\)$/u.exec(value)?.groups?.["other"];

  return reference === undefined ? value : resolved(tokens, reference);
};

describe("a data row's keyboard cursor", () => {
  it.each([
    ["light", lightTokens],
    ["dark", darkTokens],
  ] as const)(
    "keeps its ring over 3:1 on the row's fill, the panel and a selected neighbour in %s mode",
    (_mode, tokens) => {
      // DESIGN.md, Data lists: the cursor's ring is the list's focus
      // indicator (WCAG 1.4.11, 2.4.7). Inside it the row's fill, or the
      // brand tint when the row is selected; outside it the panel's --card
      // or the next row's selected tint.
      const ring = resolved(tokens, "workspace-row-cursor-ring");

      expect(ring).toBe(resolved(tokens, "brand-focus"));
      for (const name of ["workspace-row-fill", "card", "brand-tint"]) {
        expect(contrast(ring, resolved(tokens, name)), name).toBeGreaterThanOrEqual(3);
      }
    },
  );
});

describe("composer dialog tokens", () => {
  it("keeps composer dialog geometry tokens in tokens.css in lockstep with design-tokens.ts", () => {
    expect(lightTokens.get("composer-dialog-width")).toBe(
      `${designTokens.composerDialogPx.width}px`,
    );
    expect(lightTokens.get("composer-dialog-header-height")).toBe(
      `${designTokens.composerDialogPx.headerHeight}px`,
    );
    expect(lightTokens.get("composer-dialog-top")).toBe(`${designTokens.composerDialogPx.topVh}vh`);
    expect(lightTokens.get("composer-dialog-max-height")).toBe(
      `calc(100dvh - ${designTokens.composerDialogPx.maxHeightOffsetVh}vh)`,
    );
    expect(lightTokens.get("radius-composer")).toBe(`${designTokens.radiiPx.composer}px`);
    expect(designTokens.composerDialogPx.radius).toBe(designTokens.radiiPx.composer);
  });
});
