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

/** A secret an endpoint no longer signs with first, which still signs beside the current one until `until`. */
export const Retiring = Schema.Struct({ secretId: SecretId, until: Schema.DateTimeUtc });
export type Retiring = typeof Retiring.Type;

/**
 * How many secrets sign a delivery at most: the current one and the
 * newest of those still inside their 24 hours. A rotation past it drops
 * the oldest, whose receivers then fail to verify.
 */
export const maxSigningSecrets = 10;

/**
 * An endpoint's secret, the one before its last rotation, and the ones
 * before that (`earlier`, newest first), each of which still signs until
 * its `until`, so a rotation retried within the day drops none of them.
 */
export const Secret = Schema.Struct({
  current: SecretId,
  previous: Schema.NullOr(Retiring),
  earlier: Retiring.pipe(Schema.Array, Schema.optionalKey),
});
export type Secret = typeof Secret.Type;

const retiring = (secret: Secret): ReadonlyArray<Retiring> => [
  ...(secret.previous === null ? [] : [secret.previous]),
  ...(secret.earlier ?? []),
];

/** The secrets that sign at `now`: the current one, then every retiring one within its overlap, newest first. */
export const signingAt = (secret: Secret, now: DateTime.Utc): ReadonlyArray<SecretId> => [
  secret.current,
  ...retiring(secret)
    .filter((entry) => DateTime.isLessThan(now, entry.until))
    .map((entry) => entry.secretId),
];

/** Every secret the endpoint holds, whether or not its overlap is over: what the `Secrets` store keeps for it. */
export const heldSecrets = (secret: Secret): ReadonlyArray<SecretId> => [
  secret.current,
  ...retiring(secret).map((entry) => entry.secretId),
];

/**
 * The secret after a rotation at `now`: the old one signs beside the new
 * one for `secretOverlap`, and the ones before it until their own end; a
 * secret whose overlap is over is forgotten, and no more than
 * {@link maxSigningSecrets} are kept.
 */
export const rotated = (secret: Secret, next: SecretId, now: DateTime.Utc): Secret => {
  const earlier = retiring(secret)
    .filter((entry) => DateTime.isLessThan(now, entry.until))
    .slice(0, maxSigningSecrets - 2);
  return {
    current: next,
    previous: { secretId: secret.current, until: DateTime.addDuration(now, secretOverlap) },
    ...(earlier.length === 0 ? {} : { earlier }),
  };
};
