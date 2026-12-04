/**
 * Executable single source of truth for Peal's design tokens, palette,
 * brand-field geometry, syntax colours, radii, and control heights.
 *
 * `packages/peal-ui/test/tokens.test.ts`, `heights.test.ts`, and
 * `packages/peal-emails/test/theme.test.ts` assert that `tokens.css`,
 * UI primitives/recipes, WCAG contrast ratios, and email inline styles
 * match these typed values.
 */

export const neutrals = {
  accent: "#efeeec",
  background: "#fafaf9",
  border: "#e7e5e4",
  card: "#ffffff",
  foreground: "#0c0a09",
  input: "#d6d3d1",
  muted: "#f5f5f4",
  "muted-foreground": "#716b66",
  popover: "#ffffff",
  secondary: "#f5f5f4",
} as const;

export const brand = {
  brand: "#415eee",
  "brand-hover": "#2f47c9",
  "brand-text": "#2f47c9",
  "brand-tint": "#e8ecfd",
  lavender: "#b9a6ff",
  sun: "#ffca00",
} as const;

export const destructive = {
  destructive: "#d92d20",
  "destructive-text": "#b42318",
} as const;

export const stateDots = {
  approval: "#e0a800",
  failed: "#d92d20",
  published: "#16a34a",
  scheduled: "#415eee",
  unconfirmed: "#a8a29e",
} as const;

export const emailColors = {
  brandText: brand["brand-text"],
  canvas: neutrals.background,
  hairline: neutrals.border,
  ink: neutrals.foreground,
  muted: neutrals["muted-foreground"],
  onInk: neutrals.background,
  quiet: neutrals.muted,
  surface: neutrals.card,
} as const;

export const fieldBase =
  "radial-gradient(120% 140% at 50% 50%, #1e2d8c 0%, #16206a 60%, #0f1650 100%)";

export interface FieldGlow {
  readonly blend: "normal" | "screen";
  readonly blur: number;
  readonly colour: string;
  readonly height: number;
  readonly opacity: number;
  readonly token: "blue" | "halo" | "lavender" | "lavender-deep" | "sun";
  readonly width: number;
  readonly x: string;
  readonly y: string;
}

export const fieldGlows: readonly FieldGlow[] = [
  {
    blend: "normal",
    blur: 0.07,
    colour: "#415eee",
    height: 0.32,
    opacity: 0.9,
    token: "blue",
    width: 0.55,
    x: "50%",
    y: "55%",
  },
  {
    blend: "screen",
    blur: 0.07,
    colour: "#b9a6ff",
    height: 0.26,
    opacity: 0.85,
    token: "lavender",
    width: 0.42,
    x: "92%",
    y: "0%",
  },
  {
    blend: "screen",
    blur: 0.07,
    colour: "#8e86fa",
    height: 0.2,
    opacity: 0.55,
    token: "lavender-deep",
    width: 0.3,
    x: "6%",
    y: "8%",
  },
  {
    blend: "screen",
    blur: 0.07,
    colour: "#b9a6ff",
    height: 0.26,
    opacity: 0.7,
    token: "halo",
    width: 0.42,
    x: "84%",
    y: "104%",
  },
  {
    blend: "normal",
    blur: 0.05,
    colour: "#ffca00",
    height: 0.13,
    opacity: 1,
    token: "sun",
    width: 0.24,
    x: "87%",
    y: "108%",
  },
];

export const fieldOverlays = {
  "field-caption": 60,
  "field-rail": 16,
  "field-tick": 55,
} as const;

export const fieldGrainOpacity = 0.32;

export interface CodeSyntaxToken {
  readonly hex: string;
  readonly minContrastOnMuted: number;
  readonly token:
    | "code-comment"
    | "code-constant"
    | "code-deleted"
    | "code-foreground"
    | "code-keyword"
    | "code-punctuation"
    | "code-string"
    | "code-type";
}

export const codeSyntax: readonly CodeSyntaxToken[] = [
  { hex: "#0c0a09", minContrastOnMuted: 18.1, token: "code-foreground" },
  { hex: "#716b66", minContrastOnMuted: 4.8, token: "code-comment" },
  { hex: "#716b66", minContrastOnMuted: 4.8, token: "code-punctuation" },
  { hex: "#2f47c9", minContrastOnMuted: 6.7, token: "code-keyword" },
  { hex: "#166534", minContrastOnMuted: 6.5, token: "code-string" },
  { hex: "#5b45c7", minContrastOnMuted: 6.1, token: "code-constant" },
  { hex: "#7a5b00", minContrastOnMuted: 5.7, token: "code-type" },
  { hex: "#b42318", minContrastOnMuted: 6, token: "code-deleted" },
];

export const radiusPx = 8;

export const controlHeightsPx = {
  control: 34,
  search: 38,
  small: 30,
} as const;

export const designTokens = {
  brand,
  codeSyntax,
  controlHeightsPx,
  destructive,
  emailColors,
  fieldBase,
  fieldGlows,
  fieldGrainOpacity,
  fieldOverlays,
  neutrals,
  radiusPx,
  stateDots,
} as const;
