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
 * - `failed`: the platform answered something Peal cannot use.
 *
 * Never the platform's own message.
 */
export class SignInRefused extends Schema.TaggedError<SignInRefused>()("SignInRefused", {
  reason: Schema.Literals(["denied", "credentialsRefused", "invalidServer", "serverNotAllowed", "failed"]),
}) {}
