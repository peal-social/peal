import { describe, expect, it } from "@effect/vitest";
import { ConnectAdAccount, PealApi } from "@peal/domain";
import { AdAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as TestClock from "effect/testing/TestClock";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import { OperationalStore, OperationalStoreError } from "../src/db/OperationalStore.ts";
import type { HiddenLoginSighting } from "../src/workers/HiddenLogins.ts";
import {
  HIDDEN_LOGIN_GRACE_MS,
  HiddenLoginMaxWorkspaceBatch,
  HiddenLoginPageSize,
  HiddenLoginSightings,
  removeHiddenLoginsOnce,
} from "../src/workers/HiddenLogins.ts";
import {
  makeConnectionHarness,
  seedConnectionWorkspace,
  seedXAccount,
  xConfig,
} from "./connection-harness.ts";

const saveSyntheticToken = (
  store: OperationalStoreShape,
  input: {
    readonly accountKind: "ad" | "social";
    readonly accountRefId: string;
    readonly platform: string;
    readonly workspaceId: string;
  },
) =>
  store.saveEncryptedToken({
    accessTokenCiphertext: `cipher_${input.accountRefId}`,
    accountKind: input.accountKind,
    accountRefId: input.accountRefId,
    expiresAtMs: null,
    externalAccountId: `ext_${input.accountRefId}`,
    handle: input.accountRefId,
    loginCustomerId: null,
    platform: input.platform,
    refreshTokenCiphertext: null,
    scopes: "",
    serviceUrl: null,
    workspaceId: input.workspaceId,
    xAnalyticsOptIn: false,
  });

const makeViewCounter = () => {
  const adsByWorkspace = new Map<string, number>();
  const connectionsByWorkspace = new Map<string, number>();
  let adsTotal = 0;
  let connectionsTotal = 0;

  const wrap = (base: (typeof PealApi.Client)["Service"]): (typeof PealApi.Client)["Service"] => ({
    ...base,
    WorkspaceAds: {
      ...base.WorkspaceAds,
      get: (key, options) =>
        Effect.suspend(() => {
          adsTotal += 1;
          adsByWorkspace.set(key, (adsByWorkspace.get(key) ?? 0) + 1);
          return base.WorkspaceAds.get(key, options);
        }),
    },
    WorkspaceConnections: {
      ...base.WorkspaceConnections,
      get: (key, options) =>
        Effect.suspend(() => {
          connectionsTotal += 1;
          connectionsByWorkspace.set(key, (connectionsByWorkspace.get(key) ?? 0) + 1);
          return base.WorkspaceConnections.get(key, options);
        }),
    },
  });

  const reset = () => {
    adsTotal = 0;
    connectionsTotal = 0;
    adsByWorkspace.clear();
    connectionsByWorkspace.clear();
  };

  return {
    adsByWorkspace,
    connectionsByWorkspace,
    getAdsTotal: () => adsTotal,
    getConnectionsTotal: () => connectionsTotal,
    reset,
    wrap,
  };
};

describe("hidden-login paged scan and conditional views", () => {
  it.live(
    "scans 5 social-only workspaces (10 tokens) in 1 paged query with 0 WorkspaceAds reads",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let distinctCalls = 0;
          let workspaceTokenCalls = 0;
          let tokenRefPageCalls = 0;
          const views = makeViewCounter();

          const { runtime, sharedLayer } = yield* makeConnectionHarness({
            config: xConfig,
            wrapStore: (base: OperationalStoreShape): OperationalStoreShape => ({
              ...base,
              listDistinctTokenWorkspaces: Effect.suspend(() => {
                distinctCalls += 1;
                return base.listDistinctTokenWorkspaces;
              }),
              listTokenRefsPage: (after, limit) =>
                Effect.suspend(() => {
                  tokenRefPageCalls += 1;
                  return base.listTokenRefsPage(after, limit);
                }),
              listWorkspaceTokens: (workspaceId, accountKind) =>
                Effect.suspend(() => {
                  workspaceTokenCalls += 1;
                  return base.listWorkspaceTokens(workspaceId, accountKind);
                }),
            }),
          });

          for (let wsIndex = 0; wsIndex < 5; wsIndex += 1) {
            const prefix = `hlafter${String(wsIndex)}`;
            const workspaceId = WorkspaceId.make(`ws_${prefix}`);
            yield* seedConnectionWorkspace({ prefix, tier: "pro", workspaceId }).pipe(
              Effect.provide(sharedLayer),
            );
            for (let accIndex = 0; accIndex < 2; accIndex += 1) {
              yield* seedXAccount({
                accountId: `soc_${prefix}_${String(accIndex)}`,
                oauthClientId: null,
                prefix,
                workspaceId,
              }).pipe(Effect.provide(sharedLayer));
            }
          }
          yield* runtime.control.drain;

          distinctCalls = 0;
          workspaceTokenCalls = 0;
          tokenRefPageCalls = 0;

          const sightings = new Map<string, HiddenLoginSighting>();
          const removed = yield* Effect.gen(function* () {
            const basePeal = yield* PealApi.Client;
            yield* TestClock.setTime(0);
            return yield* removeHiddenLoginsOnce.pipe(
              Effect.provideService(PealApi.Client, views.wrap(basePeal)),
              Effect.provideService(HiddenLoginSightings, sightings),
            );
          }).pipe(Effect.provide([sharedLayer, TestClock.layer()]));

          expect(removed).toBe(0);
          expect(tokenRefPageCalls).toBe(1);
          expect(distinctCalls).toBe(0);
          expect(workspaceTokenCalls).toBe(0);
          expect(views.getConnectionsTotal()).toBe(5);
          expect(views.getAdsTotal()).toBe(0);
        }),
      ),
  );

  it.live("skips WorkspaceConnections reads for an ad-only workspace", () =>
    Effect.scoped(
      Effect.gen(function* () {
        let tokenRefPageCalls = 0;
        const views = makeViewCounter();

        const { runtime, sharedLayer } = yield* makeConnectionHarness({
          config: xConfig,
          wrapStore: (base: OperationalStoreShape): OperationalStoreShape => ({
            ...base,
            listTokenRefsPage: (after, limit) =>
              Effect.suspend(() => {
                tokenRefPageCalls += 1;
                return base.listTokenRefsPage(after, limit);
              }),
          }),
        });

        const prefix = "hladonly";
        const workspaceId = WorkspaceId.make(`ws_${prefix}`);
        const { ownerHeaders } = yield* seedConnectionWorkspace({
          prefix,
          tier: "pro",
          workspaceId,
        }).pipe(Effect.provide(sharedLayer));
        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const adAccountId = AdAccountId.make("ad_only_1");
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId,
              defaultAttributionWindow: "7d_click",
              displayName: "Ad Only Account",
              externalAccountId: "act_only_1",
              network: "meta",
              vaultRef: `vault:${workspaceId}:${adAccountId}`,
              workspaceId,
            }),
            { headers: Headers.fromInput(ownerHeaders) },
          );
          yield* saveSyntheticToken(store, {
            accountKind: "ad",
            accountRefId: adAccountId,
            platform: "meta",
            workspaceId,
          });
        }).pipe(Effect.provide(sharedLayer));
        yield* runtime.control.drain;

        tokenRefPageCalls = 0;

        const sightings = new Map<string, HiddenLoginSighting>();
        const removed = yield* Effect.gen(function* () {
          const basePeal = yield* PealApi.Client;
          yield* TestClock.setTime(0);
          return yield* removeHiddenLoginsOnce.pipe(
            Effect.provideService(PealApi.Client, views.wrap(basePeal)),
            Effect.provideService(HiddenLoginSightings, sightings),
          );
        }).pipe(Effect.provide([sharedLayer, TestClock.layer()]));

        expect(removed).toBe(0);
        expect(tokenRefPageCalls).toBe(1);
        expect(views.getConnectionsTotal()).toBe(0);
        expect(views.getAdsTotal()).toBe(1);
      }),
    ),
  );

  it.live(
    "carries a split workspace across page boundaries so its view is read once and deletions still work",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let tokenRefPageCalls = 0;
          const views = makeViewCounter();

          const { runtime, sharedLayer } = yield* makeConnectionHarness({
            config: xConfig,
            wrapStore: (base: OperationalStoreShape): OperationalStoreShape => ({
              ...base,
              listTokenRefsPage: (after, limit) =>
                Effect.suspend(() => {
                  tokenRefPageCalls += 1;
                  return base.listTokenRefsPage(after, limit);
                }),
            }),
          });

          const wsA = WorkspaceId.make("ws_split_a");
          const wsB = WorkspaceId.make("ws_split_b");
          yield* seedConnectionWorkspace({ prefix: "splita", tier: "pro", workspaceId: wsA }).pipe(
            Effect.provide(sharedLayer),
          );
          yield* seedConnectionWorkspace({ prefix: "splitb", tier: "pro", workspaceId: wsB }).pipe(
            Effect.provide(sharedLayer),
          );
          yield* seedXAccount({
            accountId: "soc_split_a_1",
            oauthClientId: null,
            prefix: "splita",
            workspaceId: wsA,
          }).pipe(Effect.provide(sharedLayer));
          yield* seedXAccount({
            accountId: "soc_split_a_2",
            oauthClientId: null,
            prefix: "splita",
            workspaceId: wsA,
          }).pipe(Effect.provide(sharedLayer));
          yield* seedXAccount({
            accountId: "soc_split_b_1",
            oauthClientId: null,
            prefix: "splitb",
            workspaceId: wsB,
          }).pipe(Effect.provide(sharedLayer));
          const store = yield* OperationalStore.pipe(Effect.provide(sharedLayer));
          // 3rd social token in ws_split_a splits ws_split_a across page 1 (2 rows) and page 2 (1 row + ws_split_b).
          yield* saveSyntheticToken(store, {
            accountKind: "social",
            accountRefId: "soc_split_a_hidden",
            platform: "x",
            workspaceId: wsA,
          });
          yield* runtime.control.drain;

          const sightings = new Map<string, HiddenLoginSighting>([
            ["soc_stale_sighting", { accessTokenCiphertext: "cipher_stale", sinceMs: 0 }],
          ]);

          const runSweepAt = (nowMs: number) =>
            Effect.gen(function* () {
              const basePeal = yield* PealApi.Client;
              yield* TestClock.setTime(nowMs);
              return yield* removeHiddenLoginsOnce.pipe(
                Effect.provideService(PealApi.Client, views.wrap(basePeal)),
                Effect.provideService(HiddenLoginSightings, sightings),
                Effect.provideService(HiddenLoginPageSize, 2),
              );
            }).pipe(Effect.provide([sharedLayer, TestClock.layer()]));

          // Sweep 1 at t=0: 4 tokens at limit=2 => 3 page queries (2, 2, 0), 1 view read per workspace.
          tokenRefPageCalls = 0;
          const firstRemoved = yield* runSweepAt(0);
          expect(firstRemoved).toBe(0);
          expect(tokenRefPageCalls).toBe(3);
          expect(views.connectionsByWorkspace.get(wsA)).toBe(1);
          expect(views.connectionsByWorkspace.get(wsB)).toBe(1);
          expect(views.getAdsTotal()).toBe(0);
          expect(sightings.has("soc_split_a_hidden")).toBe(true);
          // A complete sweep prunes stale sightings for accounts no longer present.
          expect(sightings.has("soc_stale_sighting")).toBe(false);

          // Sweep 2 at grace expiry deletes only the hidden token in ws_split_a.
          views.reset();
          const secondRemoved = yield* runSweepAt(HIDDEN_LOGIN_GRACE_MS);
          expect(secondRemoved).toBe(1);
          expect(views.connectionsByWorkspace.get(wsA)).toBe(1);
          expect(views.connectionsByWorkspace.get(wsB)).toBe(1);
          const remainingA = yield* store.listWorkspaceTokens(wsA);
          expect(remainingA.map((t) => t.accountRefId).toSorted()).toEqual([
            "soc_split_a_1",
            "soc_split_a_2",
          ]);
          const remainingB = yield* store.listWorkspaceTokens(wsB);
          expect(remainingB.map((t) => t.accountRefId)).toEqual(["soc_split_b_1"]);
        }),
      ),
  );

  it.live(
    "preserves existing sightings for unvisited workspaces when a mid-sweep page query fails",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let failOnPageCall: number | null = 2;
          let pageCallNumber = 0;

          const { runtime, sharedLayer } = yield* makeConnectionHarness({
            config: xConfig,
            wrapStore: (base: OperationalStoreShape): OperationalStoreShape => ({
              ...base,
              listTokenRefsPage: (after, limit) =>
                Effect.suspend(() => {
                  pageCallNumber += 1;
                  if (failOnPageCall !== null && pageCallNumber === failOnPageCall) {
                    return Effect.fail(
                      new OperationalStoreError({ reason: "synthetic mid-sweep db outage" }),
                    );
                  }
                  return base.listTokenRefsPage(after, limit);
                }),
            }),
          });

          const wsA = WorkspaceId.make("ws_miderr_a");
          const wsB = WorkspaceId.make("ws_miderr_b");
          yield* seedConnectionWorkspace({ prefix: "miderra", tier: "pro", workspaceId: wsA }).pipe(
            Effect.provide(sharedLayer),
          );
          yield* seedConnectionWorkspace({ prefix: "miderrb", tier: "pro", workspaceId: wsB }).pipe(
            Effect.provide(sharedLayer),
          );
          yield* seedXAccount({
            accountId: "soc_miderr_a_1",
            oauthClientId: null,
            prefix: "miderra",
            workspaceId: wsA,
          }).pipe(Effect.provide(sharedLayer));
          yield* seedXAccount({
            accountId: "soc_miderr_a_2",
            oauthClientId: null,
            prefix: "miderra",
            workspaceId: wsA,
          }).pipe(Effect.provide(sharedLayer));
          const store = yield* OperationalStore.pipe(Effect.provide(sharedLayer));
          yield* saveSyntheticToken(store, {
            accountKind: "social",
            accountRefId: "soc_miderr_b_hidden",
            platform: "x",
            workspaceId: wsB,
          });
          yield* runtime.control.drain;

          // Unvisited ws_miderr_b already has a sighting from an earlier sweep at t=0.
          const sightings = new Map<string, HiddenLoginSighting>([
            [
              "soc_miderr_b_hidden",
              { accessTokenCiphertext: "cipher_soc_miderr_b_hidden", sinceMs: 0 },
            ],
          ]);

          const runSweepAt = (nowMs: number) =>
            TestClock.setTime(nowMs).pipe(
              Effect.andThen(removeHiddenLoginsOnce),
              Effect.provideService(HiddenLoginSightings, sightings),
              Effect.provideService(HiddenLoginPageSize, 2),
              Effect.provide([sharedLayer, TestClock.layer()]),
            );

          // Page 1 returns ws_miderr_a's 2 rows; page 2 fails before ws_miderr_b is visited.
          const removedDuringOutage = yield* runSweepAt(HIDDEN_LOGIN_GRACE_MS / 2);
          expect(removedDuringOutage).toBe(0);
          expect(sightings.get("soc_miderr_b_hidden")).toEqual({
            accessTokenCiphertext: "cipher_soc_miderr_b_hidden",
            sinceMs: 0,
          });

          // Once the DB recovers at grace expiry, the preserved sighting removes it on schedule.
          failOnPageCall = null;
          const removedAfterRecovery = yield* runSweepAt(HIDDEN_LOGIN_GRACE_MS);
          expect(removedAfterRecovery).toBe(1);
          const remainingB = yield* store.listWorkspaceTokens(wsB);
          expect(remainingB).toEqual([]);
        }),
      ),
  );

  it.live("orders mixed ad and social tokens within one workspace and reads both views once", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const views = makeViewCounter();

        const { runtime, sharedLayer } = yield* makeConnectionHarness({ config: xConfig });
        const prefix = "hlmixed";
        const workspaceId = WorkspaceId.make(`ws_${prefix}`);
        const { ownerHeaders } = yield* seedConnectionWorkspace({
          prefix,
          tier: "pro",
          workspaceId,
        }).pipe(Effect.provide(sharedLayer));
        yield* seedXAccount({
          accountId: "soc_mixed_1",
          oauthClientId: null,
          prefix,
          workspaceId,
        }).pipe(Effect.provide(sharedLayer));
        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const adAccountId = AdAccountId.make("ad_mixed_1");
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId,
              defaultAttributionWindow: "7d_click",
              displayName: "Mixed Ad Account",
              externalAccountId: "act_mixed_1",
              network: "meta",
              vaultRef: `vault:${workspaceId}:${adAccountId}`,
              workspaceId,
            }),
            { headers: Headers.fromInput(ownerHeaders) },
          );
          yield* saveSyntheticToken(store, {
            accountKind: "ad",
            accountRefId: adAccountId,
            platform: "meta",
            workspaceId,
          });
          // Verify memory store sorts ("ad" < "social") within the same workspace.
          const page = yield* store.listTokenRefsPage(undefined, 10);
          expect(page.map((row) => `${row.accountKind}:${row.accountRefId}`)).toEqual([
            "ad:ad_mixed_1",
            "social:soc_mixed_1",
          ]);
        }).pipe(Effect.provide(sharedLayer));
        yield* runtime.control.drain;

        const sightings = new Map<string, HiddenLoginSighting>();
        const removed = yield* Effect.gen(function* () {
          const basePeal = yield* PealApi.Client;
          yield* TestClock.setTime(0);
          return yield* removeHiddenLoginsOnce.pipe(
            Effect.provideService(PealApi.Client, views.wrap(basePeal)),
            Effect.provideService(HiddenLoginSightings, sightings),
          );
        }).pipe(Effect.provide([sharedLayer, TestClock.layer()]));

        expect(removed).toBe(0);
        expect(views.getConnectionsTotal()).toBe(1);
        expect(views.getAdsTotal()).toBe(1);
      }),
    ),
  );

  it.live("handles an empty token store and enforces the per-workspace batch safety cap", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const views = makeViewCounter();

        const { runtime, sharedLayer } = yield* makeConnectionHarness({ config: xConfig });
        const sightings = new Map<string, HiddenLoginSighting>();

        const runSweep = (maxBatchSize?: number) =>
          Effect.gen(function* () {
            const basePeal = yield* PealApi.Client;
            yield* TestClock.setTime(0);
            const effect = removeHiddenLoginsOnce.pipe(
              Effect.provideService(PealApi.Client, views.wrap(basePeal)),
              Effect.provideService(HiddenLoginSightings, sightings),
            );
            const configured =
              maxBatchSize === undefined
                ? effect
                : effect.pipe(Effect.provideService(HiddenLoginMaxWorkspaceBatch, maxBatchSize));
            const count = yield* configured;

            return count;
          }).pipe(Effect.provide([sharedLayer, TestClock.layer()]));

        // Empty store: 0 view reads.
        const emptyRemoved = yield* runSweep();
        expect(emptyRemoved).toBe(0);
        expect(views.getConnectionsTotal()).toBe(0);
        expect(views.getAdsTotal()).toBe(0);

        // Single workspace with 3 tokens and maxBatchSize = 2 flushes at 2 and then 1 (2 view reads).
        const workspaceId = WorkspaceId.make("ws_cap");
        yield* seedConnectionWorkspace({ prefix: "cap", tier: "pro", workspaceId }).pipe(
          Effect.provide(sharedLayer),
        );
        for (let index = 0; index < 3; index += 1) {
          yield* seedXAccount({
            accountId: `soc_cap_${String(index)}`,
            oauthClientId: null,
            prefix: "cap",
            workspaceId,
          }).pipe(Effect.provide(sharedLayer));
        }
        yield* runtime.control.drain;

        const cappedRemoved = yield* runSweep(2);
        expect(cappedRemoved).toBe(0);
        expect(views.getConnectionsTotal()).toBe(2);
        expect(views.getAdsTotal()).toBe(0);

        views.reset();
        const exactRemoved = yield* runSweep(3);
        expect(exactRemoved).toBe(0);
        expect(views.getConnectionsTotal()).toBe(1);
      }),
    ),
  );
});
