import { assert, describe, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  AccountIndex as SocialAccountIndex,
  MemoryAccountIndex as MemorySocialAccountIndex,
} from "peal-domain-social-accounts/Account/AccountIndex";
import { DrizzleSocialAccountIndex } from "../../src/SocialAccounts/DrizzleStores.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite, run against every implementation of the port.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<SocialAccountIndex>, boolean]> =
  [
    ["memory", MemorySocialAccountIndex, true],
    ["drizzle", DrizzleSocialAccountIndex(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
  ];

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(
    `SocialAccountIndex: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(store)((it) => {
        it.effect(
          "counts the connected accounts of the workspaces named, a pending one not, one left out",
          () =>
            Effect.gen(function* () {
              const index = yield* SocialAccountIndex;
              const [a, b, other] = [
                WorkspaceId.make(`ws-${unique()}`),
                WorkspaceId.make(`ws-${unique()}`),
                WorkspaceId.make(`ws-${unique()}`),
              ];
              const [one, two, three, four] = [1, 2, 3, 4].map(() =>
                SocialAccountId.make(`acc-${unique()}`),
              ) as [SocialAccountId, SocialAccountId, SocialAccountId, SocialAccountId];
              yield* index.put({
                accountId: one,
                workspaceId: a,
                platform: "mastodon",
                held: "connected",
              });
              yield* index.put({
                accountId: two,
                workspaceId: b,
                platform: "bluesky",
                held: "connected",
              });
              yield* index.put({
                accountId: three,
                workspaceId: a,
                platform: "x",
                held: "pending",
              });
              yield* index.put({
                accountId: four,
                workspaceId: other,
                platform: "x",
                held: "connected",
              });
              const bothConnected = yield* index.connected([a, b], null);
              assert.strictEqual(bothConnected, 2);
              const excludingOne = yield* index.connected([a, b], one);
              assert.strictEqual(excludingOne, 1);
              const noneConnected = yield* index.connected([], null);
              assert.strictEqual(noneConnected, 0);
            }),
        );

        it.effect("keeps an account's latest standing, and forgets one that left", () =>
          Effect.gen(function* () {
            const index = yield* SocialAccountIndex;
            const ws = WorkspaceId.make(`ws-${unique()}`);
            const moved = WorkspaceId.make(`ws-${unique()}`);
            const account = SocialAccountId.make(`acc-${unique()}`);
            yield* index.put({
              accountId: account,
              workspaceId: ws,
              platform: "mastodon",
              held: "pending",
            });
            const whilePending = yield* index.connected([ws], null);
            assert.strictEqual(whilePending, 0);
            yield* index.put({
              accountId: account,
              workspaceId: ws,
              platform: "mastodon",
              held: "connected",
            });
            const onceConnected = yield* index.connected([ws], null);
            assert.strictEqual(onceConnected, 1);
            yield* index.put({
              accountId: account,
              workspaceId: moved,
              platform: "mastodon",
              held: "connected",
            });
            const oldWorkspace = yield* index.connected([ws], null);
            assert.strictEqual(oldWorkspace, 0);
            const newWorkspace = yield* index.connected([moved], null);
            assert.strictEqual(newWorkspace, 1);
            yield* index.remove(account);
            yield* index.remove(account);
            const afterRemoval = yield* index.connected([moved], null);
            assert.strictEqual(afterRemoval, 0);
          }),
        );

        it.effect(
          "finds the connected accounts one account at its platform is, keeping its id through a row that names none",
          () =>
            Effect.gen(function* () {
              const index = yield* SocialAccountIndex;
              const page = `page-${unique()}`;
              const [mine, theirs, pending, elsewhere] = [1, 2, 3, 4].map(() =>
                SocialAccountId.make(`acc-${unique()}`),
              ) as [SocialAccountId, SocialAccountId, SocialAccountId, SocialAccountId];
              const [a, b] = [
                WorkspaceId.make(`ws-${unique()}`),
                WorkspaceId.make(`ws-${unique()}`),
              ];
              yield* index.put({
                accountId: mine,
                workspaceId: a,
                platform: "facebook",
                held: "pending",
                platformAccountId: page,
              });
              // Admitted: the row names no id, and keeps the one it had.
              yield* index.put({
                accountId: mine,
                workspaceId: a,
                platform: "facebook",
                held: "connected",
              });
              yield* index.put({
                accountId: theirs,
                workspaceId: b,
                platform: "facebook",
                held: "connected",
                platformAccountId: page,
              });
              yield* index.put({
                accountId: pending,
                workspaceId: b,
                platform: "facebook",
                held: "pending",
                platformAccountId: page,
              });
              yield* index.put({
                accountId: elsewhere,
                workspaceId: b,
                platform: "instagram",
                held: "connected",
                platformAccountId: page,
              });
              assert.deepStrictEqual(
                [...(yield* index.holding("facebook", page))].toSorted(),
                [mine, theirs].toSorted(),
              );
              yield* index.remove(theirs);
              const remaining = yield* index.holding("facebook", page);
              assert.deepStrictEqual(remaining, [mine]);
              const unknownPage = yield* index.holding("facebook", `page-${unique()}`);
              assert.deepStrictEqual(unknownPage, []);
            }),
        );
      });
    },
  );
}
