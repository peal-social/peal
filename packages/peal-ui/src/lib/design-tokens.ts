/**
 * Executable single source of truth for Peal's dual-theme design tokens,
 * light and dark surface/ink/hairline/brand/semantic ladders, brand-field
 * geometry, syntax colours, radii, typography, and control heights.
 *
 * `packages/peal-ui/test/tokens.test.ts`, `heights.test.ts`, and
 * `packages/peal-emails/test/theme.test.ts` assert that `DESIGN.md`,
 * `tokens.css`, UI primitives/recipes, dual-mode WCAG AA contrast ratios,
 * and email inline styles stay in lockstep with these typed values.
 */

export const neutrals = {
  accent: "#efeeec",
  background: "#fafaf9",
  border: "#e7e5e4",
  card: "#ffffff",
  foreground: "#0c0a09",
  "hairline-tertiary": "#efeeec",
  "ink-muted": "#44403c",
  "ink-subtle": "#57534e",
  "ink-tertiary": "#716b66",
  input: "#d6d3d1",
  muted: "#f5f5f4",
  "muted-foreground": "#716b66",
  popover: "#ffffff",
  secondary: "#f5f5f4",
} as const;

export const darkNeutrals = {
  accent: "#1d202d",
  background: "#090a0f",
  border: "#252836",
  card: "#101219",
  foreground: "#f5f5f4",
  "hairline-tertiary": "#1a1d28",
  "ink-muted": "#c2c6d6",
  "ink-subtle": "#a3a8bc",
  "ink-tertiary": "#9298ae",
  input: "#35394b",
  muted: "#161923",
  "muted-foreground": "#a3a8bc",
  popover: "#222636",
  secondary: "#161923",
} as const;

export const brand = {
  brand: "#415eee",
  "brand-focus": "#415eee",
  "brand-hover": "#2f47c9",
  "brand-pressed": "#22339a",
  "brand-text": "#2f47c9",
  "brand-tint": "#e8ecfd",
  lavender: "#b9a6ff",
  sun: "#ffca00",
} as const;

export const darkBrand = {
  brand: "#415eee",
  "brand-focus": "#6b84ff",
  "brand-hover": "#4b67f4",
  "brand-pressed": "#3551dc",
  "brand-text": "#8da4ff",
  "brand-tint": "#16204a",
  lavender: "#b9a6ff",
  sun: "#ffca00",
} as const;

export const destructive = {
  destructive: "#d92d20",
  "destructive-text": "#b42318",
  "destructive-tint": "#fef2f2",
} as const;

export const darkDestructive = {
  destructive: "#d92d20",
  "destructive-text": "#fca5a5",
  "destructive-tint": "#3a1518",
} as const;

export const semantic = {
  success: "#16a34a",
  "success-text": "#166534",
  "success-tint": "#ecfdf3",
  unconfirmed: "#a8a29e",
  "unconfirmed-text": "#57534e",
  "unconfirmed-tint": "#f5f5f4",
  warning: "#e0a800",
  "warning-text": "#854d0e",
  "warning-tint": "#fef9c3",
} as const;

export const darkSemantic = {
  success: "#22c55e",
  "success-text": "#4ade80",
  "success-tint": "#102b1d",
  unconfirmed: "#7d8398",
  "unconfirmed-text": "#a3a8bc",
  "unconfirmed-tint": "#1d202d",
  warning: "#f59e0b",
  "warning-text": "#fbbf24",
  "warning-tint": "#30240c",
} as const;

export const charts = {
  "chart-1": "#415eee",
  "chart-2": "#b9a6ff",
  "chart-3": "#ffca00",
  "chart-4": "#22339a",
  "chart-5": "#716b66",
} as const;

export const darkCharts = {
  "chart-1": "#6b84ff",
  "chart-2": "#b9a6ff",
  "chart-3": "#ffca00",
  "chart-4": "#8da4ff",
  "chart-5": "#9298ae",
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

export const darkCodeSyntax: readonly CodeSyntaxToken[] = [
  { hex: "#f5f5f4", minContrastOnMuted: 16, token: "code-foreground" },
  { hex: "#9298ae", minContrastOnMuted: 6.1, token: "code-comment" },
  { hex: "#a3a8bc", minContrastOnMuted: 7.4, token: "code-punctuation" },
  { hex: "#8da4ff", minContrastOnMuted: 7.4, token: "code-keyword" },
  { hex: "#6ee7a0", minContrastOnMuted: 11.3, token: "code-string" },
  { hex: "#c8b8ff", minContrastOnMuted: 9.8, token: "code-constant" },
  { hex: "#ffd75e", minContrastOnMuted: 12.6, token: "code-type" },
  { hex: "#fca5a5", minContrastOnMuted: 9.2, token: "code-deleted" },
];

export const radiusPx = 8;

export const radiiPx = {
  frame: 16,
  lg: 12,
  md: 8,
  sm: 6,
  xs: 4,
} as const;

export const controlHeightsPx = {
  control: 32,
  search: 38,
  small: 30,
  touchMin: 44,
} as const;

export const workspaceGeometryPx = {
  canvasGutter: 8,
  filterPillHeight: 28,
  groupHeaderHeight: 36,
  inspectorWidth: 380,
  labelPillHeight: 24,
  locationBarHeight: 44,
  navItemHeight: 28,
  navSectionHeight: 28,
  railCollapsedWidth: 52,
  railWidth: 244,
  rowHeight: 44,
  splitListWidth: 400,
  viewBarHeight: 44,
} as const;

export const motionMs = {
  highlightIn: 0,
  highlightOut: 150,
  quick: 100,
  regular: 250,
  slow: 350,
} as const;

export const motionEasing = {
  outQuad: "cubic-bezier(0.25, 0.46, 0.45, 0.94)",
} as const;

export const designTokens = {
  brand,
  charts,
  codeSyntax,
  controlHeightsPx,
  darkBrand,
  darkCharts,
  darkCodeSyntax,
  darkDestructive,
  darkNeutrals,
  darkSemantic,
  destructive,
  emailColors,
  fieldBase,
  fieldGlows,
  fieldGrainOpacity,
  fieldOverlays,
  motionEasing,
  motionMs,
  neutrals,
  radiiPx,
  radiusPx,
  semantic,
  stateDots,
  workspaceGeometryPx,
} as const;
