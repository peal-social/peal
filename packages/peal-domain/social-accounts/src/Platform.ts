import * as Schema from "effect/Schema";

// From packages/peal-server/src/shared/domain/platform.ts and
// channel-connection.ts on main, and peal-contract's platform.ts.

/** The social networks and chats an account is connected on, whose accounts take posts. */
export const SocialPlatform = Schema.Literals([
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
export type SocialPlatform = typeof SocialPlatform.Type;

/** Direct-messaging-only platforms (receive & reply to DMs in the inbox, no scheduled posts). */
export const MessagingPlatform = Schema.Literals(["whatsapp"]);
export type MessagingPlatform = typeof MessagingPlatform.Type;

/**
 * The chats an account posts to, connected with a secret its member pastes
 * rather than a sign-in: a Discord channel by its webhook, a Telegram
 * channel or group by the member's own bot.
 */
export const ChatPlatform = Schema.Literals(["discord", "telegram"]);
export type ChatPlatform = typeof ChatPlatform.Type;

/** Whether a platform is a chat, connected with a secret. */
export const isChat = Schema.is(ChatPlatform);

/** The websites an account is connected on, whose accounts take articles. */
export const SitePlatform = Schema.Literals(["wordpress", "devto", "hashnode", "wordpressCom"]);
export type SitePlatform = typeof SitePlatform.Type;

/** Where an account lives: a social network or chat (posts), a messaging-only platform (inbox), or a website (articles). */
export const Platform = Schema.Literals([
  ...SocialPlatform.literals,
  ...MessagingPlatform.literals,
  ...SitePlatform.literals,
]);
export type Platform = typeof Platform.Type;

/** Whether a platform takes posts. Only those accounts reach posts, analytics and the inbox. */
export const isSocial = Schema.is(SocialPlatform);

/**
 * Which of Peal's sign-ins an account came through, on the platforms that
 * have several: Instagram's three (`instagramLogin`, `facebookLogin` through
 * a Page, `unifiedLogin`) and LinkedIn's two apps (`linkedinProfile`,
 * `linkedinPage`). Null elsewhere. It picks the sign-in, the token renewal
 * and the publishing host, and may change when the account is connected
 * again another way.
 */
export const Login = Schema.Literals([
  "instagramLogin",
  "facebookLogin",
  "unifiedLogin",
  "linkedinProfile",
  "linkedinPage",
]);
export type Login = typeof Login.Type;
