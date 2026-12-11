import * as Schema from "effect/Schema";

/**
 * Why a sign-in reached no account:
 *
 * - `denied`: the member said no on the platform's page, or did not grant
 *   what Peal needs;
 * - `credentialsRefused`: the platform refused the secret the member gave
 *   (an app password);
 * - `invalidServer`: what the member named as their server (a Mastodon
 *   instance) is not an address, or does not resolve;
 * - `serverNotAllowed`: Peal does not call that server (not HTTPS, not
 *   public);
 * - `failed`: the platform answered something Peal cannot use;
 * - a chat's (Discord, Telegram, Slack): `notAWebhook` (the address is not
 *   a Discord webhook's), `webhookNotFound` (deleted, or its token made
 *   again), `webhookKindNotSupported` (not an incoming webhook),
 *   `chatNotFound` (no such chat, or the bot is not in it),
 *   `chatKindNotSupported` (a person's private chat, a direct message),
 *   `cannotPost` (the bot may not post there);
 * - a website's: `notWordPress` (no WordPress API at the address),
 *   `cannotPublish` (the user may not publish posts or upload files),
 *   `publicationRequired` and `publicationNotFound` (the Hashnode
 *   publication to name, or not found), `planRequired` (the Hashnode
 *   publication lacks the plan its API needs).
 *
 * Never the platform's own message.
 */
export class SignInRefused extends Schema.TaggedError<
  SignInRefused,
  { readonly brand: unique symbol }
>()("SignInRefused", {
  reason: Schema.Literals([
    "denied",
    "credentialsRefused",
    "invalidServer",
    "serverNotAllowed",
    "failed",
    "notAWebhook",
    "webhookNotFound",
    "webhookKindNotSupported",
    "chatNotFound",
    "chatKindNotSupported",
    "cannotPost",
    "notWordPress",
    "cannotPublish",
    "publicationRequired",
    "publicationNotFound",
    "planRequired",
  ]),
}) {}
