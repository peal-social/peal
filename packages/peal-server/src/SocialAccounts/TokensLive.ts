import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Gate } from "peal-domain-social-accounts/Gate";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import {
  PlatformUnavailable,
  RenewalRefused,
  Superseded,
  Tokens,
} from "peal-domain-social-accounts/Tokens.external";
import { OAuthAppsStore } from "../Platforms/Connect/OAuthAppsStore.ts";
import { PlatformAdapters } from "../Platforms/Registry.ts";
import { renewAndSave, resolveByoClient } from "../Platforms/Renewal.ts";
import { TokenVault } from "./TokenVault.ts";

/**
 * The social accounts model's `Tokens`, over the {@link TokenVault} and the
 * platform adapters, as its contract says (`Tokens.external.ts`): a renewal
 * runs in the account's gate, and renews and saves in one uninterrupted
 * step (`renewAndSave`); a set already renewed is answered as it was saved,
 * without asking the platform; a newer sign-in's set wins (`Superseded`),
 * read in the gate or, for one saved meanwhile, under the renewal lock.
 * A discard takes the same lock, so no renewal saves a set after it.
 * The platform's own refusal is `RenewalRefused`; no answer, an account
 * with no set (one handed over and not rebound yet), a platform without an
 * adapter or a renewal, or a gate that did not take the call is
 * unavailable, and marks nothing.
 */
export const TokensLive = Tokens.toLayer(
  Effect.gen(function* () {
    const vault = yield* TokenVault;
    const gate = yield* Gate;
    const adapters = yield* PlatformAdapters;
    const oauthApps = yield* Effect.serviceOption(OAuthAppsStore);

    const withOAuthApps = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Option.isSome(oauthApps)
        ? effect.pipe(Effect.provideService(OAuthAppsStore, oauthApps.value))
        : effect;
    const unavailable = PlatformUnavailable.make();
    return {
      renew: ({ accountId, generation }) =>
        gate
          .serial(
            accountId,
            Effect.gen(function* () {
              const current = yield* vault.current(accountId);
              if (Option.isNone(current)) return yield* unavailable;
              const set = current.value;
              if (set.generation > generation) {
                if (set.source === "signIn")
                  return yield* Superseded.make({ generation: Generation.make(set.generation) });
                return {
                  generation: Generation.make(set.generation),
                  lifetime: set.secret.lifetime ?? { _tag: "Lasting" as const },
                  scopes: set.secret.scopes ?? [],
                };
              }
              const adapter = adapters.of(set.platform);
              if (adapter?.renew === undefined) return yield* unavailable;
              const saved = yield* renewAndSave(adapter, accountId, set).pipe(
                Effect.provideService(TokenVault, vault),
                withOAuthApps,
                Effect.catchTags({
                  TokenRefused: () => Effect.fail(RenewalRefused.make()),
                  Unavailable: () => Effect.fail(unavailable),
                  NewerSignIn: ({ generation: signedIn }) =>
                    Effect.fail(Superseded.make({ generation: Generation.make(signedIn) })),
                }),
              );

              return {
                generation: Generation.make(saved.generation),
                lifetime: saved.lifetime,
                scopes: [...saved.scopes],
              };
            }),
          )
          .pipe(Effect.catchTag(["NotTaken", "Lost"], () => Effect.fail(unavailable))),
      // Under both accounts' renewal locks, taken in one order so two never
      // wait on each other: a renewal of the old account running saves
      // first and its set is handed over; one that comes after finds no set
      // left there; none of the new account renews a set half handed.
      rebind: ({ from, to }) => {
        const [first, second] = from < to ? [from, to] : [to, from];
        return vault
          .exclusive(first, vault.exclusive(second, vault.rebind(from, to)))
          .pipe(Effect.as({}));
      },
      // Best effort, ten seconds at most: the grant is taken back at the
      // platform where it allows it, then every set is forgotten. Under the
      // account's renewal lock: a renewal running waits to have saved its
      // set, which is then the one revoked, and one that comes after finds
      // no set and saves nothing (`renewAndSave`).
      discard: ({ accountId }) =>
        vault.exclusive(
          accountId,
          Effect.gen(function* () {
            const current = yield* vault.current(accountId);
            if (Option.isSome(current)) {
              const revoke = adapters.of(current.value.platform)?.revoke;
              // One grant may reach several accounts (a Google user's locations, a channel in two
              // workspaces): revoked only while no other account holds a set of it.
              const grant = current.value.secret.grant;
              const shared =
                grant !== undefined &&
                (yield* vault.grantHeldElsewhere(accountId, current.value.platform, grant));
              if (revoke !== undefined && !shared) {
                const client = yield* resolveByoClient(oauthApps, current.value).pipe(
                  Effect.orElseSucceed(() => null),
                );
                yield* revoke({
                  socialAccountId: accountId,
                  secret: current.value.secret,
                  ...(client === null ? {} : { client }),
                }).pipe(Effect.timeout("10 seconds"), Effect.ignore);
              }
            }
            yield* vault.discard(accountId);

            return {};
          }),
        ),
    };
  }),
);
