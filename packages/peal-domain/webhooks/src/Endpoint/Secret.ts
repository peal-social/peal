import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { secretOverlap } from "../Limits.ts";

/**
 * A signing secret, by its handle in the `Secrets` store: never the secret
 * itself, which stays out of every event. Whoever creates an endpoint or
 * rotates its secret draws it (`whsec_` and 32 random bytes in base64, as
 * the Standard Webhooks specification has it), seals it in the store bound
 * to the endpoint, shows it to the person once, and sends this handle with
 * the command. The store deletes a secret no endpoint recorded within a
 * quarter of an hour.
 */
export const SecretId = Schema.NonEmptyString.pipe(Schema.brand("SecretId"));
export type SecretId = typeof SecretId.Type;

/** An endpoint's secret, and the one before its last rotation, which still signs until `until`. */
export const Secret = Schema.Struct({
  current: SecretId,
  previous: Schema.NullOr(Schema.Struct({ secretId: SecretId, until: Schema.DateTimeUtc })),
});
export type Secret = typeof Secret.Type;

/** The secrets that sign at `now`: the current one, and the previous one within its overlap. */
export const signingAt = (secret: Secret, now: DateTime.Utc): ReadonlyArray<SecretId> =>
  secret.previous !== null && DateTime.isLessThan(now, secret.previous.until)
    ? [secret.current, secret.previous.secretId]
    : [secret.current];

/** The secret after a rotation at `now`: the old one signs beside the new one for `secretOverlap`. */
export const rotated = (secret: Secret, next: SecretId, now: DateTime.Utc): Secret => ({
  current: next,
  previous: { secretId: secret.current, until: DateTime.addDuration(now, secretOverlap) },
});
