/**
 * The web app's colours as hex, since mail clients don't read CSS variables or `oklch()`. They
 * mirror `packages/app/src/styles/app.css` (the gray and obsidian ramps) as `PealStandaloneCard`,
 * `PealButton` and `PealCallout` use them. Change both together.
 */
interface EmailPalette {
  readonly border: string;
  readonly button: string;
  readonly buttonText: string;
  readonly card: string;
  readonly heading: string;
  readonly muted: string;
  readonly page: string;
  readonly surface: string;
  readonly text: string;
  readonly warningBorder: string;
  readonly warningSurface: string;
}

export const lightPalette: EmailPalette = {
  border: "#e5e7eb",
  button: "#000000",
  buttonText: "#ffffff",
  card: "#f9fafb",
  heading: "#030712",
  muted: "#646c7c",
  page: "#ffffff",
  surface: "#ffffff",
  text: "#4a5565",
  warningBorder: "#fee685",
  warningSurface: "#fffbeb",
};

const darkPalette: EmailPalette = {
  border: "#212121",
  button: "#ffffff",
  buttonText: "#000000",
  card: "#111111",
  heading: "#ffffff",
  muted: "#9e9e9e",
  page: "#090909",
  surface: "#181818",
  text: "#c9c9c9",
  warningBorder: "#7b3306",
  warningSurface: "#1f1406",
};

export const fontStack =
  "Inter,-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Helvetica,Arial,sans-serif";

/**
 * Inline styles carry the light theme everywhere. Clients that read this sheet also get the app's
 * dark theme and tighter padding on phones; the others lose nothing.
 */
export const styleSheet = [
  ":root{color-scheme:light dark;supported-color-schemes:light dark}",
  `@media (max-width:480px){.p-card{padding:32px 24px 16px!important}.p-page{padding:16px 8px!important}}`,
  "@media (prefers-color-scheme:dark){",
  `.p-page{background-color:${darkPalette.page}!important}`,
  `.p-card{background-color:${darkPalette.card}!important}`,
  `.p-heading{color:${darkPalette.heading}!important}`,
  `.p-text{color:${darkPalette.text}!important}`,
  `.p-muted{color:${darkPalette.muted}!important}`,
  `.p-surface{background-color:${darkPalette.surface}!important;border-color:${darkPalette.border}!important}`,
  `.p-line{border-color:${darkPalette.border}!important}`,
  `.p-button{background-color:${darkPalette.button}!important;color:${darkPalette.buttonText}!important}`,
  `.p-warning{background-color:${darkPalette.warningSurface}!important;border-color:${darkPalette.warningBorder}!important}`,
  "}",
].join("");
