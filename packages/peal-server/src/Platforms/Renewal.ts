import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { TokenLifetime } from "peal-domain-social-accounts/Token/TokenLifetime";
import { type OpenSet, TokenVault } from "../SocialAccounts/TokenVault.ts";
import type { PlatformAdapter } from "./Adapter.ts";
import { NewerSignIn } from "./Refusal/NewerSignIn.ts";
import { TokenRefused } from "./Refusal/TokenRefused.ts";
import { Unavailable } from "./Refusal/Unavailable.ts";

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
 *
 * The gate's turn may end while a renewal runs (its runner gone, its time
 * up), and the next caller's turn begin with the same set: so the renewal
 * holds the account's renewal lock (`TokenVault.exclusive`, across every
 * runner) from before it reads the vault again to after the save, and a
 * set renewed meanwhile is answered as it was saved, the platform not
 * asked again with a refresh token already spent.
 *
 * A member's sign-in saves its set under the same lock
 * (`connectReached`), and a departing account's sets are discarded under
 * it (`TokensLive`): so a sign-in's newer set read there wins
 * (`NewerSignIn`: nothing renewed), and an account with no set left is
 * renewed no more (`Unavailable`): nothing is saved after a discard.
 */
export const renewAndSave = (
  adapter: Pick<PlatformAdapter, "renew">,
  socialAccountId: SocialAccountId,
  set: OpenSet,
) =>
  Effect.gen(function* () {
    const vault = yield* TokenVault;
    if (adapter.renew === undefined) return yield* TokenRefused.make();
    const renew = adapter.renew;
    return yield* vault.exclusive(
      socialAccountId,
      Effect.gen(function* () {
        const newest = yield* vault.current(socialAccountId);
        if (Option.isNone(newest)) return yield* Unavailable.make({ code: null });
        if (newest.value.generation > set.generation && newest.value.source === "signIn") {
          return yield* NewerSignIn.make({ generation: newest.value.generation });
        }
        if (newest.value.generation > set.generation) {
          const already: Saved = {
            generation: newest.value.generation,
            lifetime: newest.value.secret.lifetime ?? { _tag: "Lasting" },
            scopes: newest.value.secret.scopes ?? [],
          };
          return already;
        }
        return yield* renewed(renew, vault, socialAccountId, set);
      }),
    );
  }) satisfies Effect.Effect<Saved, TokenRefused | Unavailable | NewerSignIn, TokenVault>;

/** The platform's renewal and its save, uninterruptible: a rotating refresh token works once. */
const renewed = (
  renew: NonNullable<PlatformAdapter["renew"]>,
  vault: TokenVault["Service"],
  socialAccountId: SocialAccountId,
  set: OpenSet,
): Effect.Effect<Saved, TokenRefused | Unavailable> =>
  Effect.uninterruptible(
    Effect.gen(function* () {
      const answer = yield* renew({ socialAccountId, secret: set.secret });
      const generation = yield* vault
        .save(
          socialAccountId,
          set.platform,
          { ...answer.secret, lifetime: answer.lifetime, scopes: answer.scopes },
          "renewal",
        )
        .pipe(
          // A defect is tried again too: the cause, failure or defect, is what is retried.
          Effect.sandbox,
          Effect.retry({ schedule: Schedule.spaced("200 millis"), times: 5 }),
          Effect.catch(Effect.failCause),
          Effect.orDie,
        );
      const saved: Saved = { generation, lifetime: answer.lifetime, scopes: answer.scopes };
      return saved;
    }),
  );
