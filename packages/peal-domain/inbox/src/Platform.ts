import * as Schema from "effect/Schema";

// From packages/peal-server/src/engagement/domain/comment-rule.ts and
// engagement-abilities.ts on main.

/**
 * The social platforms whose comments the inbox may read. Which of them a
 * server reads is the operator's switch and the social account's scopes: the
 * server tells, per comment, whether a social account may answer (`Facts`).
 */
export const Platform = Schema.Literals([
  "x",
  "linkedin",
  "bluesky",
  "mastodon",
  "threads",
  "instagram",
  "facebook",
  "tiktok",
  "youtube",
  "pinterest",
  "googleBusiness",
  "discord",
  "telegram",
  "slack",
  "snapchat",
]);
export type Platform = typeof Platform.Type;

/**
 * Whether a platform's own rules let an app answer comments by itself, read
 * from each platform's pages (2026-11-14): Mastodon documents nothing
 * against it; Meta asks for the social account's consent and forbids spam, which
 * an automation a member sets on their own posts, bounded a day and once a
 * person, keeps. Bluesky's bot guidance asks bots to interact only when
 * tagged; X blocks programmatic replies unless the author summoned the
 * social account; LinkedIn's agreement forbids bots that comment; YouTube's
 * policies forbid automated comments without each person's consent. Those
 * are `notAllowed`; the other platforms have no comments Peal reads.
 */
export const automationSupport: { readonly [P in Platform]: "available" | "noApi" | "notAllowed" } = {
  bluesky: "notAllowed",
  discord: "noApi",
  facebook: "available",
  googleBusiness: "noApi",
  instagram: "available",
  linkedin: "notAllowed",
  mastodon: "available",
  pinterest: "noApi",
  slack: "noApi",
  snapchat: "noApi",
  telegram: "noApi",
  threads: "noApi",
  tiktok: "noApi",
  x: "notAllowed",
  youtube: "notAllowed",
};

/** Whether automations may answer comments on the platform. */
export const automationAllowed = (platform: Platform): boolean => automationSupport[platform] === "available";

/**
 * The platforms that bound how long what they give may be kept without
 * reading it again (`refresh-bounds.ts` on main: YouTube 29 days, LinkedIn
 * a day). A social account of one that leaves has its comments forgotten at once.
 */
export const boundsKeeping = (platform: Platform): boolean => platform === "youtube" || platform === "linkedin";
