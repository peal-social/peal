import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { TokenLifetime } from "peal-domain-social-accounts/Token/TokenLifetime";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { type OpenSet, TokenVault } from "../SocialAccounts/TokenVault.ts";
import type { PlatformAdapter } from "./Adapter.ts";
import { TokenRefused } from "./Refusal/TokenRefused.ts";
import type { Unavailable } from "./Refusal/Unavailable.ts";

/** A renewal saved: the set's generation, how long it lasts and what it allows. */
export interface Saved {
  readonly generation: number;
  readonly lifetime: TokenLifetime;
  readonly scopes: ReadonlyArray<string>;
}

/** A token this close to its expiry is renewed before a call, which it would not outlive. */
const expiryMargin = Duration.seconds(30);

/** Whether a set's access token has run out, or is about to, by what its sign-in or renewal said. */
export const isRunningOut = (set: OpenSet, now: DateTime.Utc): boolean => {
  const lifetime = set.secret.lifetime;
  return (
    lifetime !== undefined &&
    lifetime._tag !== "Lasting" &&
    DateTime.isLessThanOrEqualTo(lifetime.expiresAt, DateTime.addDuration(now, expiryMargin))
  );
};

/**
 * Renews an account's set at its platform and saves the answer as the next
 * generation, inside the account's gate (the caller's). A rotating refresh
 * token works once, so from the request to the save nothing interrupts it
 * (the platform's call is bounded by its own time limit), and the save is
 * tried again before it gives up: only a dying process loses a renewed set.
 * A platform with no renewal refuses, as its token cannot be renewed.
 */
export const renewAndSave = (adapter: Pick<PlatformAdapter, "renew">, socialAccountId: SocialAccountId, set: OpenSet) =>
  Effect.gen(function* () {
    const vault = yield* TokenVault;
    if (adapter.renew === undefined) return yield* new TokenRefused();
    const renew = adapter.renew;
    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const renewed = yield* renew({ socialAccountId, secret: set.secret });
        const generation = yield* vault
          .save(
            socialAccountId,
            set.platform,
            { ...renewed.secret, lifetime: renewed.lifetime, scopes: renewed.scopes },
            "renewal",
          )
          .pipe(
            Effect.catchDefect((defect) => Effect.fail(defect)),
            Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 5 }),
            Effect.orDie,
          );
        const saved: Saved = { generation, lifetime: renewed.lifetime, scopes: renewed.scopes };
        return saved;
      }),
    );
  }) satisfies Effect.Effect<Saved, TokenRefused | Unavailable, TokenVault>;
