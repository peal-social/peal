import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

// From packages/peal-server/src/channels/domain/channel.ts (TokenLifetime)
// and token-policy.ts on main. The platforms' plans (how long, renewed
// ahead or kept alive) stay with the sign-ins in the server, which works
// out `renewAt`; the model only arms deadlines from it.

/**
 * How long an account's token lasts, as its sign-in or its last renewal
 * said. Never the token itself: that stays in the `Tokens` store.
 *
 * - `Lasting`: works until it is revoked (a Page's token, a website's key).
 * - `Renewable`: expires at `expiresAt`, and a refresh token renews it
 *   without the member. A call that needs it renews it when due; Peal also
 *   renews it unasked at `renewAt`, ahead of its expiry or once it has gone
 *   unused that long, so a refresh token never goes stale.
 * - `Expiring`: expires at `expiresAt` and cannot be renewed: the
 *   workspace is warned ahead of it, then must connect the account again.
 */
export const TokenLifetime = Schema.Union([
  Schema.TaggedStruct("Lasting", {}),
  Schema.TaggedStruct("Renewable", {
    expiresAt: Schema.DateTimeUtc,
    renewAt: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Expiring", {
    issuedAt: Schema.DateTimeUtc,
    expiresAt: Schema.DateTimeUtc,
  }),
]);
export type TokenLifetime = typeof TokenLifetime.Type;

/** The longest warning before a token that cannot be renewed expires: a week. */
export const warningLead = 7 * 24 * 60 * 60 * 1000;

/**
 * When to warn the workspace that a token which cannot be renewed expires:
 * a week ahead, or half its lifetime ahead when it lasts less than two
 * weeks, so a short token is not flagged the moment it is issued.
 */
export const warningAt = (issuedAt: DateTime.Utc, expiresAt: DateTime.Utc): DateTime.Utc => {
  const expires = DateTime.toEpochMillis(expiresAt);
  const half = Math.floor((expires - DateTime.toEpochMillis(issuedAt)) / 2);
  return DateTime.makeUnsafe(expires - Math.min(warningLead, half));
};

/** When the token expires, if it does. */
export const expiryOf = (lifetime: TokenLifetime): DateTime.Utc | null =>
  lifetime._tag === "Lasting" ? null : lifetime.expiresAt;
