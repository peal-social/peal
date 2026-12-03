import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { MemoryGate } from "peal-domain-social-accounts/Gate";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { Tokens } from "peal-domain-social-accounts/Tokens.external";
import type { Grant, SiteAccountAdapter } from "../../src/Platforms/Adapter.ts";
import { adaptersOf } from "../../src/Platforms/Registry.ts";
import { saveSignIn } from "../../src/SocialAccounts/Connect.ts";
import { tokenCipherOf } from "../../src/SocialAccounts/TokenCipher.ts";
import { MemoryTokenRows } from "../../src/SocialAccounts/TokenRows.ts";
import { TokensLive } from "../../src/SocialAccounts/TokensLive.ts";
import { TokenVault, TokenVaultLive } from "../../src/SocialAccounts/TokenVault.ts";

// The model's `Tokens` over the vault in memory, with a platform whose
// renewal waits until the test lets it answer. Synthetic keys and tokens only.

const keyring = `k1:${Buffer.alloc(32, 7).toString("base64")}`;
const secret = (n: number) => ({
  accessToken: `synthetic-access-${n}`,
  refreshToken: `synthetic-refresh-${n}`,
});

const setUp = Effect.gen(function* () {
  const answer = yield* Deferred.make<void>();
  const asked = yield* Deferred.make<void>();
  const revoked: Array<string> = [];
  const adapter: SiteAccountAdapter = {
    platform: "devto",
    capabilities: { server: false, threads: false, maxMedia: 0, lookUp: false },
    signIn: { _tag: "Secret", connect: () => Effect.die("not signed in here") },
    renew: () =>
      Deferred.succeed(asked, undefined).pipe(
        Effect.andThen(Deferred.await(answer)),
        Effect.as({ secret: secret(2), lifetime: { _tag: "Lasting" as const }, scopes: [] }),
      ),
    revoke: (grant: Grant) => Effect.sync(() => void revoked.push(grant.secret.accessToken)),
  };
  const vault = TokenVaultLive.pipe(
    Layer.provide(Layer.mergeAll(MemoryTokenRows, tokenCipherOf(keyring))),
  );
  const layer = TokensLive.pipe(
    Layer.provide(Layer.mergeAll(MemoryGate, adaptersOf([adapter]))),
    Layer.provideMerge(vault),
  );
  return { answer, asked, revoked, layer };
});

describe("Tokens", () => {
  it.effect(
    "an account disconnected while its token is renewed keeps no set: the renewed one is revoked and deleted",
    () =>
      Effect.gen(function* () {
        const { answer, asked, revoked, layer } = yield* setUp;
        yield* Effect.gen(function* () {
          const vault = yield* TokenVault;
          const tokens = yield* Tokens;
          const accountId = SocialAccountId.make("acc-synthetic-1");
          yield* vault.save(accountId, "devto", secret(1), "signIn");
          const renewal = yield* Effect.forkChild(
            tokens.renew({ accountId, generation: Generation.make(1) }),
          );
          yield* Deferred.await(asked);
          // The account leaves while the platform has the refresh token: Departure discards its sets.
          const discard = yield* Effect.forkChild(tokens.discard({ accountId }));
          yield* Effect.yieldNow;
          yield* Deferred.succeed(answer, undefined);
          yield* Fiber.join(renewal).pipe(Effect.ignore);
          yield* Fiber.join(discard);
          assert.isTrue(Option.isNone(yield* vault.current(accountId)));
          // The set the platform holds now is the renewed one: it is the one taken back.
          assert.deepStrictEqual(revoked, [secret(2).accessToken]);
          // A renewal asked afterwards saves nothing.
          const late = yield* Effect.flip(
            tokens.renew({ accountId, generation: Generation.make(1) }),
          );
          assert.strictEqual(late._tag, "PlatformUnavailable");
          assert.isTrue(Option.isNone(yield* vault.current(accountId)));
        }).pipe(Effect.provide(Layer.mergeAll(layer, RuntimeContext.phantom)));
      }),
  );

  it.effect(
    "an account that moves while its token is renewed hands the renewed set over, and keeps none behind",
    () =>
      Effect.gen(function* () {
        const { answer, asked, layer } = yield* setUp;
        yield* Effect.gen(function* () {
          const vault = yield* TokenVault;
          const tokens = yield* Tokens;
          const [from, to] = [
            SocialAccountId.make("acc-synthetic-2"),
            SocialAccountId.make("acc-synthetic-3"),
          ];
          yield* vault.save(from, "devto", secret(1), "signIn");
          const renewal = yield* Effect.forkChild(
            tokens.renew({ accountId: from, generation: Generation.make(1) }),
          );
          yield* Deferred.await(asked);
          // The account moves while the platform has the refresh token: Departure hands its sets over.
          const rebind = yield* Effect.forkChild(tokens.rebind({ from, to }));
          yield* Effect.yieldNow;
          yield* Deferred.succeed(answer, undefined);
          yield* Fiber.join(renewal).pipe(Effect.ignore);
          yield* Fiber.join(rebind);
          assert.isTrue(Option.isNone(yield* vault.current(from)));
          const handed = Option.getOrUndefined(yield* vault.current(to));
          assert.strictEqual(handed?.generation, 2);
          assert.strictEqual(handed?.secret.accessToken, secret(2).accessToken);
        }).pipe(Effect.provide(Layer.mergeAll(layer, RuntimeContext.phantom)));
      }),
  );

  it.effect(
    "a sign-in that lands while its account's token is renewed is saved after it, and wins",
    () =>
      Effect.gen(function* () {
        const { answer, asked, layer } = yield* setUp;
        yield* Effect.gen(function* () {
          const vault = yield* TokenVault;
          const tokens = yield* Tokens;
          const accountId = SocialAccountId.make("acc-synthetic-4");
          yield* vault.save(accountId, "devto", secret(1), "signIn");
          const renewal = yield* Effect.forkChild(
            tokens.renew({ accountId, generation: Generation.make(1) }),
          );
          yield* Deferred.await(asked);
          // A member connects the account again while the platform renews the old set.
          const signIn = yield* Effect.forkChild(saveSignIn(accountId, "devto", secret(9)));
          yield* Effect.yieldNow;
          yield* Deferred.succeed(answer, undefined);
          yield* Fiber.join(renewal).pipe(Effect.ignore);
          assert.strictEqual(yield* Fiber.join(signIn), 3);
          assert.deepInclude(Option.getOrUndefined(yield* vault.current(accountId)), {
            generation: 3,
            source: "signIn",
            secret: secret(9),
          });
        }).pipe(Effect.provide(Layer.mergeAll(layer, RuntimeContext.phantom)));
      }),
  );
});
