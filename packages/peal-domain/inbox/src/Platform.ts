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

/** What a member may ask the social account to do about someone's comment: hide it, show it again, or delete it. */
export const ModerationAction = Schema.Literals(["hide", "unhide", "delete"]);
export type ModerationAction = typeof ModerationAction.Type;

/**
 * What each platform lets a social account do about others' comments under
 * its posts, as main's engagement abilities held it: Facebook Pages and
 * Instagram hide and delete them; YouTube holds one back from view (its
 * `rejected` moderation status), which is hiding; Bluesky hides a reply
 * under the account's post (a threadgate's hidden replies). Hiding is
 * undone by showing again. The others offer nothing to an app.
 */
export const moderationSupport: { readonly [P in Platform]: ReadonlyArray<"hide" | "delete"> } = {
  bluesky: ["hide"],
  discord: [],
  facebook: ["hide", "delete"],
  googleBusiness: [],
  instagram: ["hide", "delete"],
  linkedin: [],
  mastodon: [],
  pinterest: [],
  slack: [],
  snapchat: [],
  telegram: [],
  threads: [],
  tiktok: [],
  x: [],
  youtube: ["hide"],
};

/** Whether the platform takes the action at all (`unhide` with `hide`). */
export const moderationAllowed = (platform: Platform, action: ModerationAction): boolean =>
  moderationSupport[platform].includes(action === "unhide" ? "hide" : action);
