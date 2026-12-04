import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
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
export const automationSupport: { readonly [P in Platform]: "available" | "noApi" | "notAllowed" } =
  {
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
export const automationAllowed = (platform: Platform): boolean =>
  automationSupport[platform] === "available";

/**
 * The platforms that bound how long what they give may be kept without
 * reading it again (`refresh-bounds.ts` on main: YouTube 29 days, LinkedIn
 * a day). A social account of one that leaves has its comments forgotten at once.
 */
export const boundsKeeping = (platform: Platform): boolean =>
  platform === "youtube" || platform === "linkedin";

/**
 * The platforms whose direct messages the inbox may read and answer
 * (`message-abilities.ts` on main): Mastodon's direct statuses, Bluesky's
 * chat, and Meta's conversations for Facebook Pages and Instagram. Which of
 * them a server reads is the operator's switch and the social account's
 * scopes (`AccountFacts.messaging`).
 */
export const messagesAllowed = (platform: Platform): boolean =>
  platform === "mastodon" ||
  platform === "bluesky" ||
  platform === "facebook" ||
  platform === "instagram";

/** Whether the platform takes a private reply to a comment's author: Meta's, on Facebook Pages and Instagram. */
export const privateRepliesAllowed = (platform: Platform): boolean =>
  platform === "facebook" || platform === "instagram";

/**
 * Meta lets a Page or an Instagram account answer a person for 24 hours
 * after that person's last message; ended a minute early, so a message Peal
 * lets through is never refused for a clock's difference.
 */
export const metaWindow = Duration.subtract(Duration.hours(24), Duration.minutes(1));

/**
 * Where the server holds Meta's Human Agent feature, a person's own answer
 * may go out up to seven days after the other person's last message,
 * tagged `HUMAN_AGENT`; ended a minute early too. Only a member in their
 * own session gets it: never an API key, an application, staff acting as
 * a member, or anything a policy sends.
 */
export const humanAgentWindow = Duration.subtract(Duration.days(7), Duration.minutes(1));

/** Until when a social account may write in a conversation. */
export type Window =
  | { readonly _tag: "Open" }
  | { readonly _tag: "Until"; readonly at: DateTime.Utc }
  | { readonly _tag: "Shut" };

/**
 * Until when the social account may write in a conversation: always on
 * Mastodon and Bluesky; on Meta's platforms 24 hours after the other
 * person's last message, less a minute. A conversation nobody else wrote in
 * is shut: Peal never starts one.
 */
export const windowOf = (
  platform: Platform,
  lastFromOthersAt: DateTime.Utc | null,
  humanAgent = false,
): Window => {
  if (lastFromOthersAt === null) return { _tag: "Shut" };
  if (platform === "facebook" || platform === "instagram") {
    return {
      _tag: "Until",
      at: DateTime.addDuration(lastFromOthersAt, humanAgent ? humanAgentWindow : metaWindow),
    };
  }
  return { _tag: "Open" };
};

/** Whether the window lets the social account write at `now`. */
export const windowOpen = (window: Window, now: DateTime.Utc): boolean =>
  window._tag === "Open" ||
  (window._tag === "Until" && DateTime.toEpochMillis(now) < DateTime.toEpochMillis(window.at));

/**
 * How long after a comment was written Peal offers a private reply:
 * Meta's seven days, less an hour, so a reply Peal lets through is never
 * refused for a clock's difference (`private-reply.ts` on main).
 */
export const privateReplyWindow = Duration.subtract(Duration.days(7), Duration.hours(1));

/**
 * What a member may ask the social account to do about a comment:
 * - `hide` / `unhide` — hide or restore a comment
 * - `delete` — delete a comment (any comment where supported, or own comments on platforms with `deleteOwn`)
 * - `publish` / `holdForReview` / `reject` — explicit YouTube moderation statuses
 */
export const ModerationAction = Schema.Literals([
  "hide",
  "unhide",
  "delete",
  "publish",
  "holdForReview",
  "reject",
]);
export type ModerationAction = typeof ModerationAction.Type;

/** Explicit moderation statuses supported by YouTube (`comments.setModerationStatus`). */
export const YouTubeModerationStatus = Schema.Literals(["published", "heldForReview", "rejected"]);
export type YouTubeModerationStatus = typeof YouTubeModerationStatus.Type;

/**
 * What each platform lets a social account moderate under its posts:
 * - `hide`: hide/unhide replies/comments (Facebook Pages, Instagram, YouTube, Bluesky, X own-thread replies, Threads top-level replies, TikTok Business)
 * - `delete`: delete any comment under the account's posts (Facebook Pages, Instagram, LinkedIn org pages, TikTok Business)
 * - `deleteOwn`: delete the connected account's own replies/comments (X, Threads, YouTube, Bluesky, Mastodon)
 */
export type ModerationCapability = "hide" | "delete" | "deleteOwn";

export const moderationSupport: { readonly [P in Platform]: ReadonlyArray<ModerationCapability> } =
  {
    bluesky: ["hide", "deleteOwn"],
    discord: [],
    facebook: ["hide", "delete"],
    googleBusiness: [],
    instagram: ["hide", "delete"],
    linkedin: ["delete"],
    mastodon: ["deleteOwn"],
    pinterest: [],
    slack: [],
    snapchat: [],
    telegram: [],
    threads: ["hide", "deleteOwn"],
    tiktok: ["hide", "delete"],
    x: ["hide", "deleteOwn"],
    youtube: ["hide", "deleteOwn"],
  };

/** Whether the platform takes the moderation action (`fromSocialAccount` unlocks `deleteOwn` platforms). */
export const moderationAllowed = (
  platform: Platform,
  action: ModerationAction,
  fromSocialAccount = false,
): boolean => {
  if (action === "publish" || action === "holdForReview" || action === "reject") {
    return platform === "youtube";
  }
  if (action === "hide" || action === "unhide") {
    return moderationSupport[platform].includes("hide");
  }
  return (
    moderationSupport[platform].includes("delete") ||
    (fromSocialAccount && moderationSupport[platform].includes("deleteOwn"))
  );
};

/** Like or unlike reaction action on a comment or post. */
export const ReactionAction = Schema.Literals(["like", "unlike"]);
export type ReactionAction = typeof ReactionAction.Type;

/** Platforms that support liking/unliking comments via API (Instagram requires Facebook Login). */
export const likeCommentSupport: { readonly [P in Platform]: boolean } = {
  bluesky: true,
  discord: false,
  facebook: true,
  googleBusiness: false,
  instagram: true,
  linkedin: true,
  mastodon: false,
  pinterest: false,
  slack: false,
  snapchat: false,
  telegram: false,
  threads: false,
  tiktok: true,
  x: true,
  youtube: false,
};

/** Platforms that support liking/unliking posts via API (Instagram requires Facebook Login). */
export const likePostSupport: { readonly [P in Platform]: boolean } = {
  bluesky: true,
  discord: false,
  facebook: true,
  googleBusiness: false,
  instagram: true,
  linkedin: true,
  mastodon: false,
  pinterest: false,
  slack: false,
  snapchat: false,
  telegram: false,
  threads: false,
  tiktok: false,
  x: true,
  youtube: false,
};

/** Whether the platform supports liking/unliking comments. */
export const likeCommentAllowed = (platform: Platform): boolean => likeCommentSupport[platform];

/** Whether the platform supports liking/unliking posts. */
export const likePostAllowed = (platform: Platform): boolean => likePostSupport[platform];

/** Pin or unpin action on a top-level comment. */
export const PinAction = Schema.Literals(["pin", "unpin"]);
export type PinAction = typeof PinAction.Type;

/** Platforms that support pinning/unpinning comments via API (TikTok Business). */
export const pinSupport: { readonly [P in Platform]: boolean } = {
  bluesky: false,
  discord: false,
  facebook: false,
  googleBusiness: false,
  instagram: false,
  linkedin: false,
  mastodon: false,
  pinterest: false,
  slack: false,
  snapchat: false,
  telegram: false,
  threads: false,
  tiktok: true,
  x: false,
  youtube: false,
};

/** Whether the platform supports pinning/unpinning comments. */
export const pinAllowed = (platform: Platform): boolean => pinSupport[platform];
