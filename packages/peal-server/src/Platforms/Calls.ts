import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { AccessState } from "peal-domain-social-accounts/Account/Access.view";
import { type Lost, Gate, type NotTaken } from "peal-domain-social-accounts/Gate";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { CurrentPlatform, recordPublishRetry } from "../DomainMetrics.ts";
import { type OpenSet, TokenVault } from "../SocialAccounts/TokenVault.ts";
import { type AnyAdapter, type Grant, makesPosts, type PlatformAdapter } from "./Adapter.ts";
import { OAuthAppsStore } from "./Connect/OAuthAppsStore.ts";
import { TokenRefused } from "./Refusal/TokenRefused.ts";
import type { Unavailable } from "./Refusal/Unavailable.ts";
import { Unusable } from "./Refusal/Unusable.ts";
import { PlatformAdapters } from "./Registry.ts";
import { isRunningOut, renewAndSave, type Saved } from "./Renewal.ts";

/** How a call made through the gate can fail, besides its own refusals. */
export type GateFailure = Unusable | Unavailable | NotTaken | Lost;

/** What the social accounts model says of an account Peal may call: its workspace, platform, scopes and switches. */
export type Connected = Extract<AccessState, { readonly _tag: "Connected" }>;

/**
 * Every model's way to a platform: the call runs inside the account's
 * gate, with the token in force, after Peal's own checks (the account
 * connected, on, not waiting for a reconnect; a token set it can open).
 * Inside the turn:
 *
 * - a set whose access token has run out is renewed before the call;
 * - a call whose token the platform refuses renews it once and tries once
 *   more; a renewal the platform refuses, or a second refusal, records
 *   the account's set as rejected (it asks to be reconnected) and fails
 *   `Unusable` `reconnectNeeded`;
 * - a renewal the platform did not answer fails `Unavailable` and marks
 *   nothing: only the platform's own refusal ever marks an account;
 * - a renewal saved is recorded on the account (`RecordRenewal`), so its
 *   deadlines follow the new set.
 *
 * `through` is publishing's door: the platform's `PlatformAdapter` and the
 * grant. `withToken` is the door of a port that brings its own adapter
 * (the inbox's, analytics', the sites'): the grant and what `Access` says,
 * with `refused` telling which of the call's failures is the platform
 * refusing the token. Both renew with the platform's `PlatformAdapter`.
 * Never call a platform outside one of them.
 */
export class PlatformCalls extends Context.Service<
  PlatformCalls,
  {
    /**
     * `E` keeps `TokenRefused` where `use` can fail with it, although the
     * caller never sees one: it ends as a renewal, or `Unusable`.
     */
    readonly through: <A, E>(
      socialAccountId: SocialAccountId,
      use: (adapter: PlatformAdapter, grant: Grant) => Effect.Effect<A, E>,
    ) => Effect.Effect<A, E | GateFailure>;
    /**
     * As `through`, for a port with its own adapter: the token in force,
     * renewed first if it ran out; `refused` says which of `use`'s
     * failures is the platform refusing the token. An account on a
     * platform whose `PlatformAdapter` does not renew is never renewed: a
     * refusal marks it at once.
     */
    readonly withToken: <A, E>(
      socialAccountId: SocialAccountId,
      use: (grant: Grant, access: Connected) => Effect.Effect<A, E>,
      refused: (error: E) => boolean,
    ) => Effect.Effect<A, E | GateFailure>;
  }
>()("Peal/Platforms/PlatformCalls") {}

const isTokenRefused = Schema.is(TokenRefused);

export const PlatformCallsLive = Layer.effect(
  PlatformCalls,
  Effect.gen(function* () {
    const gate = yield* Gate;
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const adapters = yield* PlatformAdapters;
    const vault = yield* TokenVault;
    const oauthApps = yield* Effect.serviceOption(OAuthAppsStore);
    const withOAuthApps = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Option.isSome(oauthApps)
        ? effect.pipe(Effect.provideService(OAuthAppsStore, oauthApps.value))
        : effect;

    const recordRenewal = (socialAccountId: SocialAccountId, saved: Saved) =>
      socialAccounts
        .RecordRenewal({
          accountId: socialAccountId,
          generation: Generation.make(saved.generation),
          lifetime: saved.lifetime,
          scopes: [...saved.scopes],
        })
        .pipe(Effect.asVoid, Effect.orDie);

    const reject = (
      socialAccountId: SocialAccountId,
      generation: number,
      cause: "tokenRefused" | "renewalRefused",
    ) =>
      socialAccounts
        .RejectToken({
          accountId: socialAccountId,
          generation: Generation.make(generation),
          cause,
          issuedAt: null,
        })
        .pipe(
          Effect.asVoid,
          Effect.orDie,
          Effect.andThen(Effect.fail(Unusable.make({ reason: "reconnectNeeded" }))),
        );

    /** Renews `set`, saves it and records it; a refusal rejects the set. */
    const renewed = (
      adapter: Pick<AnyAdapter, "renew">,
      socialAccountId: SocialAccountId,
      set: OpenSet,
    ) =>
      renewAndSave(adapter, socialAccountId, set).pipe(
        Effect.provideService(TokenVault, vault),
        withOAuthApps,
        Effect.tap((saved) => recordRenewal(socialAccountId, saved)),
        Effect.catchTags({
          TokenRefused: () => reject(socialAccountId, set.generation, "renewalRefused"),
          // A member signed in meanwhile: their set is the one to use, and their sign-in records it.
          NewerSignIn: () => Effect.void,
        }),
        Effect.flatMap(() => vault.current(socialAccountId)),
        Effect.flatMap((next) =>
          Effect.fromOption(next, () => Unusable.make({ reason: "noToken" })),
        ),
      );

    /**
     * The turn both doors share. `call` answers the call to make with the
     * account's platform adapter, or fails before anything is sent
     * (publishing's door refuses an account whose platform has none).
     */
    const turn = <A, E>(
      socialAccountId: SocialAccountId,
      call: (
        adapter: AnyAdapter | undefined,
        access: Connected,
      ) => Effect.Effect<(grant: Grant) => Effect.Effect<A, E>, Unusable>,
      refused: (error: E) => boolean,
    ): Effect.Effect<A, E | GateFailure> =>
      gate.serial(
        socialAccountId,
        Effect.gen(function* () {
          const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
            Effect.orDie,
          );
          if (access?._tag === "Pending") return yield* Unusable.make({ reason: "pending" });
          if (access === null || access._tag !== "Connected")
            return yield* Unusable.make({ reason: "disconnected" });
          if (access.disabled) return yield* Unusable.make({ reason: "disabled" });
          if (access.reconnectNeeded) return yield* Unusable.make({ reason: "reconnectNeeded" });
          const adapter = adapters.of(access.platform);
          const use = yield* call(adapter, access);
          const current = yield* vault.current(socialAccountId);
          if (Option.isNone(current)) return yield* Unusable.make({ reason: "noToken" });
          const withPlatform = <X, Y>(eff: Effect.Effect<X, Y>) =>
            eff.pipe(Effect.provideService(CurrentPlatform, access.platform));
          let set = current.value;
          if (adapter?.renew !== undefined) {
            const now = yield* DateTime.now;
            if (isRunningOut(set, now)) {
              set = yield* withPlatform(renewed(adapter, socialAccountId, set));
            }
          }
          const grantOf = (of: OpenSet): Grant => ({ socialAccountId, secret: of.secret });
          const first = yield* withPlatform(use(grantOf(set))).pipe(Effect.result);
          if (first._tag === "Success") return first.success;
          if (!refused(first.failure)) return yield* Effect.fail(first.failure);
          // Refused once: renew, and try once more with the new set.
          if (adapter?.renew === undefined)
            return yield* reject(socialAccountId, set.generation, "tokenRefused");
          yield* recordPublishRetry(access.platform, "token_renew");
          const again = yield* withPlatform(renewed(adapter, socialAccountId, set));
          const second = yield* withPlatform(use(grantOf(again))).pipe(Effect.result);
          if (second._tag === "Success") return second.success;
          if (!refused(second.failure)) return yield* Effect.fail(second.failure);
          return yield* reject(socialAccountId, again.generation, "tokenRefused");
        }),
      );

    return PlatformCalls.of({
      through: <A, E>(
        socialAccountId: SocialAccountId,
        use: (adapter: PlatformAdapter, grant: Grant) => Effect.Effect<A, E>,
      ) =>
        turn<A, E>(
          socialAccountId,
          (adapter) =>
            adapter === undefined || !makesPosts(adapter)
              ? Effect.fail(Unusable.make({ reason: "noAdapter" }))
              : Effect.succeed((grant: Grant) => use(adapter, grant)),
          isTokenRefused,
        ),
      withToken: <A, E>(
        socialAccountId: SocialAccountId,
        use: (grant: Grant, access: Connected) => Effect.Effect<A, E>,
        refused: (error: E) => boolean,
      ) =>
        turn<A, E>(
          socialAccountId,
          (_, access) => Effect.succeed((grant: Grant) => use(grant, access)),
          refused,
        ),
    });
  }),
);
