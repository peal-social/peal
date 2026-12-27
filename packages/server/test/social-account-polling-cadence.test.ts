import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import {
  forgetSocialAccountPollingState,
  markSocialAccountPublished,
  newestPostAtFromPosts,
  pruneAbsentWorkspacePollingStates,
  recordSocialAccountSyncSuccess,
  shouldSyncSocialAccountNow,
} from "../src/workers/SocialAccountPollingCadence.ts";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const BASE_MS = Date.UTC(2026, 11, 25, 10, 0, 0);

const makeVault = () =>
  Effect.map(TokenVault, (vault) => vault).pipe(
    Effect.provide(
      TokenVaultLive.pipe(
        Layer.provide(Layer.mergeAll(ServerConfigTest({}), OperationalStoreMemory)),
      ),
    ),
  );

describe("SocialAccountPollingCadence", () => {
  it.effect(
    "prunes absent accounts only for the matching workspace and serverScope while keeping present and other-scope entries",
    () =>
      Effect.gen(function* () {
        const vault = yield* makeVault();
        const oldPostMs = BASE_MS - 3 * DAY_MS;
        const thirtyMinLater = BASE_MS + 30 * 60 * 1000;

        // Pruning before any state exists for this vault is a safe no-op.
        pruneAbsentWorkspacePollingStates(vault, "ws_a", [], "platforms");

        // Record quiet accounts across two workspaces and both server scopes.
        recordSocialAccountSyncSuccess(vault, {
          workspaceId: "ws_a",
          accountRefId: "plat_present",
          lastSyncedAt: BASE_MS,
          newestPostAt: oldPostMs,
          serverScope: "platforms",
        });
        recordSocialAccountSyncSuccess(vault, {
          workspaceId: "ws_a",
          accountRefId: "plat_absent",
          lastSyncedAt: BASE_MS,
          newestPostAt: oldPostMs,
          serverScope: "platforms",
        });
        recordSocialAccountSyncSuccess(vault, {
          workspaceId: "ws_a",
          accountRefId: "indep_present",
          lastSyncedAt: BASE_MS,
          newestPostAt: oldPostMs,
          serverScope: "independent",
        });
        recordSocialAccountSyncSuccess(vault, {
          workspaceId: "ws_a",
          accountRefId: "indep_absent",
          lastSyncedAt: BASE_MS,
          newestPostAt: oldPostMs,
          serverScope: "independent",
        });
        recordSocialAccountSyncSuccess(vault, {
          workspaceId: "ws_b",
          accountRefId: "other_ws_plat",
          lastSyncedAt: BASE_MS,
          newestPostAt: oldPostMs,
          serverScope: "platforms",
        });
        recordSocialAccountSyncSuccess(vault, {
          workspaceId: "ws_b",
          accountRefId: "other_ws_indep",
          lastSyncedAt: BASE_MS,
          newestPostAt: oldPostMs,
          serverScope: "independent",
        });

        // All six quiet accounts should be skipped 30 minutes later.
        for (const [workspaceId, accountRefId] of [
          ["ws_a", "plat_present"],
          ["ws_a", "plat_absent"],
          ["ws_a", "indep_present"],
          ["ws_a", "indep_absent"],
          ["ws_b", "other_ws_plat"],
          ["ws_b", "other_ws_indep"],
        ] as const) {
          expect(
            shouldSyncSocialAccountNow(vault, {
              workspaceId,
              accountRefId,
              nowMs: thirtyMinLater,
              respectPollingCadence: true,
            }),
          ).toBe(false);
        }

        // Pruning ws_a in "platforms" scope removes ONLY ws_a/plat_absent.
        pruneAbsentWorkspacePollingStates(
          vault,
          "ws_a",
          [{ accountRefId: "plat_present" }],
          "platforms",
        );

        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_a",
            accountRefId: "plat_absent",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(true);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_a",
            accountRefId: "plat_present",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(false);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_a",
            accountRefId: "indep_present",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(false);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_a",
            accountRefId: "indep_absent",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(false);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_b",
            accountRefId: "other_ws_plat",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(false);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_b",
            accountRefId: "other_ws_indep",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(false);

        // Pruning ws_a in "independent" scope removes ONLY ws_a/indep_absent.
        pruneAbsentWorkspacePollingStates(
          vault,
          "ws_a",
          [{ accountRefId: "indep_present" }],
          "independent",
        );

        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_a",
            accountRefId: "indep_absent",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(true);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_a",
            accountRefId: "indep_present",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(false);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_a",
            accountRefId: "plat_present",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(false);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_b",
            accountRefId: "other_ws_plat",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(false);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_b",
            accountRefId: "other_ws_indep",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(false);

        // Default ("all") scope prunes absent entries across both scopes in ws_a without touching ws_b.
        pruneAbsentWorkspacePollingStates(vault, "ws_a", [{ accountRefId: "plat_present" }]);

        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_a",
            accountRefId: "plat_present",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(false);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_a",
            accountRefId: "indep_present",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(true);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_b",
            accountRefId: "other_ws_plat",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(false);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_b",
            accountRefId: "other_ws_indep",
            nowMs: thirtyMinLater,
            respectPollingCadence: true,
          }),
        ).toBe(false);
      }),
  );

  it.effect(
    "respects active publish/post windows, 2-hour quiet cadence, bypass flag, and explicit forget",
    () =>
      Effect.gen(function* () {
        const vault = yield* makeVault();
        const oldPostMs = BASE_MS - 2 * DAY_MS;

        // First sync is always due.
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_1",
            accountRefId: "acc_1",
            nowMs: BASE_MS,
            respectPollingCadence: true,
          }),
        ).toBe(true);

        recordSocialAccountSyncSuccess(vault, {
          workspaceId: "ws_1",
          accountRefId: "acc_1",
          lastSyncedAt: BASE_MS,
          newestPostAt: oldPostMs,
          serverScope: "platforms",
        });

        // Quiet account skips at 30m and 1h59m, becomes due at 2h, and always runs when cadence is disabled.
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_1",
            accountRefId: "acc_1",
            nowMs: BASE_MS + 30 * 60 * 1000,
            respectPollingCadence: true,
          }),
        ).toBe(false);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_1",
            accountRefId: "acc_1",
            nowMs: BASE_MS + 2 * HOUR_MS - 1,
            respectPollingCadence: true,
          }),
        ).toBe(false);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_1",
            accountRefId: "acc_1",
            nowMs: BASE_MS + 2 * HOUR_MS,
            respectPollingCadence: true,
          }),
        ).toBe(true);
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_1",
            accountRefId: "acc_1",
            nowMs: BASE_MS + 1000,
            respectPollingCadence: false,
          }),
        ).toBe(true);

        // Publishing marks the account active for 24h even if an in-flight sync finishes right after.
        markSocialAccountPublished(vault, {
          workspaceId: "ws_1",
          accountRefId: "acc_1",
          publishedAtMs: BASE_MS + 1000,
        });
        recordSocialAccountSyncSuccess(vault, {
          workspaceId: "ws_1",
          accountRefId: "acc_1",
          lastSyncedAt: BASE_MS + 2000,
          newestPostAt: oldPostMs,
          serverScope: "platforms",
        });
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_1",
            accountRefId: "acc_1",
            nowMs: BASE_MS + 30 * 60 * 1000,
            respectPollingCadence: true,
          }),
        ).toBe(true);

        // Explicitly forgetting clears cached state so the next sweep runs immediately.
        recordSocialAccountSyncSuccess(vault, {
          workspaceId: "ws_1",
          accountRefId: "acc_2",
          lastSyncedAt: BASE_MS,
          newestPostAt: oldPostMs,
          serverScope: "independent",
        });
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_1",
            accountRefId: "acc_2",
            nowMs: BASE_MS + 30 * 60 * 1000,
            respectPollingCadence: true,
          }),
        ).toBe(false);
        forgetSocialAccountPollingState(vault, { workspaceId: "ws_1", accountRefId: "acc_2" });
        expect(
          shouldSyncSocialAccountNow(vault, {
            workspaceId: "ws_1",
            accountRefId: "acc_2",
            nowMs: BASE_MS + 30 * 60 * 1000,
            respectPollingCadence: true,
          }),
        ).toBe(true);

        expect(
          newestPostAtFromPosts([
            {
              avgWatchTimeMs: null,
              clicks: null,
              comments: 0,
              completionRate: null,
              externalPostId: "p1",
              impressions: 1,
              likes: 1,
              permalink: "https://example.test/posts/p1",
              platform: "bluesky",
              publishedAtIso: "2026-12-20T00:00:00.000Z",
              reach: 1,
              saves: 0,
              shares: 0,
              source: "native",
              views: 1,
              watchTimeMs: null,
            },
            {
              avgWatchTimeMs: null,
              clicks: null,
              comments: 0,
              completionRate: null,
              externalPostId: "p2",
              impressions: 1,
              likes: 1,
              permalink: "https://example.test/posts/p2",
              platform: "bluesky",
              publishedAtIso: "2026-12-24T12:00:00.000Z",
              reach: 1,
              saves: 0,
              shares: 0,
              source: "native",
              views: 1,
              watchTimeMs: null,
            },
          ]),
        ).toBe(Date.UTC(2026, 11, 24, 12, 0, 0));
      }),
  );
});
