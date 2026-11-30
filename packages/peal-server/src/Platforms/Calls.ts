import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { type Lost, Gate, type NotTaken } from "peal-domain-social-accounts/Gate";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { type OpenSet, TokenVault } from "../SocialAccounts/TokenVault.ts";
import type { Grant, PlatformAdapter } from "./Adapter.ts";
import { TokenRefused } from "./Refusal/TokenRefused.ts";
import { Unavailable } from "./Refusal/Unavailable.ts";
import { Unusable } from "./Refusal/Unusable.ts";
import { PlatformAdapters } from "./Registry.ts";
import { isRunningOut, renewAndSave, type Saved } from "./Renewal.ts";

/** How a call made through the gate can fail, besides its own refusals. */
export type GateFailure = Unusable | Unavailable | NotTaken | Lost;

/**
 * Every model's way to a platform: `through` runs `use` inside the
 * account's gate, with its adapter and the token in force, after Peal's
 * own checks (the account connected, on, not waiting for a reconnect; an
 * adapter; a token set it can open). Inside the turn:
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
 * Use it from every port that reaches a platform: publishing's, the
 * inbox's, analytics', the sites'. Never call an adapter outside it.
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
  }
>()("Peal/Platforms/PlatformCalls") {}

const isTokenRefused = (error: unknown): boolean => error instanceof TokenRefused;

export const PlatformCallsLive = Layer.effect(
  PlatformCalls,
  Effect.gen(function* () {
    const gate = yield* Gate;
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const adapters = yield* PlatformAdapters;
    const vault = yield* TokenVault;

    const recordRenewal = (socialAccountId: SocialAccountId, saved: Saved) =>
      socialAccounts
        .RecordRenewal({
          accountId: socialAccountId,
          generation: Generation.make(saved.generation),
          lifetime: saved.lifetime,
          scopes: [...saved.scopes],
        })
        .pipe(Effect.asVoid, Effect.orDie);

    const reject = (socialAccountId: SocialAccountId, generation: number, cause: "tokenRefused" | "renewalRefused") =>
      socialAccounts
        .RejectToken({ accountId: socialAccountId, generation: Generation.make(generation), cause, issuedAt: null })
        .pipe(Effect.asVoid, Effect.orDie, Effect.andThen(Effect.fail(new Unusable({ reason: "reconnectNeeded" }))));

    /** Renews `set`, saves it and records it; a refusal rejects the set. */
    const renewed = (adapter: PlatformAdapter, socialAccountId: SocialAccountId, set: OpenSet) =>
      renewAndSave(adapter, socialAccountId, set).pipe(
        Effect.provideService(TokenVault, vault),
        Effect.tap((saved) => recordRenewal(socialAccountId, saved)),
        Effect.catchTag("TokenRefused", () => reject(socialAccountId, set.generation, "renewalRefused")),
        Effect.flatMap(() => vault.current(socialAccountId)),
        Effect.flatMap((next) =>
          Option.isSome(next) ? Effect.succeed(next.value) : Effect.fail(new Unusable({ reason: "noToken" })),
        ),
      );

    return PlatformCalls.of({
      through: <A, E>(socialAccountId: SocialAccountId, use: (adapter: PlatformAdapter, grant: Grant) => Effect.Effect<A, E>) =>
        gate.serial(
          socialAccountId,
          Effect.gen(function* () {
            const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(Effect.orDie);
            if (access === null || access._tag !== "Connected") return yield* new Unusable({ reason: "disconnected" });
            if (access.disabled) return yield* new Unusable({ reason: "disabled" });
            if (access.reconnectNeeded) return yield* new Unusable({ reason: "reconnectNeeded" });
            const adapter = adapters.of(access.platform);
            if (adapter === undefined) return yield* new Unusable({ reason: "noAdapter" });
            const current = yield* vault.current(socialAccountId);
            if (Option.isNone(current)) return yield* new Unusable({ reason: "noToken" });
            let set = current.value;
            if (isRunningOut(set, yield* DateTime.now) && adapter.renew !== undefined) {
              set = yield* renewed(adapter, socialAccountId, set);
            }
            const grantOf = (of: OpenSet): Grant => ({ socialAccountId, secret: of.secret });
            const first = yield* use(adapter, grantOf(set)).pipe(Effect.result);
            if (first._tag === "Success") return first.success;
            if (!isTokenRefused(first.failure)) return yield* Effect.fail(first.failure);
            // Refused once: renew, and try once more with the new set.
            if (adapter.renew === undefined) return yield* reject(socialAccountId, set.generation, "tokenRefused");
            const again = yield* renewed(adapter, socialAccountId, set);
            const second = yield* use(adapter, grantOf(again)).pipe(Effect.result);
            if (second._tag === "Success") return second.success;
            if (!isTokenRefused(second.failure)) return yield* Effect.fail(second.failure);
            return yield* reject(socialAccountId, again.generation, "tokenRefused");
          }),
        ),
    });
  }),
);
