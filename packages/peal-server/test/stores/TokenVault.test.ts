import { assert, describe, it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { TokenRefused } from "../../src/Platforms/Refusal/TokenRefused.ts";
import { renewAndSave } from "../../src/Platforms/Renewal.ts";
import { DrizzleTokenRows } from "../../src/SocialAccounts/DrizzleStores.ts";
import { TokenCipher, tokenCipherOf } from "../../src/SocialAccounts/TokenCipher.ts";
import { MemoryTokenRows, TokenRows } from "../../src/SocialAccounts/TokenRows.ts";
import { TokenVault, TokenVaultLive } from "../../src/SocialAccounts/TokenVault.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// Made-up keys of 32 bytes: never a real keyring.
const synthetic = (fill: number) => Buffer.alloc(32, fill).toString("base64");
const keyring = `k2:${synthetic(2)},k1:${synthetic(1)}`;

const implementations: ReadonlyArray<readonly [string, Layer.Layer<TokenRows>, boolean]> = [
  ["memory", MemoryTokenRows, true],
  ["drizzle", DrizzleTokenRows(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

const theCipher = TokenCipher;

const secret = (n: number) => ({
  accessToken: `synthetic-access-${n}`,
  refreshToken: `synthetic-refresh-${n}`,
});

describe("TokenCipher", () => {
  it.effect("seals with the first key, opens with any, bound to its context", () =>
    Effect.gen(function* () {
      const older = yield* Effect.provide(theCipher, tokenCipherOf(`k1:${synthetic(1)}`));
      const current = yield* Effect.provide(theCipher, tokenCipherOf(keyring));
      const sealed = yield* older.seal("synthetic-plain", "acc-1");
      assert.match(sealed, /^k1\.[\w-]+\.[\w-]+$/u);
      assert.notInclude(sealed, "synthetic-plain");
      // A rotated keyring still opens what the old key sealed, and seals with the new one.
      const opened = yield* current.open(sealed, "acc-1");
      assert.strictEqual(opened, "synthetic-plain");
      const resealed = yield* current.seal("synthetic-plain", "acc-1");
      assert.match(resealed, /^k2\./u);
      // Bound to the account: another context does not open it.
      const wrongContextExit = yield* Effect.exit(current.open(sealed, "acc-2"));
      assert.isTrue(Exit.isFailure(wrongContextExit));
    }),
  );

  it.effect("a malformed keyring stops the server", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(Effect.provide(theCipher, tokenCipherOf("k1:short")));
      assert.isTrue(Exit.hasDies(exit));
    }),
  );
});

for (const [name, rows, available] of implementations) {
  describe.skipIf(!available)(
    `TokenVault: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(
        TokenVaultLive.pipe(
          Layer.provide(Layer.mergeAll(rows, tokenCipherOf(keyring))),
          Layer.provideMerge(rows),
        ),
      )((it) => {
        it.effect("numbers each set it keeps, opens the newest, and keeps only ciphertext", () =>
          Effect.gen(function* () {
            const vault = yield* TokenVault;
            const stored = yield* TokenRows;
            const account = SocialAccountId.make(`acc-${unique()}`);
            const initial = yield* vault.current(account);
            assert.isTrue(Option.isNone(initial));
            const firstGen = yield* vault.save(account, "mastodon", secret(1), "signIn");
            assert.strictEqual(firstGen, 1);
            const secondGen = yield* vault.save(account, "mastodon", secret(2), "renewal");
            assert.strictEqual(secondGen, 2);
            const current = yield* vault.current(account);
            assert.deepInclude(Option.getOrUndefined(current), {
              generation: 2,
              platform: "mastodon",
              source: "renewal",
              secret: secret(2),
            });
            for (const row of yield* stored.all(account))
              assert.notInclude(row.sealed, "synthetic-access");
          }),
        );

        it.effect("a generation taken already is not kept twice", () =>
          Effect.gen(function* () {
            const stored = yield* TokenRows;
            const account = SocialAccountId.make(`acc-${unique()}`);
            const row = {
              accountId: account,
              generation: 1,
              platform: "x" as const,
              sealed: "k2.a.b",
              keyId: "k2",
              source: "signIn" as const,
              savedAt: new Date(),
            };
            const firstInsert = yield* stored.insert(row);
            assert.isTrue(firstInsert);
            const duplicateInsert = yield* stored.insert({ ...row, sealed: "k2.c.d" });
            assert.isFalse(duplicateInsert);
          }),
        );

        it.effect(
          "hands every set to the account it became, sealed for it, and forgets the old one",
          () =>
            Effect.gen(function* () {
              const vault = yield* TokenVault;
              const [from, to] = [
                SocialAccountId.make(`acc-${unique()}`),
                SocialAccountId.make(`acc-${unique()}`),
              ];
              yield* vault.save(from, "bluesky", secret(1), "signIn");
              yield* vault.save(from, "bluesky", secret(2), "renewal");
              yield* vault.rebind(from, to);
              yield* vault.rebind(from, to);
              const fromAfterRebind = yield* vault.current(from);
              assert.isTrue(Option.isNone(fromAfterRebind));
              const toAfterRebind = yield* vault.current(to);
              assert.deepInclude(Option.getOrUndefined(toAfterRebind), {
                generation: 2,
                secret: secret(2),
              });
              yield* vault.discard(to);
              const toAfterDiscard = yield* vault.current(to);
              assert.isTrue(Option.isNone(toAfterDiscard));
            }),
        );

        it.effect(
          "Move-then-Reconnect before rebind: afterGeneration allocates above moved generation and rebind never overwrites the newer sign-in",
          () =>
            Effect.gen(function* () {
              const vault = yield* TokenVault;
              const [from, to] = [
                SocialAccountId.make(`acc-${unique()}`),
                SocialAccountId.make(`acc-${unique()}`),
              ];
              // Source account A reached generation 3 before moving to B.
              const gen1 = yield* vault.save(from, "bluesky", secret(1), "signIn");
              assert.strictEqual(gen1, 1);
              const gen2 = yield* vault.save(from, "bluesky", secret(2), "renewal");
              assert.strictEqual(gen2, 2);
              const gen3 = yield* vault.save(from, "bluesky", secret(3), "renewal");
              assert.strictEqual(gen3, 3);
              // Before rebind(A, B) runs, user reconnects B with afterGeneration=3 -> gen 4.
              const gen4 = yield* vault.save(to, "bluesky", secret(9), "signIn", 3);
              assert.strictEqual(gen4, 4);
              // Delayed Departure.rebind(A, B) must not overwrite B's newer sign-in, and must remove A.
              yield* vault.rebind(from, to);
              const fromAfterRebind = yield* vault.current(from);
              assert.isTrue(Option.isNone(fromAfterRebind));
              const toAfterRebind = yield* vault.current(to);
              assert.deepInclude(Option.getOrUndefined(toAfterRebind), {
                generation: 4,
                source: "signIn",
                secret: secret(9),
              });
            }),
        );

        it.effect(
          "rebind skips copying old source generations even if target already holds an independent gen 1 sign-in, while still recovering partial rebind",
          () =>
            Effect.gen(function* () {
              const vault = yield* TokenVault;
              const [fromA, toB] = [
                SocialAccountId.make(`acc-${unique()}`),
                SocialAccountId.make(`acc-${unique()}`),
              ];
              yield* vault.save(fromA, "bluesky", secret(1), "signIn");
              yield* vault.save(fromA, "bluesky", secret(2), "renewal");
              yield* vault.save(fromA, "bluesky", secret(3), "renewal");
              // Independent gen 1 sign-in on B (e.g. if Access lagged before drop/retry): rebind must not overwrite it with gen 2..3.
              yield* vault.save(toB, "bluesky", secret(99), "signIn");
              yield* vault.rebind(fromA, toB);
              const fromAAfterRebind = yield* vault.current(fromA);
              assert.isTrue(Option.isNone(fromAAfterRebind));
              const toBAfterRebind = yield* vault.current(toB);
              assert.deepInclude(Option.getOrUndefined(toBAfterRebind), {
                generation: 1,
                source: "signIn",
                secret: secret(99),
              });

              // Partial crash mid-rebind (toC already has exact copy of fromC's gen 1): rebind finishes copying gen 2..3.
              const [fromC, toC] = [
                SocialAccountId.make(`acc-${unique()}`),
                SocialAccountId.make(`acc-${unique()}`),
              ];
              yield* vault.save(fromC, "bluesky", secret(10), "signIn");
              yield* vault.save(fromC, "bluesky", secret(11), "renewal");
              yield* vault.save(toC, "bluesky", secret(10), "signIn");
              yield* vault.rebind(fromC, toC);
              const fromCAfterRebind = yield* vault.current(fromC);
              assert.isTrue(Option.isNone(fromCAfterRebind));
              const toCAfterRebind = yield* vault.current(toC);
              assert.deepInclude(Option.getOrUndefined(toCAfterRebind), {
                generation: 2,
                source: "renewal",
                secret: secret(11),
              });
            }),
        );

        it.effect(
          "tells whether another account on the platform holds a set of the same grant, by its newest set",
          () =>
            Effect.gen(function* () {
              const vault = yield* TokenVault;
              const grant = `synthetic-google-user-${unique()}`;
              const [one, two, other] = [
                SocialAccountId.make(`acc-${unique()}`),
                SocialAccountId.make(`acc-${unique()}`),
                SocialAccountId.make(`acc-${unique()}`),
              ];
              yield* vault.save(one, "googleBusiness", { ...secret(1), grant }, "signIn");
              const heldInitially = yield* vault.grantHeldElsewhere(one, "googleBusiness", grant);
              assert.isFalse(heldInitially);
              // Another location of the same sign-in: one revocation would end both.
              yield* vault.save(two, "googleBusiness", { ...secret(2), grant }, "signIn");
              const heldByTwo = yield* vault.grantHeldElsewhere(one, "googleBusiness", grant);
              assert.isTrue(heldByTwo);
              // The same grant on another platform is another client's: no matter.
              yield* vault.save(other, "youtube", { ...secret(3), grant }, "signIn");
              yield* vault.discard(two);
              const heldAfterDiscard = yield* vault.grantHeldElsewhere(
                one,
                "googleBusiness",
                grant,
              );
              assert.isFalse(heldAfterDiscard);
              // A newer set of another identity is the one that counts.
              yield* vault.save(two, "googleBusiness", { ...secret(4), grant }, "signIn");
              yield* vault.save(
                two,
                "googleBusiness",
                { ...secret(5), grant: "someone-else" },
                "signIn",
              );
              const heldAfterReplacement = yield* vault.grantHeldElsewhere(
                one,
                "googleBusiness",
                grant,
              );
              assert.isFalse(heldAfterReplacement);
            }),
        );

        it.effect(
          "two renewals of one set, as when a gate's turn ends during the first, ask the platform once",
          () =>
            Effect.gen(function* () {
              const vault = yield* TokenVault;
              const account = SocialAccountId.make(`acc-${unique()}`);
              yield* vault.save(account, "x", secret(1), "signIn");
              const currentSet = yield* vault.current(account);
              const set = Option.getOrThrow(currentSet);
              // A rotating refresh token: it works once, and the platform takes its time.
              const used: Array<string | null> = [];
              const adapter = {
                renew: ({
                  secret: sent,
                }: {
                  readonly secret: { readonly refreshToken: string | null };
                }) =>
                  Effect.gen(function* () {
                    const spent = used.includes(sent.refreshToken);
                    used.push(sent.refreshToken);
                    yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 100)));
                    if (spent) return yield* TokenRefused.make();

                    return {
                      secret: secret(2),
                      lifetime: { _tag: "Lasting" as const },
                      scopes: [],
                    };
                  }),
              };
              const [first, second] = yield* Effect.all(
                [renewAndSave(adapter, account, set), renewAndSave(adapter, account, set)],
                {
                  concurrency: 2,
                },
              );
              assert.deepStrictEqual(used, [secret(1).refreshToken]);
              assert.strictEqual(first.generation, 2);
              assert.strictEqual(second.generation, 2);
            }),
        );

        it.effect(
          "a sign-in saved while a renewal waited for the lock wins: the old set is not renewed over it",
          () =>
            Effect.gen(function* () {
              const vault = yield* TokenVault;
              const account = SocialAccountId.make(`acc-${unique()}`);
              yield* vault.save(account, "x", secret(1), "signIn");
              const currentSet = yield* vault.current(account);
              const set = Option.getOrThrow(currentSet);
              // A member signs in again, outside the gate, before the renewal takes the lock.
              yield* vault.exclusive(account, vault.save(account, "x", secret(2), "signIn"));
              const asked: Array<string | null> = [];
              const adapter = {
                renew: ({
                  secret: sent,
                }: {
                  readonly secret: { readonly refreshToken: string | null };
                }) =>
                  Effect.sync(() => {
                    asked.push(sent.refreshToken);
                    return {
                      secret: secret(3),
                      lifetime: { _tag: "Lasting" as const },
                      scopes: [],
                    };
                  }),
              };
              const failure = yield* Effect.flip(renewAndSave(adapter, account, set));
              assert.deepInclude(failure, { _tag: "NewerSignIn", generation: 2 });
              assert.deepStrictEqual(asked, []);
              const currentAfterFailure = yield* vault.current(account);
              assert.deepInclude(Option.getOrUndefined(currentAfterFailure), {
                generation: 2,
                source: "signIn",
                secret: secret(2),
              });
            }),
        );

        it.effect(
          "a renewal that reaches the lock once the account's sets were discarded saves nothing",
          () =>
            Effect.gen(function* () {
              const vault = yield* TokenVault;
              const account = SocialAccountId.make(`acc-${unique()}`);
              yield* vault.save(account, "x", secret(1), "signIn");
              const currentSet = yield* vault.current(account);
              const set = Option.getOrThrow(currentSet);
              yield* vault.discard(account);
              const asked: Array<string | null> = [];
              const adapter = {
                renew: ({
                  secret: sent,
                }: {
                  readonly secret: { readonly refreshToken: string | null };
                }) =>
                  Effect.sync(() => {
                    asked.push(sent.refreshToken);
                    return {
                      secret: secret(2),
                      lifetime: { _tag: "Lasting" as const },
                      scopes: [],
                    };
                  }),
              };
              const failure = yield* Effect.flip(renewAndSave(adapter, account, set));
              assert.strictEqual(failure._tag, "Unavailable");
              assert.deepStrictEqual(asked, []);
              const currentAfterDiscard = yield* vault.current(account);
              assert.isTrue(Option.isNone(currentAfterDiscard));
            }),
        );
      });
    },
  );
}
