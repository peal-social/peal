import { Gate } from "peal-domain-social-accounts/Gate";
import { PlatformUnavailable, Superseded, Tokens } from "peal-domain-social-accounts/Tokens.external";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { PlatformAdapters } from "./PlatformAdapters.ts";
import { TokenVault } from "./TokenVault.ts";

/**
 * The social accounts model's `Tokens`, over the {@link TokenVault} and the
 * platform adapters, as its contract says (`Tokens.external.ts`): a renewal
 * runs in the account's gate; a set already renewed is answered without
 * asking the platform; a newer sign-in's set wins (`Superseded`); and from
 * the platform's answer to the save nothing interrupts it. An account with
 * no set (one handed over and not rebound yet), a platform without an
 * adapter, or a gate that did not take the call answers unavailable.
 */
export const TokensLive = Tokens.toLayer(
  Effect.gen(function* () {
    const vault = yield* TokenVault;
    const gate = yield* Gate;
    const adapters = yield* PlatformAdapters;
    const unavailable = new PlatformUnavailable();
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
                if (set.source === "signIn") return yield* new Superseded({ generation: Generation.make(set.generation) });
                return { generation: Generation.make(set.generation), lifetime: { _tag: "Lasting" as const }, scopes: [] };
              }
              const adapter = adapters.of(set.platform);
              if (adapter === undefined) return yield* unavailable;
              const renewed = yield* adapter.renew(set.secret);
              // A rotated refresh token works once: once the platform answered, the save is not interrupted.
              const saved = yield* Effect.uninterruptible(vault.save(accountId, set.platform, renewed.secret, "renewal"));
              return { generation: Generation.make(saved), lifetime: renewed.lifetime, scopes: renewed.scopes };
            }),
          )
          .pipe(Effect.catchTag(["NotTaken", "Lost"], () => Effect.fail(unavailable))),
      rebind: ({ from, to }) => vault.rebind(from, to).pipe(Effect.as({})),
      // No platform revokes anything yet: no adapter is ported.
      discard: ({ accountId }) => vault.discard(accountId).pipe(Effect.as({})),
    };
  }),
);
