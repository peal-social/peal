import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryGate } from "peal-domain-social-accounts/Gate";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { Tokens } from "peal-domain-social-accounts/Tokens.external";
import type { Grant, SiteAccountAdapter } from "../../src/Platforms/Adapter.ts";
import { adaptersOf } from "../../src/Platforms/Registry.ts";
import { claimOf, connectReached, saveSignIn } from "../../src/SocialAccounts/Connect.ts";
import { tokenCipherOf } from "../../src/SocialAccounts/TokenCipher.ts";
import { MemoryTokenRows } from "../../src/SocialAccounts/TokenRows.ts";
import { TokensLive } from "../../src/SocialAccounts/TokensLive.ts";
import { TokenVault, TokenVaultLive } from "../../src/SocialAccounts/TokenVault.ts";
import { mockSocialAccountsClient, stubView } from "../stubs.ts";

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
          const afterDiscard = yield* vault.current(accountId);
          assert.isTrue(Option.isNone(afterDiscard));
          // The set the platform holds now is the renewed one: it is the one taken back.
          assert.deepStrictEqual(revoked, [secret(2).accessToken]);
          // A renewal asked afterwards saves nothing.
          const late = yield* Effect.flip(
            tokens.renew({ accountId, generation: Generation.make(1) }),
          );
          assert.strictEqual(late._tag, "PlatformUnavailable");
          const afterLateRenew = yield* vault.current(accountId);
          assert.isTrue(Option.isNone(afterLateRenew));
        }).pipe(Effect.provide([layer, RuntimeContext.phantom]));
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
          const remainingFrom = yield* vault.current(from);
          assert.isTrue(Option.isNone(remainingFrom));
          const handedOption = yield* vault.current(to);
          const handed = Option.getOrUndefined(handedOption);
          assert.strictEqual(handed?.generation, 2);
          assert.strictEqual(handed?.secret.accessToken, secret(2).accessToken);
        }).pipe(Effect.provide([layer, RuntimeContext.phantom]));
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
          const signedInGeneration = yield* Fiber.join(signIn);
          assert.strictEqual(signedInGeneration, 3);
          const current = yield* vault.current(accountId);
          assert.deepInclude(Option.getOrUndefined(current), {
            generation: 3,
            source: "signIn",
            secret: secret(9),
          });
        }).pipe(Effect.provide([layer, RuntimeContext.phantom]));
      }),
  );

  it.effect(
    "connectReached on a moved account before rebind allocates above the account generation (even if Access lagged) and rebind never overwrites it",
    () =>
      Effect.gen(function* () {
        const { layer } = yield* setUp;
        yield* Effect.gen(function* () {
          const vault = yield* TokenVault;
          const tokens = yield* Tokens;
          const workspaceId = WorkspaceId.make("ws-move-race");
          const [from, to] = [
            SocialAccountId.make("acc-move-from"),
            SocialAccountId.make("acc-move-to"),
          ];
          const platformAccountId = "ext-user-1";
          const claim = yield* claimOf(workspaceId, "devto", platformAccountId);

          // Source account A holds gens 1..3 before Move; target account B starts at aggGen=3 with no vault rows yet.
          yield* vault.save(from, "devto", secret(1), "signIn");
          yield* vault.save(from, "devto", secret(2), "renewal");
          yield* vault.save(from, "devto", secret(3), "renewal");

          let aggGen = 3;
          let accessReads = 0;
          const recorded: Array<number> = [];
          const fakeClient = yield* SocialAccountsInternalApi.Client.pipe(
            Effect.provide(
              mockSocialAccountsClient({
                Access: stubView(() =>
                  Effect.sync(() => {
                    accessReads += 1;
                    // First read simulates lagging Access view returning Unknown; second read (caught up) returns gen 3.
                    if (accessReads === 1) return { _tag: "Unknown" as const };
                    return {
                      _tag: "Connected" as const,
                      workspaceId,
                      platform: "devto" as const,
                      login: null,
                      claim,
                      generation: aggGen,
                      scopes: [],
                      disabled: false,
                      reconnectNeeded: false,
                    };
                  }),
                ),
                ReconnectAccount: (input) =>
                  Effect.sync(() => {
                    recorded.push(input.generation);
                    if (input.generation > aggGen) {
                      aggGen = input.generation;
                    }
                    return {
                      reply: { status: "active" as const, reconnectNeeded: false },
                      stream: `Account/${to}`,
                      version: 1,
                      events: [],
                      commits: [{ stream: `Account/${to}`, version: 1 }],
                    };
                  }),
              }),
            ),
          );

          yield* connectReached(
            fakeClient,
            Headers.empty,
            { workspaceId, platform: "devto", login: null, accountId: to },
            {
              platformAccountId,
              handle: "@synthetic",
              displayName: null,
              avatarUrl: null,
              secret: secret(99),
              lifetime: { _tag: "Lasting" },
              scopes: [],
            },
          );

          // First try hit gen 1 (no-op on aggGen=3), dropped gen 1, caught Access up to 3, and committed gen 4.
          assert.deepStrictEqual(recorded, [1, 4]);
          assert.strictEqual(aggGen, 4);

          // Delayed Departure.rebind(from, to) must remove `from` without overwriting `to`'s gen 4 sign-in.
          yield* tokens.rebind({ from, to });
          const remainingFrom = yield* vault.current(from);
          assert.isTrue(Option.isNone(remainingFrom));
          const currentOption = yield* vault.current(to);
          const current = Option.getOrUndefined(currentOption);
          assert.strictEqual(current?.generation, 4);
          assert.strictEqual(current?.secret.accessToken, secret(99).accessToken);
        }).pipe(Effect.provide([layer, RuntimeContext.phantom]));
      }),
  );
});
