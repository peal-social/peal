export {
  /** How many days a thread is kept once its comments are no longer read. */
  keptAfterReadingDays as keptForDays,
  /** How many days after a post went live its comments are read. */
  windowDays as readForDays,
} from "peal-domain-inbox/Thread/Cadence";

export {
  /** How many days a direct message is kept after it was sent. */
  conversationsKeptForDays as messagesKeptForDays,
} from "peal-domain-inbox/SocialAccount/Mailbox";

// What the inbox collects, where and for how long, as its pages say it:
// the model's own figures, and the platforms the server reads comments on
// (every server: Mastodon and Bluesky; the others once whoever runs it
// turned them on, `PEAL_INBOX_PLATFORMS`, as their permissions follow the
// platform's review).

/** The platforms every server reads comments on. */
export const standardPlatforms = ["mastodon", "bluesky"] as const;

/** The platforms a server reads comments on where its operator turned them on. */
export const optionalPlatforms = [
  "facebook",
  "instagram",
  "youtube",
  "linkedin",
] as const;
