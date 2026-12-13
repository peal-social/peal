import { facebookScopes } from "./Facebook/FacebookAdapter.ts";
import { googleBusinessScopes } from "./GoogleBusiness/GoogleBusinessAdapter.ts";
import {
  instagramLoginScopes,
  instagramPageScopes,
  instagramUnifiedRequiredScopes,
} from "./Instagram/InstagramAdapter.ts";
import { pageScopes, profileScopes as linkedinProfileScopes } from "./LinkedIn/LinkedInAdapter.ts";
import { pinterestScopes } from "./Pinterest/PinterestAdapter.ts";
import { slackScopes } from "./Slack/SlackAdapter.ts";
import { snapchatScopes } from "./Snapchat/SnapchatAdapter.ts";
import { threadsScopes } from "./Threads/ThreadsAdapter.ts";
import { tiktokScopes } from "./TikTok/TikTokAdapter.ts";
import { whatsappScopes } from "./WhatsApp/WhatsAppAdapter.ts";
import { xScopes } from "./X/XAdapter.ts";
import { youtubeScopes } from "./YouTube/YouTubeAdapter.ts";

const platformScopes: ReadonlyMap<string, (login: string | null) => ReadonlyArray<string>> =
  new Map<string, (login: string | null) => ReadonlyArray<string>>([
    ["x", () => xScopes],
    ["youtube", () => youtubeScopes],
    ["pinterest", () => pinterestScopes],
    ["slack", () => slackScopes],
    ["snapchat", () => snapchatScopes],
    ["threads", () => threadsScopes],
    // `video.list` is optional on TikTok's consent screen; publishing requires the first three.
    ["tiktok", () => tiktokScopes.filter((scope) => scope !== "video.list")],
    ["facebook", () => facebookScopes],
    ["whatsapp", () => whatsappScopes],
    ["googleBusiness", () => googleBusinessScopes],
    ["linkedin", (login) => (login === "linkedinPage" ? pageScopes : linkedinProfileScopes)],
    [
      "instagram",
      (login) => {
        if (login === "facebookLogin") return instagramPageScopes;
        if (login === "unifiedLogin") return instagramUnifiedRequiredScopes;
        return instagramLoginScopes;
      },
    ],
    ["mastodon", () => ["write:statuses", "write:media", "read:statuses"]],
  ]);

/**
 * The baseline OAuth scopes required for publishing on each platform (and
 * login mode where a platform offers several). Platforms that authenticate
 * with a secret, bot token, webhook, or app password have no OAuth scope list.
 */
export const requiredScopesOf = (platform: string, login: string | null): ReadonlyArray<string> =>
  platformScopes.get(platform)?.(login) ?? [];

/**
 * Which required publishing scopes are missing from an account's granted scope list.
 */
export const missingScopesOf = (
  platform: string,
  login: string | null,
  granted: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const required = requiredScopesOf(platform, login);
  if (required.length === 0) return [];
  const have = new Set(granted);
  const missing = required.filter((scope) => !have.has(scope));
  if (platform === "mastodon" && !have.has("profile") && !have.has("read:accounts")) {
    return ["profile", ...missing];
  }
  return missing;
};
