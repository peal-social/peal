import { escapeHtml, safeHttpUrl, safePlainHttpUrl } from "./escape.ts";
import { fontStack, lightPalette } from "./theme.ts";

/**
 * One piece of a message in both of its forms. Components take plain text and escape it
 * themselves, so a template never writes markup and its HTML and plain text can't disagree.
 */
export interface EmailBlock {
  readonly html: string;
  readonly text: string;
}

const { border, button, buttonText, heading, muted, surface, text } =
  lightPalette;

const tableAttributes =
  'role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"';

/** Keeps a long URL, handle or ID from widening the card on a phone. */
const breakLongWords = "overflow-wrap:anywhere;word-break:break-word;";

const heading2Style = `margin:0 0 8px;color:${heading};font-size:16px;font-weight:500;line-height:24px;${breakLongWords}`;

/** Body copy. */
export const paragraph = (value: string): EmailBlock => ({
  html: `<p class="p-text" style="margin:0 0 16px;color:${text};font-size:16px;line-height:24px;${breakLongWords}">${escapeHtml(value)}</p>`,
  text: value,
});

/** Small print: what to do if the mail wasn't expected, or why it was sent. */
export const note = (value: string): EmailBlock => ({
  html: `<p class="p-muted" style="margin:0 0 16px;color:${muted};font-size:13px;line-height:20px;${breakLongWords}">${escapeHtml(value)}</p>`,
  text: value,
});

export interface EmailDetail {
  readonly label: string;
  readonly value: string;
}

/** Facts to scan, one labelled row each, like the app's detail lists. */
export const details = (rows: readonly EmailDetail[]): EmailBlock => ({
  html: [
    `<table ${tableAttributes} class="p-surface" style="margin:8px 0 24px;border:1px solid ${border};border-radius:16px;border-collapse:separate;background-color:${surface};">`,
    ...rows.map(({ label, value }, index) => {
      const line = index === 0 ? "" : `border-top:1px solid ${border};`;

      return [
        `<tr><td class="p-line" style="padding:12px 20px;${line}">`,
        `<div class="p-muted" style="color:${muted};font-size:13px;line-height:20px;">${escapeHtml(label)}</div>`,
        `<div class="p-heading" style="color:${heading};font-size:15px;line-height:22px;${breakLongWords}">${escapeHtml(value)}</div>`,
        "</td></tr>",
      ].join("");
    }),
    "</table>",
  ].join(""),
  text: rows.map(({ label, value }) => `${label}: ${value}`).join("\n"),
});

/** Something to know before acting, like the app's `PealCallout` in its warning tone. */
export const warning = (input: {
  readonly body: string;
  readonly title: string;
}): EmailBlock => ({
  html: [
    `<table ${tableAttributes} class="p-warning" style="margin:8px 0 24px;border:1px solid ${lightPalette.warningBorder};border-radius:12px;border-collapse:separate;background-color:${lightPalette.warningSurface};">`,
    '<tr><td style="padding:14px 20px;">',
    `<div class="p-heading" style="color:${heading};font-size:14px;font-weight:500;line-height:20px;">${escapeHtml(input.title)}</div>`,
    `<div class="p-text" style="margin-top:4px;color:${text};font-size:14px;line-height:20px;${breakLongWords}">${escapeHtml(input.body)}</div>`,
    "</td></tr></table>",
  ].join(""),
  text: `${input.title}\n${input.body}`,
});

/** The one thing to do, as the app's primary pill button. `showUrl` also prints the address. */
export const action = (input: {
  readonly label: string;
  readonly showUrl?: boolean;
  readonly url: string;
}): EmailBlock => {
  const href = safeHttpUrl(input.url);

  const fallback =
    input.showUrl === true
      ? `<p class="p-muted" style="margin:0 0 16px;color:${muted};font-size:13px;line-height:20px;${breakLongWords}">Or paste this link into your browser:<br><a class="p-text" href="${href}" style="color:${text};text-decoration:underline;">${href}</a></p>`
      : "";

  return {
    html: [
      '<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0;border-collapse:separate;"><tr>',
      `<td class="p-button" bgcolor="${button}" style="mso-padding-alt:12px 24px;border-radius:9999px;background-color:${button};text-align:center;">`,
      `<a class="p-button" href="${href}" style="display:inline-block;padding:12px 24px;border-radius:9999px;background-color:${button};color:${buttonText};font-family:${fontStack};font-size:15px;font-weight:500;line-height:20px;text-decoration:none;">${escapeHtml(input.label)}</a>`,
      "</td></tr></table>",
      fallback,
    ].join(""),
    text: `${input.label}: ${safePlainHttpUrl(input.url)}`,
  };
};

/** A titled part of a long message, set apart by a hairline. */
export const section = (
  title: string,
  blocks: readonly EmailBlock[]
): EmailBlock => ({
  html: [
    `<table ${tableAttributes} style="margin:24px 0 0;"><tr><td class="p-line" style="padding:24px 0 0;border-top:1px solid ${border};">`,
    `<h2 class="p-heading" style="${heading2Style}">${escapeHtml(title)}</h2>`,
    ...blocks.map((block) => block.html),
    "</td></tr></table>",
  ].join(""),
  text: [title, ...blocks.map((block) => block.text)].join("\n\n"),
});

/** Links side by side, for legal documents. */
export const links = (
  items: readonly { readonly label: string; readonly url: string }[]
): EmailBlock => ({
  html: `<p class="p-muted" style="margin:0 0 16px;color:${muted};font-size:13px;line-height:20px;">${items
    .map(
      ({ label, url }) =>
        `<a class="p-muted" href="${safeHttpUrl(url)}" style="color:${muted};text-decoration:underline;">${escapeHtml(label)}</a>`
    )
    .join(" · ")}</p>`,
  text: items
    .map(({ label, url }) => `${label}: ${safePlainHttpUrl(url)}`)
    .join("\n"),
});
