import type { EmailBlock } from "./components.ts";
import { links } from "./components.ts";
import {
  escapeHtml,
  safeHttpUrl,
  safePlainHttpUrl,
  sanitizeEmailHeader,
} from "./escape.ts";
import { fontStack, lightPalette, styleSheet } from "./theme.ts";

export interface RenderedEmail {
  readonly html: string;
  readonly subject: string;
  readonly text: string;
}

interface EmailOperatorFooter {
  readonly legalLine: string;
  readonly legalNoticeUrl: string;
  readonly privacyUrl: string;
}

export interface RenderEmailOptions {
  /** Where the web app is served. Its assets hold the logo, on Peal Cloud and self-hosted alike. */
  readonly appUrl: string;
  readonly operatorFooter?: EmailOperatorFooter;
}

/**
 * Mandatory French Commercial Code (Art. R123-237 & Art. L224-1) corporate identity
 * and legal links for emails sent by Peal Cloud. Never attach this on self-hosted instances.
 */
export const PEAL_CLOUD_OPERATOR_FOOTER: EmailOperatorFooter = {
  legalLine:
    "Peal, SASU (share capital €1,000) · 15 rue Paul Verlaine, 85710 La Garnache, France · RCS La Roche-sur-Yon, SIREN 133 102 822",
  legalNoticeUrl: "https://peal.social/legal/legal-notice",
  privacyUrl: "https://peal.social/legal/privacy-policy",
};

/** What a template says. The layout adds everything around it. */
export interface EmailContent {
  readonly blocks: readonly EmailBlock[];
  readonly heading: string;
  /** What an inbox shows after the subject. It should add to the subject, not repeat it. */
  readonly preview: string;
  readonly subject: string;
}

/** Mail clients keep it for a year, so a new logo needs a new file name. */
const LOGO_PATH = "/assets/email/peal-mark-v1.png";

const { card, heading, muted, page } = lightPalette;

/** Fills the rest of the inbox preview, so it doesn't run on into the message. */
const previewPadding = "&#847;&zwnj;&nbsp;".repeat(60);

const footerLine = (value: string): string =>
  `<p class="p-muted" style="margin:0 0 8px;color:${muted};font-size:12px;line-height:18px;">${value}</p>`;

const footerBlock = (footer: EmailOperatorFooter | undefined): EmailBlock => {
  if (footer === undefined) {
    return {
      html: footerLine(
        `<a class="p-muted" href="https://peal.social" style="color:${muted};text-decoration:underline;">Peal</a>`
      ),
      text: "Peal: https://peal.social",
    };
  }

  const legalLinks = links([
    { label: "Privacy Policy", url: footer.privacyUrl },
    { label: "Legal Notice", url: footer.legalNoticeUrl },
  ]);

  return {
    html: `${footerLine(escapeHtml(footer.legalLine))}${legalLinks.html}`,
    text: `${footer.legalLine}\n${legalLinks.text}`,
  };
};

/** The page every email shares, after the web app's `PealStandaloneCard`. */
export const renderLayout = (
  content: EmailContent,
  options: RenderEmailOptions
): RenderedEmail => {
  const footer = footerBlock(options.operatorFooter);

  const logoUrl = safeHttpUrl(
    `${safePlainHttpUrl(options.appUrl).replace(/\/+$/u, "")}${LOGO_PATH}`
  );

  const html = [
    '<!doctype html><html lang="en" dir="ltr"><head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="supported-color-schemes" content="light dark">',
    '<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">',
    `<title>${escapeHtml(sanitizeEmailHeader(content.subject))}</title>`,
    `<style>${styleSheet}</style>`,
    "</head>",
    `<body class="p-page" style="margin:0;padding:0;background-color:${page};font-family:${fontStack};-webkit-text-size-adjust:100%;">`,
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(content.preview)}${previewPadding}</div>`,
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td class="p-page" align="center" style="padding:40px 16px;background-color:${page};">`,
    // Outlook for Windows ignores `max-width`.
    '<!--[if mso]><table role="presentation" width="560" align="center"><tr><td><![endif]-->',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;text-align:left;">',
    `<tr><td class="p-card" bgcolor="${card}" style="padding:48px 48px 32px;border-radius:24px;background-color:${card};font-family:${fontStack};">`,
    `<img src="${logoUrl}" width="40" height="40" alt="Peal" style="display:block;margin:0 0 24px;border:0;color:${heading};font-size:16px;">`,
    `<h1 class="p-heading" style="margin:0 0 16px;color:${heading};font-size:24px;font-weight:400;line-height:32px;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(content.heading)}</h1>`,
    ...content.blocks.map((block) => block.html),
    "</td></tr>",
    `<tr><td align="center" style="padding:24px 24px 0;text-align:center;font-family:${fontStack};">${footer.html}</td></tr>`,
    "</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>",
  ].join("");

  const text = [
    content.heading,
    ...content.blocks.map((block) => block.text),
    footer.text,
  ].join("\n\n");

  return { html, subject: sanitizeEmailHeader(content.subject), text };
};
