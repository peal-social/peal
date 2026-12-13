import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const stylesDir = path.resolve(import.meta.dirname, "../src/styles");

type Rgb = readonly [number, number, number];

const parseVarBlock = (block: string): ReadonlyMap<string, string> => {
  const vars = new Map<string, string>();
  for (const match of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/giu)) {
    const name = match[1];
    const value = match[2];
    if (name !== undefined && value !== undefined) {
      vars.set(name.trim(), value.trim());
    }
  }
  return vars;
};

const hexToRgb = (hex: string): Rgb => {
  const clean = hex.trim().replace(/^#/u, "");
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
};

// CIE LCH(ab) -> sRGB conversion (D65) for real WCAG luminance verification.
const lchToRgb = (L: number, C: number, H: number): Rgb => {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);

  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;

  const inv = (t: number) => (t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29));

  const X = 0.95047 * inv(fx);
  const Y = 1.0 * inv(fy);
  const Z = 1.08883 * inv(fz);

  const rLin = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  const gLin = -0.969266 * X + 1.8760108 * Y + 0.041556 * Z;
  const bLin = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;

  const gamma = (c: number) => {
    const clamped = Math.max(0, Math.min(1, c));
    const s = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;
    return Math.round(s * 255);
  };

  return [gamma(rLin), gamma(gLin), gamma(bLin)];
};

const parseColor = (raw: string, baseBg: Rgb): Rgb => {
  const trimmed = raw.trim();
  if (trimmed.startsWith("#")) {
    return hexToRgb(trimmed);
  }
  const lchMatch = /^lch\(\s*([\d.]+)%?\s+([\d.]+)\s+([\d.]+)\s*\)$/iu.exec(trimmed);
  if (lchMatch !== null) {
    return lchToRgb(Number(lchMatch[1]), Number(lchMatch[2]), Number(lchMatch[3]));
  }
  const mixMatch =
    /^color-mix\(\s*in srgb,\s*(#[0-9a-f]{6})\s+([\d.]+)%,\s*transparent\s*\)$/iu.exec(trimmed);
  if (mixMatch !== null) {
    const fg = hexToRgb(mixMatch[1] ?? "#000000");
    const alpha = Number(mixMatch[2]) / 100;
    return [
      Math.round(fg[0] * alpha + baseBg[0] * (1 - alpha)),
      Math.round(fg[1] * alpha + baseBg[1] * (1 - alpha)),
      Math.round(fg[2] * alpha + baseBg[2] * (1 - alpha)),
    ];
  }
  throw new Error(`Unsupported color token syntax in test: ${raw}`);
};

const relativeLuminance = ([r, g, b]: Rgb): number => {
  const linear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
};

const contrastRatio = (fg: Rgb, bg: Rgb): number => {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

describe("peal-web design tokens WCAG 2.1 AA contrast", () => {
  const tokensCss = readFileSync(path.join(stylesDir, "tokens.css"), "utf-8");
  const [lightBlock = "", darkBlock = ""] = tokensCss.split(":root.dark");
  const light = parseVarBlock(lightBlock);
  const dark = parseVarBlock(darkBlock);

  const checkTheme = (name: string, vars: ReadonlyMap<string, string>) => {
    const get = (key: string): string => {
      const value = vars.get(key);
      if (value === undefined) {
        throw new Error(`Missing ${key} in ${name} theme`);
      }
      return value;
    };

    const canvas = parseColor(get("--peal-canvas"), [255, 255, 255]);
    const subtle = parseColor(get("--peal-surface-subtle"), canvas);
    const input = parseColor(get("--peal-surface-input"), canvas);
    const overlay = parseColor(get("--peal-surface-overlay"), canvas);

    // Body inks >= 4.5:1 on canvas, subtle cards, inputs, and overlay popovers
    for (const inkKey of ["--peal-ink-primary", "--peal-ink-secondary", "--peal-ink-tertiary"]) {
      const ink = parseColor(get(inkKey), canvas);
      expect(contrastRatio(ink, canvas), `${name} ${inkKey} on canvas`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ink, subtle), `${name} ${inkKey} on subtle`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ink, input), `${name} ${inkKey} on input`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(ink, overlay), `${name} ${inkKey} on overlay`).toBeGreaterThanOrEqual(
        4.5,
      );
    }

    // Primary & destructive buttons >= 4.5:1 with foreground text
    const accentFg = parseColor(get("--peal-accent-foreground"), canvas);
    const accentBg = parseColor(get("--peal-accent"), canvas);
    const accentHover = parseColor(get("--peal-accent-hover"), canvas);
    const dangerBg = parseColor(get("--peal-danger"), canvas);

    expect(contrastRatio(accentFg, accentBg), `${name} primary button`).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(accentFg, accentHover), `${name} primary hover`).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(
      contrastRatio([255, 255, 255], dangerBg),
      `${name} destructive button`,
    ).toBeGreaterThanOrEqual(4.5);

    // Status & brand soft badges >= 4.5:1
    for (const [textKey, bgKey] of [
      ["--peal-accent-text", "--peal-accent-soft"],
      ["--peal-success-text", "--peal-success-soft"],
      ["--peal-warning-text", "--peal-warning-soft"],
      ["--peal-danger-text", "--peal-danger-soft"],
    ] as const) {
      const bg = parseColor(get(bgKey), canvas);
      const fg = parseColor(get(textKey), canvas);
      expect(contrastRatio(fg, bg), `${name} ${textKey} on ${bgKey}`).toBeGreaterThanOrEqual(4.5);
    }

    const chrome = parseColor(get("--peal-chrome"), canvas);

    // Form control border & Switch track >= 3:1 against canvas, subtle, chrome, overlay, and white thumb (WCAG SC 1.4.11)
    const controlBorder = parseColor(get("--peal-border-control"), canvas);
    expect(
      contrastRatio(controlBorder, canvas),
      `${name} control border on canvas`,
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrastRatio(controlBorder, subtle),
      `${name} control border on subtle`,
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrastRatio(controlBorder, chrome),
      `${name} control border on chrome`,
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrastRatio(controlBorder, overlay),
      `${name} control border on overlay`,
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrastRatio([255, 255, 255], controlBorder),
      `${name} switch white thumb on control track`,
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrastRatio(accentBg, overlay),
      `${name} brand accent on overlay`,
    ).toBeGreaterThanOrEqual(3);
  };

  it("satisfies WCAG 2.1 AA contrast in Light mode and anchors Peal brand accent", () => {
    expect(light.get("--peal-accent")).toBe("#415eee");
    checkTheme("light", light);
  });

  it("satisfies WCAG 2.1 AA contrast in Dark mode", () => {
    checkTheme("dark", dark);
  });
});
