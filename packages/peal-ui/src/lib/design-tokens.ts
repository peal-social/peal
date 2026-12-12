/**
 * Executable single source of truth for Peal's dual-theme design tokens,
 * light and dark surface/ink/hairline/brand/semantic ladders, brand-field
 * geometry, syntax colours, radii, typography, shadows, overlay placement,
 * motion, and control heights.
 *
 * `packages/peal-ui/test/tokens.test.ts` checks that the neutrals match
 * `tokens.css` (the browser theme-color reads them) and that both modes meet
 * WCAG AA contrast.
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
  "input-hover": "#b8b4b1",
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
  "input-hover": "#515669",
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
  "destructive-hover": "#b42318",
  "destructive-text": "#b42318",
  "destructive-tint": "#fef2f2",
} as const;

export const darkDestructive = {
  destructive: "#d92d20",
  "destructive-hover": "#b42318",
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
  composer: 21,
  frame: 16,
  highlight: 8,
  keycap: 3,
  lg: 12,
  md: 8,
  overlay: 12,
  /** The agent's composer card and the person's messages (DESIGN.md, Agent). */
  prompt: 15,
  /** The segmented control and its items (DESIGN.md, Tabs and segmented controls). */
  segmented: 5,
  sm: 6,
  xs: 4,
} as const;

/**
 * DESIGN.md's type scale: Geist sizes optically matched to the measured sizes
 * (x 1.024, cap height 0.710em against 0.727em), each with the measured line
 * box. globals.css exposes them as `text-micro` … `text-title1`.
 */
export const typeScalePx = {
  large: { lineHeight: 21.8, size: 18.4 },
  micro: { lineHeight: 13.3, size: 11.25 },
  mini: { lineHeight: 14.5, size: 12.3 },
  regular: { lineHeight: 18.2, size: 15.35 },
  small: { lineHeight: 15.7, size: 13.3 },
  title1: { lineHeight: 43.6, size: 36.9 },
  title2: { lineHeight: 29, size: 24.6 },
  title3: { lineHeight: 24.2, size: 20.5 },
} as const;

/**
 * The scale step each workspace text utility in globals.css reads
 * (DESIGN.md, Typography, "Workspace utilities").
 */
export const textUtilitiesScale = {
  "text-modal-title": "large",
  "text-ui": "small",
  "text-ui-id": "small",
  "text-ui-lg": "regular",
  "text-ui-xs": "mini",
} as const satisfies Record<string, keyof typeof typeScalePx>;

/**
 * Line heights outside the scale: `copy` (`leading-copy`) for text that wraps,
 * since the scale's line heights are single-line UI boxes.
 */
export const lineHeights = {
  copy: 1.45,
} as const;

export const fontWeights = {
  medium: 500,
  normal: 450,
  semibold: 600,
} as const;

export const controlHeightsPx = {
  control: 32,
  search: 38,
  small: 30,
  toolbar: 28,
  touchMin: 44,
} as const;

/**
 * The ink tints that secondary, outline and ghost buttons and the select
 * trigger take over whatever surface they sit on (DESIGN.md, Form controls):
 * `--control-hover` and `--control-pressed` mix this percentage of
 * `--foreground` with transparent.
 */
export const controlFillPercent = {
  dark: { hover: 6, pressed: 10 },
  light: { hover: 5, pressed: 8 },
} as const;

/**
 * Buttons, text fields, the select trigger and the search field
 * (DESIGN.md, Form controls).
 */
export const formControlPx = {
  /** Primary, secondary and outline buttons at the default size. */
  button: { gap: 4, height: 32, paddingX: 12 },
  /** A 28px icon button with a 14px icon. */
  iconButton: { height: 28, icon: 14 },
  /** "Read more": an inline link button on a mini line. */
  inlineLink: { paddingX: 4, paddingY: 1, radius: 8 },
  /** Text inputs and textareas. */
  input: { border: 1, height: 32, paddingX: 12, paddingY: 6, radius: 8 },
  /** The 44px pill (`uiButton` size `xl`): the signed-out pages' actions. */
  largeButton: { gap: 6, height: 44, paddingX: 18 },
  /** The 44px text input (`uiInput` size `large`): the signed-out pages' fields. */
  largeInput: { border: 1, height: 44, paddingX: 12, radius: 10 },
  /** The search field: a 28px pill with its icon inside, at the start. */
  searchField: {
    height: 28,
    icon: 14,
    iconStart: 12,
    paddingEnd: 25,
    paddingStart: 32,
    paddingY: 6,
  },
  /** The select trigger: borderless, its chevron 11px from the end. */
  selectTrigger: {
    chevron: 10,
    chevronEnd: 11,
    height: 30,
    paddingEnd: 28,
    paddingStart: 10,
    paddingY: 1,
    radius: 8,
  },
  /** A row's action (size 2xs): a 24px pill, a little less padding before its 12px icon. */
  rowButton: { gap: 4, height: 24, icon: 12, paddingEnd: 8, paddingStart: 6 },
  /** Toolbar text buttons (sizes sm and xs): 28px, a little less padding before the icon. */
  toolbarButton: { gap: 4, height: 28, icon: 14, paddingEnd: 10, paddingStart: 8 },
} as const;

/** The settings page, its cards and rows (DESIGN.md, Settings layout). */
export const settingsPx = {
  card: { radius: 10, width: 640 },
  columnWidth: 608,
  /** The space between one section's card and the next section's heading. */
  groupGap: 44,
  /** From a heading (or the page title) to its card. */
  headingGap: 12,
  /** From an alert at the top of the page to what follows it (the title). */
  alertGap: 12,
  /** The default width of a text input in a row, once the card is `rowBreakpoint` wide. */
  inputWidth: 256,
  row: { dividerInset: 16, gap: 12, minHeight: 64, minHeightSingleLine: 60, padding: 16 },
  /**
   * The card width (a container query, `@lg`) from which a row sets its label
   * and control side by side and a text input takes `inputWidth`.
   */
  rowBreakpoint: 512,
  /** From the page title to the first section's heading. */
  titleGap: 32,
  titleHeight: 32,
} as const;

/**
 * A detail page, such as a post's page (DESIGN.md, Detail pages). The page is
 * a size container: wider than `twoColumnsAbove` it sets the content column
 * (at most `contentWidth`) and the properties column (`propertiesWidth`)
 * side by side, `columnGap` apart and centred as a pair, `top` below the
 * location header; at that width and narrower, one column holds the
 * properties, then the content. Property rows are `propertyRow` tall with a
 * `propertyIcon` icon; section headings sit on a `sectionHeadingLineHeight`
 * line and the post's text on a `bodyLineHeight` line. The comment composer
 * is a card with `composerRadius` corners and a `sendButton` icon button.
 */
export const detailPagePx = {
  /** Under a comment, its answers: the hairline's distance from the column (the avatar's centre) and the padding after it. */
  answersPadding: 16,
  answersRule: 9,
  bodyLineHeight: 25.5,
  columnGap: 43,
  commentAvatar: 18,
  /** A comment row (`uiCommentRow`): its padding, reaching past the column, and the gap between its parts and between rows. */
  commentRow: { gap: 4, paddingX: 8, paddingY: 6 },
  composerRadius: 12,
  contentWidth: 620,
  paddingX: 24,
  propertiesWidth: 363,
  propertyHeadingPaddingX: 8,
  propertyIcon: 14,
  propertyRow: 28,
  sectionHeadingLineHeight: 23,
  /** What was sent back under a comment: the padding after its hairline. */
  sentReplyPadding: 12,
  sendButton: 28,
  top: 60,
  twoColumnsAbove: 800,
} as const;

/**
 * The workspace's Home (DESIGN.md, Home): one column at most `contentWidth`
 * wide, centred, `paddingX` from the panel's edges and `top` under the
 * location header once the page (a size container) is wider than `wideAbove`;
 * narrower, a detail page's one-column padding (`detailPagePx`). Sections are
 * `sectionGap` apart, as in settings.
 */
export const homePagePx = {
  contentWidth: 1080,
  /** The page title's line box, as a settings page title. */
  titleHeight: 32,
  /** The workspace mark above the title. */
  mark: 22,
  /** From the mark to the title's line box. */
  markGap: 24,
  /** From the title's line box to the description under it. */
  descriptionGap: 6,
  /** From the description to the first section. */
  headerGap: 32,
  paddingX: 56,
  quickActionIcon: 16,
  quickActionRow: 44,
  sectionGap: 44,
  /** The "Get started" block: a dashed `--hairline-strong` border. */
  setup: { actionGap: 8, paddingY: 48, radius: 12, textMaxWidth: 480 },
  /**
   * From the location header to the mark (`--home-top`), wider than
   * `wideAbove`: `10px` lower than a detail page's title (`detailPagePx.top`).
   */
  top: 70,
  wideAbove: 800,
} as const;

/**
 * A catalogue page, such as Connect a channel (DESIGN.md, Catalogue pages):
 * one column `columnWidth` wide, centred, `top` under the location header,
 * the title, its description `descriptionGap` under it, the search field
 * `searchGap` below that, then the sections, the first `firstSectionGap`
 * under the search and each next one `sectionGap` under the last card of the
 * one before; a section's label sits `labelGap` above its grid. The grid has
 * three columns `gridGap` apart; two once the page (a size container) is
 * `twoColumnsAtMost` wide or narrower, one at `oneColumnAtMost`. `item` is
 * a catalogue entry's page: its header, its meta row and its form.
 */
export const catalogPagePx = {
  card: {
    descriptionGap: 12,
    descriptionLineHeight: 15,
    descriptionLines: 4,
    icon: 20,
    minHeight: 156,
    nameGap: 8,
    padding: 16,
    radius: 10,
    tile: 36,
    tileRadius: 8,
  },
  columnWidth: 640,
  descriptionGap: 4,
  firstSectionGap: 48,
  gridGap: 16,
  item: {
    descriptionLineHeight: 23,
    formGap: 32,
    icon: 28,
    meta: {
      gap: 41,
      inset: 17,
      labelLineHeight: 18,
      pairGap: 32,
      valueLineHeight: 19.5,
    },
    nameGap: 16,
    tile: 48,
    top: 76,
  },
  labelGap: 15,
  oneColumnAtMost: 400,
  search: { height: 44, icon: 16, iconStart: 12, paddingEnd: 25, paddingStart: 36 },
  searchGap: 31,
  sectionGap: 64,
  top: 64,
  twoColumnsAtMost: 640,
} as const;

/**
 * The Studio editor, `/:ws/editor` (DESIGN.md, Studio editor): the view bar,
 * then a `toolRow`-tall tool row padded `toolRowPaddingX` at the sides, its
 * pills `toolGap` apart; under it the canvas column and, once the page (a
 * size container) is wider than `wideAbove`, the library pane beside it,
 * as wide as a detail page's properties column. The stage sits
 * `stagePadding` inside the canvas column, its corners `stageRadius`, at
 * most `stageMaxHeight` tall whatever the format; its clips follow as
 * `44px` list rows. The library's files are a grid of `libraryColumns`
 * square thumbnails `libraryGap` apart with `thumbnailRadius` corners.
 */
export const studioEditorPx = {
  libraryColumns: 2,
  libraryGap: 8,
  libraryWidth: 363,
  stageMaxHeight: 360,
  stagePadding: 24,
  stageRadius: 16,
  thumbnailRadius: 8,
  toolGap: 8,
  toolRow: 43,
  toolRowPaddingX: 16,
  wideAbove: 800,
} as const;

/**
 * An analytics widget (DESIGN.md, Analytics widgets): a card with the settings
 * card's surface, `cardRadius` corners and `cardPadding`, its header and body
 * `sectionGap` apart, on a grid `gridGap` apart. From a `wideFrom` card (a size
 * container) the header is one `headerHeight` line: the title, then `titleGap`
 * after it the selects (at most `selectMaxWidth` wide) and the `⋯`, `controlGap`
 * apart; the range line sits `rangeGap` under it. `wideFrom` leaves the title
 * at least `titleMinWidth` beside two selects at their widest and the `⋯`.
 * Narrower, the selects take a line `narrowControlsGap` under the range line.
 * A metric's value sits `metricGap` under its label, its change `deltaGap`
 * after it on its baseline.
 */
export const analyticsWidgetPx = {
  cardPadding: 16,
  cardRadius: 10,
  controlGap: 4,
  deltaGap: 8,
  gridGap: 16,
  headerHeight: 28,
  metricGap: 4,
  narrowControlsGap: 8,
  rangeGap: 2,
  sectionGap: 12,
  selectMaxWidth: 160,
  titleGap: 8,
  titleMinWidth: 84,
  wideFrom: 480,
} as const;

/**
 * The agent's page (DESIGN.md, Agent): one column at most `columnWidth`
 * wide, the composer card's `prompt` radius and insets, the suggestion rows
 * under it and the chat list's width, the sidebar's.
 */
export const agentPagePx = {
  /** The composer, the suggestions and a chat's messages, at most. */
  columnWidth: 700,
  composer: {
    minHeight: 110,
    /** The field's text and placeholder: `regular` on this line. */
    lineHeight: 24,
    /** The card's padding, around the field and the toolbar. */
    padding: 15,
    /** The field's text from the card's side, `4px` inside the padding. */
    textInsetX: 19,
    /** A picked skill: a pill this tall, padded `0 6px`, its `14px` icon. */
    pill: 24,
    pillPaddingX: 6,
    pillIcon: 14,
    sendButton: 28,
  },
  /** From a chat's composer to the panel's bottom. */
  bottom: 16,
  /** From the title and its description to the composer card. */
  headerGap: 24,
  /** The chat list in the Agent context: the contextual sidebar's width. */
  listWidth: 244,
  /** The agent's text in a chat, a detail page's body line. */
  replyLineHeight: 25.5,
  suggestion: { icon: 16, paddingX: 8, radius: 8, row: 44 },
  /** From the composer card to the suggestion rows. */
  suggestionsGap: 18,
  /** An approval in a chat: a card padded this much. */
  widgetPadding: 16,
} as const;

/**
 * The signed-out pages (`/login`, `/signup`, password reset, email
 * confirmation, invitations, `/device`) and the workspace creation form: one
 * centred column, no card (DESIGN.md, Signed-out pages).
 */
export const signedOutPx = {
  column: 288,
  /** Peal's mark at the top of the column. */
  mark: 48,
  /** From the mark to the title's line box. */
  markGap: 32,
  /** From the title (or the line under it) to the first control. */
  contentGap: 24,
  /** Between controls: 44px tall, so one starts every 60px. */
  controlGap: 16,
  controlPitch: 60,
  /** From a field's label to its input. */
  labelGap: 6,
  /** From the last control to the footer line, and from it to the language switch. */
  footerGap: 32,
  /** The column keeps this much of the viewport free on each side. */
  inset: 16,
  /** A list or a document (consent scopes, a contract request, a review link): the settings card's width. */
  documentColumn: 640,
  /** A partner's logo, in the mark's place on its hosted pages: 48px tall, at most this wide. */
  brandLogoMaxWidth: 176,
  /** A partner's accent, a line above its logo: width, height, gap to the logo. */
  brandAccent: { gap: 16, height: 4, width: 64 },
} as const;

/**
 * The Posts calendar (DESIGN.md, Calendar; `uiCalendarToolbar`,
 * `uiCalendarGrid`, `uiCalendarDay`, `calendarEventClass`, `CalendarMore`
 * in `peal-ui/effect/workspace/calendar`).
 */
export const calendarPx = {
  /** The toolbar line under the view bar, as tall as the view bar. */
  toolbarHeight: 43,
  toolbarPaddingX: 16,
  /** Above and below the toolbar's line, and between its lines when it wraps. */
  toolbarPaddingY: 6,
  /** Between the toolbar's controls. */
  controlGap: 8,
  /** Between the previous and next buttons. */
  shiftGap: 2,
  weekdayHeight: 28,
  /** A day's number sits this far from its cell's top and start. */
  dayInset: 8,
  /** The day number's box, and today's `--brand` circle. */
  dayNumber: 20,
  /** Inside the day number's box: a wider number widens it. */
  dayNumberPaddingX: 4,
  monthCellMinHeight: 112,
  weekCellMinHeight: 288,
  /** From the number's line to the first event. */
  eventsGap: 4,
  /** The events' inset from the cell's sides and bottom. */
  eventInset: 4,
  event: { dot: 6, gap: 2, height: 20, innerGap: 6, paddingX: 6, radius: 5 },
  /** How many events a day shows before its "+N" button. */
  eventsShown: { month: 3, week: 6 },
  /** The grid's least width: a narrower panel scrolls it sideways. */
  gridMinWidth: 640,
  /** The "+N" popover: `4px` below its button, like every popover. */
  more: { headingGap: 6, headingPaddingX: 6, maxHeight: 320, padding: 8, width: 288 },
  /** A tooltip that may be long (an event's) wraps within this width. */
  tooltipMaxWidth: 320,
} as const;

/**
 * The staff console (DESIGN.md, Staff console): the settings column
 * (`column`, the settings card's width), its blocks `blockGap` apart. A
 * search row's label sits `labelGap` above the `28px` search field, the
 * "Search" pill `searchButtonGap` after it; fields side by side are
 * `fieldGap` apart. A result row is at least `row.height` tall
 * (`row.twoLineHeight` with a sub-line), padded `row.paddingStart` and
 * `row.paddingEnd` across and `row.paddingY` above and below, its title and
 * its actions `row.gap` apart, the actions `row.actionGap` apart (Apply and
 * Close `row.pairGap`, Ban `row.dangerGap` after the others). The actions
 * wrap `row.wrapGap` under the title once it would be narrower than
 * `row.titleMinWidth`.
 */
export const staffConsolePx = {
  blockGap: 16,
  column: 640,
  fieldGap: 12,
  labelGap: 6,
  row: {
    actionGap: 6,
    dangerGap: 16,
    gap: 8,
    height: 44,
    pairGap: 8,
    paddingEnd: 12,
    paddingStart: 16,
    paddingY: 6,
    titleMinWidth: 192,
    twoLineHeight: 50,
    wrapGap: 6,
  },
  searchButtonGap: 8,
} as const;

export const keycapPx = {
  border: 1,
  /**
   * The keycaps inside a tooltip (DESIGN.md, Tooltips): smaller, so a
   * tooltip with keys is `31.2px` tall (`5 + 19.2 + 5 + 2` of border).
   */
  compact: {
    fontWeight: 400,
    height: 19.2,
    minWidth: 18,
    padding: 2,
    radius: 4,
  },
  fontSize: 12.3,
  fontWeight: 450,
  height: 23,
  lineHeight: 13.2,
  minWidth: 20,
  padding: 4,
  radius: 3,
} as const;

export const workspaceGeometryPx = {
  canvasGutter: 8,
  filterPillHeight: 28,
  groupHeaderHeight: 36,
  inspectorWidth: 380,
  labelPillHeight: 24,
  locationBarHeight: 43,
  navItemHeight: 28,
  navSectionHeight: 28,
  railWidth: 244,
  rowHeight: 44,
  rowInset: 8,
  splitListWidth: 400,
  viewBarHeight: 43,
} as const;

/**
 * A data list's rows and group headers (`uiDataList`, `uiDataRow`,
 * `uiDataGroupHeader`; DESIGN.md, Data lists). Rows sit edge to edge,
 * so one starts every `rowHeight`; their highlight is a `::before` inset
 * `rowInset` on each side, and its ring is `ring` wide, drawn inside it.
 */
export const dataListPx = {
  /**
   * The right column the date sits in, right-aligned on one line: as wide as
   * the date, and at least this.
   */
  dateColumnMin: 60,
  /**
   * A two-line entity row (the Channels list): its height, its padding, the
   * leading slot and the icon centred in it, the status column (in `ch` of
   * `mini`: "En attente de place" and its dot take `121.4px` of `15ch`,
   * `123.2px`) with its dot and the dot's gap, the date column (in `ch` of
   * `mini`: "Sept 30, 2026" is `82.3px`, `11ch` is `90.3px`), the row menu's
   * button and icon, and the column header's height; at `narrowPanel` and
   * narrower the header and the date column hide.
   */
  entityRow: {
    columnHeaderHeight: 30,
    /** A row that opens an item: its count pill, its height and side padding. */
    countPill: { height: 18, paddingX: 6 },
    dateColumnCh: 11,
    height: 50,
    leadingIcon: 16,
    leadingSlot: 24,
    /**
     * A row that opens an item: the brand dot of a waiting or unread item,
     * centred in a dot column after the highlight's inset, so the row's
     * start padding is the inset and the column.
     */
    linkPaddingStart: 24,
    marker: 6,
    markerColumn: 16,
    menuButton: 32,
    menuIcon: 16,
    narrowPanel: 640,
    paddingEnd: 12,
    paddingStart: 16,
    statusColumnCh: 15,
    statusDot: 6,
    statusGap: 6,
  },
  /** Between a row's columns, and between a group header's parts. */
  gap: 8,
  /** Between two groups: under the last row of one, above the next header. */
  groupGap: 4,
  groupHeader: {
    chevronHit: 20,
    chevronIcon: 16,
    createButton: 24,
    gap: 8,
    height: 36,
    paddingEnd: 8,
    paddingStart: 8,
    stateIcon: 14,
  },
  /**
   * The identifier's column, in `ch` of `text-ui-id`: the widest real
   * identifier, "POST-WMWM", is `84.4px` and `10ch` is `88.8px`.
   */
  idColumnCh: 10,
  /** From the row's edge to its first column (the checkbox's start). */
  paddingX: 16,
  ring: 1,
  /** The state icon's box (a status dot centred in it). */
  stateIcon: 14,
  /**
   * While the selection bar shows, the scroll padding (and the list's room
   * after its last row) that keeps a focused row clear of it; `coarse` on
   * coarse pointers, where its buttons are `44px`.
   */
  selectionBarClearance: { coarse: 88, fine: 72 },
} as const;

/**
 * The sidebar's rows and section headings (DESIGN.md, Workspace Geometry):
 * `28px` rows `1px` apart, so one row starts `29px` after the last, padded
 * `0 9px 0 6px` with a `6px` gap after the `14px` icon; section headings are
 * `28px` tall, padded `0 4px`, `8px` below what comes before them.
 */
export const sidebarPx = {
  gap: 6,
  icon: 14,
  paddingEnd: 9,
  paddingStart: 6,
  pitch: 29,
  rowGap: 1,
  sectionGapAbove: 8,
  sectionPaddingX: 4,
} as const;

/**
 * The settings sidebar (DESIGN.md, Workspace Geometry: Settings sidebar), on
 * every settings page in place of the workspace's own: a `28px` "Back to
 * app" pill `16px` from the rail's top and start, padded `0 12px 0 6px` with
 * a `6px` gap after its `14px` chevron; `12px` under it the raised `28px`
 * search field across the rail; then the groups, each `14px` below what comes
 * before it, a `22px` heading (its `small` line at the top, padded `0 10px`)
 * over rows on the main sidebar's `29px` pitch across the rail's `220px`,
 * padded `0 9px 0 11px` with an `8px` gap after the `14px` icon.
 */
export const settingsSidebarPx = {
  back: { gap: 6, height: 28, icon: 14, inset: 16, paddingEnd: 12, paddingStart: 6 },
  groupGapAbove: 14,
  heading: { height: 22, paddingX: 10 },
  row: { gap: 8, icon: 14, paddingEnd: 9, paddingStart: 11 },
  searchGap: 12,
  searchHeight: 28,
} as const;

/**
 * The icon rail (DESIGN.md, Workspace Geometry: Rail), `48px` wide on the
 * canvas with a `1px` hairline on its end edge: the workspace switcher (a
 * `24px` mark in a `38×32` button, radius `8px`) `14px` from the top and
 * `8px` from the start; the items, `32px` squares with radius `8px` and a
 * `14px` icon, from `59px` down on a `38px` pitch; at the bottom Help and
 * the account (a `24px` avatar in a `32px` round button), on the same
 * pitch, the last `3px` from the window's bottom.
 */
export const railPx = {
  account: { avatar: 24, size: 32 },
  bottomInset: 3,
  icon: 14,
  inset: 8,
  item: 32,
  itemsTop: 59,
  pitch: 38,
  radius: 8,
  switcher: { height: 32, mark: 24, top: 14, width: 38 },
  width: 48,
} as const;

/**
 * The contextual sidebar beside the rail (DESIGN.md, Workspace Geometry:
 * Contextual sidebar), `244px` wide: a `28px` header row `16px` from the top,
 * padded `20px` at the start, its title in `small` at weight `500`, a `28px`
 * ⋯ menu after it and the context's `28px` actions at its end; under it the
 * rows' scroll container, padded `26px 12px 0`.
 */
export const contextSidebarPx = {
  body: { paddingTop: 26, paddingX: 12 },
  /** The inbox's views to its rows' scroller (`uiContextList`'s `toolbar` to its `body`). */
  listGap: 8,
  header: { action: 28, height: 28, paddingEnd: 12, paddingStart: 20, top: 16 },
  width: 244,
} as const;

/**
 * The bottom tab bar below `640px` (DESIGN.md, Breakpoints): a floating
 * `56px` pill (radius `28px`) `12px` from the start and the bottom (plus the
 * safe area), as wide as the window less `88px`, padded `4px`, its items
 * `48px` tall sharing its width with a `20px` icon; `8px` after it the
 * `56px` round compose button.
 */
export const bottomBarPx = {
  compose: 56,
  gap: 8,
  height: 56,
  icon: 20,
  inset: 12,
  item: 48,
  padding: 4,
  radius: 28,
} as const;

/**
 * Window widths the workspace shell changes at (DESIGN.md, Breakpoints):
 * at `880px` and narrower the sidebar hides (the header's menu button opens
 * it as a drawer) and the panel goes full-bleed. The `sidebar:` variant in
 * globals.css (`width > 880px`) is the one place it is written for CSS.
 */
export const breakpointsPx = {
  bottomBar: 640,
  inspector: 1024,
  sidebar: 880,
} as const;

/**
 * The media query for wider than the sidebar's breakpoint, for script that
 * reacts to the window crossing it (closing the drawer, the sidebar keys).
 * Script never reads it to draw: the `sidebar:` variant does that in CSS.
 */
export const sidebarWideQuery = `(width > ${breakpointsPx.sidebar}px)`;

/**
 * The media query matching `lg:` (`1024px` and wider), where `uiInspectorPane`
 * sits inline as a non-modal `<aside>` instead of mounting a modal bottom-sheet
 * `Drawer`.
 */
export const inspectorWideQuery = `(min-width: ${breakpointsPx.inspector}px)`;

/**
 * The view bar (DESIGN.md, View bar wrap rule): narrower than `624px` its
 * creation action is a `28px` icon pill (`bar-narrow:` in globals.css).
 */
export const viewBarPx = {
  narrowBelow: 624,
} as const;

/**
 * View tabs: the separate pills of a view bar or an in-place tab list
 * (DESIGN.md, Tabs and segmented controls). The view bar is padded `6px 8px`,
 * so its first tab sits `8px` from the panel's edge.
 */
export const viewTabPx = {
  barPaddingX: 8,
  barPaddingY: 6,
  gap: 6,
  height: 28,
  paddingX: 10,
} as const;

/**
 * The segmented control (`uiToggleGroup` and `uiTabs` with `segmented`,
 * `uiThemeToggle`): a transparent track, equal items `2px` apart, full width
 * in a popover. The sidebar's compact theme switch keeps the toolbar's `28px`.
 */
export const segmentedPx = {
  compact: 28,
  gap: 2,
  height: 32,
  icon: 14,
  radius: 5,
} as const;

/** Label and tag pills (`uiTag`, DESIGN.md, Tags and avatars). */
export const tagPillPx = {
  border: 1,
  dot: 8,
  dotBox: 14,
  gap: 6,
  groupGap: 6,
  height: 24,
  icon: 14,
  maxWidth: 160,
  paddingX: 8,
  /** From a pill's label to its value (a breakdown's count). */
  valueGap: 4,
} as const;

/** Avatar sizes (`uiAvatar`, DESIGN.md, Tags and avatars): `xs` is the list row's. */
export const avatarPx = {
  lg: 40,
  md: 32,
  sm: 24,
  xs: 18,
} as const;

/** Empty states (`uiEmptyState`, DESIGN.md, Empty states). */
export const emptyStatePx = {
  /** The illustration's box at most (the illustrations are 96px tall). */
  illustrationMaxHeight: 100,
  /** Between the illustration and the line, in a panel. */
  lineGap: 16,
  /** Between the line and its description. */
  descriptionGap: 4,
  /** Between the line and the button, in a panel. */
  actionGap: 12,
  /** Between the line and the ghost button, in a list. */
  listActionGap: 8,
  /** A list pane narrower than this shows no illustration. */
  narrowPane: 480,
  /** The text wraps, centred, within this width. */
  textMaxWidth: 320,
  /**
   * A whole page with nothing yet (DESIGN.md, Empty states: Page): one
   * left-aligned block, centred in the panel under the header and view bar.
   */
  page: {
    /** Between the last paragraph and the actions. */
    actionsGap: 24,
    /** Between two actions. */
    actionGap: 8,
    /** Above and below an action's label once it wraps. */
    actionWrapPaddingY: 6,
    /** Between the title and the description. */
    descriptionGap: 8,
    /** The drop target's dashed outline sits this far inside its area. */
    dropOutlineInset: 8,
    /** The illustration's box at most. */
    illustrationMaxHeight: 80,
    /** In a panel narrower than this, the block is the panel less `narrowInset` on each side. */
    narrowPanel: 400,
    narrowInset: 16,
    /** At least this much above and below the block. */
    paddingY: 24,
    /** Between the description and the second paragraph. */
    paragraphGap: 17,
    /** Between the illustration and the title. */
    titleGap: 24,
    /** The title's line box. */
    titleLineHeight: 23,
    /** The block's width. */
    width: 340,
  },
} as const;

/** Where overlays open relative to their trigger (DESIGN.md, Overlay placement). */
export const overlayPlacementPx = {
  contextMenuOffsetX: 4,
  popoverOffset: 4,
  tooltipOffset: 8,
} as const;

/** The command palette (DESIGN.md, Workspace Geometry: Command palette). */
export const commandPalettePx = {
  groupLabel: 30,
  input: 40,
  maxHeight: 450,
  padding: 6,
  row: 46,
  rowHighlightInset: 2,
  topVh: 13,
  width: 720,
} as const;

/** Menu and context menu lists (DESIGN.md, Workspace Geometry: Menus). */
export const menuPx = {
  gap: 8,
  highlightInset: 4,
  icon: 16,
  listPaddingY: 6,
  paddingLeft: 14,
  paddingRight: 18,
  row: 32,
  sectionGap: 12,
} as const;

/** Select and combobox lists (DESIGN.md, Workspace Geometry: Selects). */
export const selectPx = {
  check: 16,
  extraWidth: 24,
  listPaddingY: 4,
  paddingLeft: 12,
  paddingRight: 35,
} as const;

/** Confirm and form dialogs (DESIGN.md, Dialogs). */
export const dialogPx = {
  bodyLineHeight: 25.5,
  bodyPaddingX: 24,
  bodyPaddingY: 4,
  /** The close button of a form dialog: 32px, 20px from the top and the end. */
  closeInset: 20,
  footer: { bottom: 24, gap: 8, paddingX: 24, top: 16 },
  paragraphGap: 12,
  title: { lineHeight: 23, paddingTop: 24, paddingX: 24 },
  /** The top edge, from `sm` up: this share of the viewport's height. */
  topVh: 21,
  /** Kept from the viewport's sides and bottom on narrow screens. */
  viewportMargin: 16,
  width: 480,
} as const;

/**
 * The composer dialog (DESIGN.md, Dialogs: Composer dialog): opens the post
 * composer over the current workspace page. `width` wide, its top at `topVh`
 * of the viewport (leaving `bottomClearanceVh` below, so at most
 * `100dvh - 16vh`), radius `radius` (`radiiPx.composer`), a `headerHeight`
 * header row padded `headerPaddingX` with `headerButton` (`24px`) round ghost
 * Expand and Close icon buttons `headerButtonGap` apart.
 */
export const composerDialogPx = {
  bottomClearanceVh: 3,
  headerButton: 24,
  headerButtonGap: 8,
  headerHeight: 44,
  headerPaddingX: 12,
  maxHeightOffsetVh: 16,
  pillHeight: 24,
  pillPaddingX: 8,
  radius: 21,
  topVh: 13,
  viewportPaddingBottom: 24,
  viewportPaddingX: 12,
  width: 750,
} as const;

/**
 * The settings dialog (DESIGN.md, Dialogs: Settings dialog), which holds the
 * person's own settings over the page they were on: `width` by `height`, its
 * top at `topVh` of the viewport, at most the viewport less `viewportMargin`
 * on each side and below; its `nav` pane `width` wide, padded `paddingX` at
 * the sides and `paddingTop` above the search (`paddingTopSheet` below
 * `sm`, under the close button); the content pane padded `contentPaddingTop`
 * above the page; the `close` button `inset` from the top and the end.
 */
export const settingsDialogPx = {
  close: { inset: 13, size: 28 },
  contentPaddingTop: 24,
  height: 632,
  nav: { paddingTop: 40, paddingTopSheet: 56, paddingX: 17, width: 240 },
  topVh: 10,
  viewportMargin: 16,
  width: 1020,
} as const;

/**
 * The keyboard shortcuts sheet (DESIGN.md, Dialogs: Keyboard shortcuts
 * sheet): a right-side sheet `inset` from the viewport's top, end and
 * bottom, its content `paddingX` inside its `1px` border (so `21px` from its
 * outer edge); below `sm` a bottom drawer at most `drawerMaxHeightDvh` tall,
 * padded `drawerPadding` as `uiDrawer`.
 */
export const shortcutSheetPx = {
  close: 28,
  drawerMaxHeightDvh: 85,
  drawerPadding: 16,
  inset: 12,
  paddingX: 20,
  paddingY: 20,
  /** A section's heading sits this far above its first row's top. */
  headingToRow: 24,
  row: 35,
  search: { height: 44, icon: 16, paddingEnd: 25, paddingStart: 36, paddingY: 12 },
  /** Between the title's line and the search field. */
  searchGap: 15,
  /** Above each section, from the search field or the section before. */
  sectionGap: 24,
  width: 360,
} as const;

/** The scope chip a command palette sub-page shows above its input (DESIGN.md, Command palette). */
export const commandScopeChipPx = {
  height: 22,
  paddingX: 6,
} as const;

/** Toasts (DESIGN.md, Toasts). */
export const toastPx = {
  gap: 8,
  icon: 16,
  /** From the viewport's end and bottom, from `sm` up. */
  inset: 24,
  minHeight: 42,
  padding: 12,
  radius: 12,
  /** Below `sm`, and while a selection bar shows: above the bar. */
  raisedBottom: 72,
  width: 384,
} as const;

/** Switches and checkboxes (DESIGN.md, Switches and checkboxes). */
export const togglePx = {
  checkbox: { border: 1, check: { height: 9, width: 10 }, radius: 3, size: 14 },
  switch: { height: 20, inset: 3, thumb: 14, travel: 10, width: 30 },
  switchSmall: { height: 14, inset: 2, thumb: 10, travel: 8, width: 22 },
} as const;

/** Tooltips (DESIGN.md, Workspace Geometry: Tooltips). */
export const tooltipPx = {
  gap: 8,
  /** A tooltip with keys: padding, a compact keycap, padding and the border. */
  heightWithKeys: 31.2,
  lineHeight: 18,
  paddingX: 8,
  paddingY: 5,
  radius: 8,
} as const;

export const motionMs = {
  backdropIn: 400,
  backdropOut: 280,
  controlFade: 150,
  /** Confirm and alert dialogs, form dialogs and drawers: surface and backdrop. */
  dialogConfirm: 200,
  /** Composer-size dialogs: the surface (the backdrop takes `backdropIn` / `backdropOut`). */
  dialogSurface: 300,
  highlightIn: 0,
  highlightOut: 150,
  quick: 100,
  regular: 250,
  /** A loading placeholder (`bg-shimmer`) stays invisible this long, then fades in over `controlFade`. */
  skeletonDelay: 300,
  slow: 350,
  /** The switch thumb: each edge moves over `quick`, the trailing one this much later. */
  switchStretch: 50,
  tooltipDelay: 500,
} as const;

/**
 * The spring dialogs move on (DESIGN.md, Motion): a critically damped spring,
 * x(t) = 1 − (1 + ωt)·e^(−ωt), with ω·T = `omegaT` over the transition's
 * duration T, sampled at `stops` even steps and scaled so it ends at 1. With
 * ω·T = 6.4 it passes half its travel at 26% of the duration.
 */
export const springEasingParams = { omegaT: 6.4, stops: 32 } as const;

/** Samples a critically damped spring into a CSS `linear()` easing. */
export const springLinear = ({
  omegaT,
  stops,
}: {
  readonly omegaT: number;
  readonly stops: number;
}): string => {
  const at = (t: number) => 1 - (1 + omegaT * t) * Math.exp(-omegaT * t);
  const end = at(1);
  const values = Array.from({ length: stops }, (_, index) =>
    index === stops - 1 ? 1 : at(index / (stops - 1)) / end,
  );

  return `linear(${values.map((value) => String(Number(value.toFixed(4)))).join(", ")})`;
};

export const motionEasing = {
  ease: "ease",
  /** The CSS `ease-out` keyword: the switch's track and thumb. */
  easeOut: "ease-out",
  outQuad: "cubic-bezier(0.25, 0.46, 0.45, 0.94)",
  spring: springLinear(springEasingParams),
} as const;

/**
 * DESIGN.md's elevation (Elevation & Shadows): measured geometry and alpha,
 * Peal's colour (ink in light, black in dark), and the modal backdrop.
 */
export const shadows = {
  "backdrop-modal": "rgb(0 0 0 / 25%)",
  "backdrop-modal-opacity": "0.95",
  "shadow-dialog":
    "0 9px 48px 0 rgb(12 10 9 / 8%), 0 6px 24px 0 rgb(12 10 9 / 10%), 0 1px 1px 0 rgb(12 10 9 / 4%)",
  "shadow-overlay":
    "0 6px 18px 0 rgb(12 10 9 / 2%), 0 3px 9px 0 rgb(12 10 9 / 4%), 0 1px 1px 0 rgb(12 10 9 / 4%)",
  "shadow-control-ring":
    "0 0 0 1px rgb(12 10 9 / 7%), 0 3px 6px -2px rgb(12 10 9 / 2%), 0 1px 1px 0 rgb(12 10 9 / 4%)",
  "shadow-control-ring-pressed":
    "0 0 0 1px rgb(12 10 9 / 10%), 0 3px 6px -2px rgb(12 10 9 / 2%), 0 1px 1px 0 rgb(12 10 9 / 4%)",
  "shadow-panel": "0 3px 6px -2px rgb(12 10 9 / 2%), 0 1px 1px 0 rgb(12 10 9 / 4%)",
  "shadow-settings-card": "0 3px 6px -2px rgb(12 10 9 / 2%), 0 1px 1px 0 rgb(12 10 9 / 4%)",
  "shadow-tooltip": "0 3px 6px -2px rgb(12 10 9 / 2%), 0 1px 1px 0 rgb(12 10 9 / 4%)",
} as const;

export const darkShadows = {
  "backdrop-modal": "rgb(0 0 0 / 40%)",
  "shadow-dialog":
    "0 4px 40px 0 rgb(0 0 0 / 10%), 0 3px 20px 0 rgb(0 0 0 / 12.5%), 0 3px 12px 0 rgb(0 0 0 / 12.5%), 0 2px 8px 0 rgb(0 0 0 / 12.5%), 0 1px 1px 0 rgb(0 0 0 / 12.5%)",
  "shadow-overlay":
    "0 3px 8px 0 rgb(0 0 0 / 12.5%), 0 2px 5px 0 rgb(0 0 0 / 12.5%), 0 1px 1px 0 rgb(0 0 0 / 12.5%)",
  "shadow-control-ring": "0 0 0 1px rgb(255 255 255 / 7%), 0 0.5px 1px 1px rgb(0 0 0 / 30%)",
  "shadow-control-ring-pressed":
    "0 0 0 1px rgb(255 255 255 / 10%), 0 0.5px 1px 1px rgb(0 0 0 / 30%)",
  "shadow-panel": "0 0.5px 1px 1px rgb(0 0 0 / 30%)",
  "shadow-settings-card": "0 0 0 1px var(--hairline), 0 0.5px 1px 1px rgb(0 0 0 / 30%)",
  "shadow-tooltip": "0 0.5px 1px 1px rgb(0 0 0 / 30%)",
} as const;

export const designTokens = {
  agentPagePx,
  analyticsWidgetPx,
  avatarPx,
  brand,
  bottomBarPx,
  breakpointsPx,
  calendarPx,
  catalogPagePx,
  charts,
  codeSyntax,
  commandPalettePx,
  commandScopeChipPx,
  composerDialogPx,
  contextSidebarPx,
  controlHeightsPx,
  darkBrand,
  darkCharts,
  darkCodeSyntax,
  darkDestructive,
  darkNeutrals,
  darkSemantic,
  darkShadows,
  dataListPx,
  destructive,
  detailPagePx,
  dialogPx,
  emailColors,
  emptyStatePx,
  fieldBase,
  fieldGlows,
  fieldGrainOpacity,
  fieldOverlays,
  controlFillPercent,
  fontWeights,
  formControlPx,
  homePagePx,
  keycapPx,
  lineHeights,
  menuPx,
  motionEasing,
  motionMs,
  neutrals,
  overlayPlacementPx,
  radiiPx,
  radiusPx,
  railPx,
  segmentedPx,
  selectPx,
  semantic,
  settingsDialogPx,
  settingsPx,
  settingsSidebarPx,
  shadows,
  signedOutPx,
  shortcutSheetPx,
  sidebarPx,
  staffConsolePx,
  stateDots,
  studioEditorPx,
  tagPillPx,
  textUtilitiesScale,
  toastPx,
  togglePx,
  tooltipPx,
  typeScalePx,
  viewBarPx,
  viewTabPx,
  workspaceGeometryPx,
} as const;
