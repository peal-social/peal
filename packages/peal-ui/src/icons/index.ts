import type { Html } from "effect/ui/html";
import { renderIconSpec, type IconSpec } from "./_render.ts";
import { antigravityIcon, antigravityIconSpec } from "./clients/antigravity.ts";
import { chatgptIcon, chatgptIconSpec } from "./clients/chatgpt.ts";
import { claudeDuetIcon, claudeDuetIconSpec } from "./clients/claude-duet.ts";
import { claudeIcon, claudeIconSpec } from "./clients/claude.ts";
import { codexIcon, codexIconSpec } from "./clients/codex.ts";
import { cursorIcon, cursorIconSpec } from "./clients/cursor.ts";
import { geminiIcon, geminiIconSpec } from "./clients/gemini.ts";
import { grokBotIcon, grokBotIconSpec } from "./clients/grok-bot.ts";
import { hermesIcon, hermesIconSpec } from "./clients/hermes.ts";
import { httpApiIcon, httpApiIconSpec } from "./clients/http-api.ts";
import { microsoftIcon, microsoftIconSpec } from "./clients/microsoft.ts";
import { museIcon, museIconSpec } from "./clients/muse.ts";
import { n8nIcon, n8nIconSpec } from "./clients/n8n.ts";
import { openaiDotsIcon, openaiDotsIconSpec } from "./clients/openai-dots.ts";
import { openclawIcon, openclawIconSpec } from "./clients/openclaw.ts";
import { redditIcon, redditIconSpec } from "./clients/reddit.ts";
import { typescriptIcon, typescriptIconSpec } from "./clients/typescript.ts";
import { PEAL_MARK_FACETS, pealMark } from "./peal/peal-mark.ts";
import {
  PEAL_PIXEL_GRID,
  PEAL_PIXEL_ROWS,
  PEAL_PIXEL_SIZE,
  pealPixelMark,
  type PealPixelCell,
  type PealPixelRow,
} from "./peal/peal-pixel-mark.ts";
import { blueskyIcon, blueskyIconSpec } from "./platforms/bluesky.ts";
import { devtoIcon, devtoIconSpec } from "./platforms/devto.ts";
import { discordIcon, discordIconSpec } from "./platforms/discord.ts";
import { facebookIcon, facebookIconSpec } from "./platforms/facebook.ts";
import { googleBusinessIcon, googleBusinessIconSpec } from "./platforms/google-business.ts";
import { hashnodeIcon, hashnodeIconSpec } from "./platforms/hashnode.ts";
import { instagramIcon, instagramIconSpec } from "./platforms/instagram.ts";
import { linkedinIcon, linkedinIconSpec } from "./platforms/linkedin.ts";
import { mastodonIcon, mastodonIconSpec } from "./platforms/mastodon.ts";
import { pinterestIcon, pinterestIconSpec } from "./platforms/pinterest.ts";
import { slackIcon, slackIconSpec } from "./platforms/slack.ts";
import { snapchatIcon, snapchatIconSpec } from "./platforms/snapchat.ts";
import { telegramIcon, telegramIconSpec } from "./platforms/telegram.ts";
import { threadsIcon, threadsIconSpec } from "./platforms/threads.ts";
import { tiktokIcon, tiktokIconSpec } from "./platforms/tiktok.ts";
import { whatsappIcon, whatsappIconSpec } from "./platforms/whatsapp.ts";
import { wordpressIcon, wordpressIconSpec } from "./platforms/wordpress.ts";
import { xIcon, xIconSpec } from "./platforms/x.ts";
import { youtubeIcon, youtubeIconSpec } from "./platforms/youtube.ts";

export {
  antigravityIcon,
  blueskyIcon,
  chatgptIcon,
  claudeDuetIcon,
  claudeIcon,
  codexIcon,
  cursorIcon,
  devtoIcon,
  discordIcon,
  facebookIcon,
  geminiIcon,
  googleBusinessIcon,
  grokBotIcon,
  hashnodeIcon,
  hermesIcon,
  httpApiIcon,
  instagramIcon,
  linkedinIcon,
  mastodonIcon,
  microsoftIcon,
  museIcon,
  n8nIcon,
  openaiDotsIcon,
  openclawIcon,
  PEAL_MARK_FACETS,
  PEAL_PIXEL_GRID,
  PEAL_PIXEL_ROWS,
  PEAL_PIXEL_SIZE,
  pealMark,
  pealPixelMark,
  pinterestIcon,
  redditIcon,
  slackIcon,
  snapchatIcon,
  telegramIcon,
  threadsIcon,
  tiktokIcon,
  typescriptIcon,
  whatsappIcon,
  wordpressIcon,
  xIcon,
  youtubeIcon,
};

export type { IconSpec, PealPixelCell, PealPixelRow };

export const PLATFORM_ICON_SPECS = {
  bluesky: blueskyIconSpec,
  devto: devtoIconSpec,
  discord: discordIconSpec,
  facebook: facebookIconSpec,
  googleBusiness: googleBusinessIconSpec,
  hashnode: hashnodeIconSpec,
  instagram: instagramIconSpec,
  linkedin: linkedinIconSpec,
  mastodon: mastodonIconSpec,
  pinterest: pinterestIconSpec,
  slack: slackIconSpec,
  snapchat: snapchatIconSpec,
  telegram: telegramIconSpec,
  threads: threadsIconSpec,
  tiktok: tiktokIconSpec,
  whatsapp: whatsappIconSpec,
  wordpress: wordpressIconSpec,
  wordpressCom: wordpressIconSpec,
  x: xIconSpec,
  youtube: youtubeIconSpec,
} as const satisfies Record<string, IconSpec>;

export type PlatformIconId = keyof typeof PLATFORM_ICON_SPECS;

export const CLIENT_ICON_SPECS = {
  antigravity: antigravityIconSpec,
  claude: claudeIconSpec,
  "claude-code": claudeIconSpec,
  "claude-duet": claudeDuetIconSpec,
  cursor: cursorIconSpec,
  codex: codexIconSpec,
  chatgpt: chatgptIconSpec,
  gemini: geminiIconSpec,
  "gemini-cli": geminiIconSpec,
  "grok-bot": grokBotIconSpec,
  hermes: hermesIconSpec,
  "http-api": httpApiIconSpec,
  microsoft: microsoftIconSpec,
  muse: museIconSpec,
  n8n: n8nIconSpec,
  "openai-dots": openaiDotsIconSpec,
  openclaw: openclawIconSpec,
  reddit: redditIconSpec,
  sdk: typescriptIconSpec,
} as const satisfies Record<string, IconSpec>;

export type ClientIconId = keyof typeof CLIENT_ICON_SPECS;

const isClientIconId = (id: string): id is ClientIconId => Object.hasOwn(CLIENT_ICON_SPECS, id);

/** Renders the authentic true-color SVG logo for any supported Peal platform. */
export const platformIcon = <Msg>(
  h: Html.H<Msg>,
  platform: PlatformIconId,
  className = "size-3.5",
) => renderIconSpec(h, PLATFORM_ICON_SPECS[platform], className);

/** Renders the authentic true-color SVG logo for any AI agent or developer client. */
export const clientIcon = <Msg>(h: Html.H<Msg>, id: string, className = "size-3.5") => {
  const spec = isClientIconId(id) ? CLIENT_ICON_SPECS[id] : CLIENT_ICON_SPECS["http-api"];
  return renderIconSpec(h, spec, className);
};
