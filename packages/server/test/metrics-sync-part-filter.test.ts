import { describe, expect, it } from "@effect/vitest";
import { ConnectAdAccount, ConnectSocialAccount, CreateWorkspace, PealApi } from "@peal/domain";
import { AdAccountId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterError, AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import type {
  NativePostMetricRow,
  SocialCredentials,
  SocialPlatformAdapter,
} from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type {
  EncryptedOAuthTokenRecord,
  OperationalStoreShape,
  SocialServerScope,
  TokenWorkspacePart,
} from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { runMetricsSyncAllWorkspacesOnce } from "../src/workers/MetricsSyncWorker.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const BASE_MS = Date.UTC(2026, 11, 25, 10, 0, 0);
const MINUTE_MS = 60 * 1000;

interface SweepCounters {
  adFetches: number;
  adTokensReturned: number;
  listWorkspaceTokensCalls: number;
  socialFetches: number;
  socialTokensReturned: number;
  workspaceAdsGetCalls: number;
  workspaceConnectionsGetCalls: number;
}

const makeCounters = (): SweepCounters => ({
  adFetches: 0,
  adTokensReturned: 0,
  listWorkspaceTokensCalls: 0,
  socialFetches: 0,
  socialTokensReturned: 0,
  workspaceAdsGetCalls: 0,
  workspaceConnectionsGetCalls: 0,
});

const resetCounters = (counters: SweepCounters): void => {
  counters.adFetches = 0;
  counters.adTokensReturned = 0;
  counters.listWorkspaceTokensCalls = 0;
  counters.socialFetches = 0;
  counters.socialTokensReturned = 0;
  counters.workspaceAdsGetCalls = 0;
  counters.workspaceConnectionsGetCalls = 0;
};

const makeOldPost = (platform: SocialPlatform, externalPostId: string): NativePostMetricRow => ({
  avgWatchTimeMs: null,
  clicks: null,
  comments: 1,
  completionRate: null,
  externalPostId,
  impressions: 50,
  likes: 5,
  permalink: `https://example.test/posts/${externalPostId}`,
  platform,
  publishedAtIso: "2026-12-23T10:00:00.000Z",
  reach: 40,
  saves: 0,
  shares: 0,
  source: "native",
  views: 60,
  watchTimeMs: null,
});

const makeCountingHarness = () =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    yield* TestClock.setTime(BASE_MS);

    const counters = makeCounters();
    const fetchedSocialAccounts: string[] = [];
    const fetchedAdAccounts: string[] = [];

    const runtime = makePealRuntimeInMemory({ manual: true });
    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const adExec = makeAdExecutorMemory();

    const socialRegistryLayer = Layer.succeed(SocialAdapterRegistry, {
      all: [],
      get: (platform): SocialPlatformAdapter => ({
        fetchNativePosts: (credentials: SocialCredentials) =>
          Effect.sync(() => {
            counters.socialFetches += 1;
            fetchedSocialAccounts.push(credentials.externalAccountId);

            return [makeOldPost(platform, `post_${credentials.externalAccountId}`)];
          }),
        platform,
        publish: () =>
          Effect.fail(
            new SocialAdapterError({
              kind: "pre_publish_error",
              platform,
              reason: "unused",
            }),
          ),
        verifyLive: () =>
          Effect.fail(
            new SocialAdapterError({
              kind: "verification_unconfirmed",
              platform,
              reason: "unused",
            }),
          ),
      }),
    });

    const adRegistryLayer = Layer.succeed(AdAdapterRegistry, {
      get: (network) => ({
        applyAndVerify: () =>
          Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
        fetchCampaignSnapshots: ({ credentials }) =>
          Effect.sync(() => {
            counters.adFetches += 1;
            fetchedAdAccounts.push(credentials.externalAccountId);

            return [];
          }),
        network,
        readCampaignBudget: () =>
          Effect.succeed({ active: false, budgetRef: "synthetic-budget", dailyBudgetCents: 0 }),
        rollbackChange: () =>
          Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
      }),
    });

    const countedOpStoreLayer = Layer.effect(
      OperationalStore,
      Effect.map(OperationalStore, (inner) => ({
        ...inner,
        listWorkspaceTokens: (workspaceId, accountKind, serverScope) =>
          inner.listWorkspaceTokens(workspaceId, accountKind, serverScope).pipe(
            Effect.tap((rows) =>
              Effect.sync(() => {
                counters.listWorkspaceTokensCalls += 1;
                for (const row of rows) {
                  if (row.accountKind === "social") {
                    counters.socialTokensReturned += 1;
                  } else {
                    counters.adTokensReturned += 1;
                  }
                }
              }),
            ),
          ),
      })),
    ).pipe(Layer.provide(OperationalStoreMemory));

    const baseInfra = Layer.mergeAll(
      ServerConfigTest({
        apiUrl: "https://api.peal.example",
        appUrl: "https://app.peal.example",
        billingEnabled: false,
      }),
      countedOpStoreLayer,
      PlatformStoreMemory,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      PublicHttpFake(() => ({ body: "{}", status: 200 })),
      AuthServiceMemory,
      socialRegistryLayer,
      adRegistryLayer,
      Layer.succeed(Clock.Clock, clock),
    );
    const vaultLayer = TokenVaultLive.pipe(Layer.provide(baseInfra));
    const infraWithVault = Layer.mergeAll(baseInfra, vaultLayer);
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureCascadeLive,
      ReconnectAlertsLive,
      payments.layer,
      dispatcher.layer,
      adExec.layer,
    ).pipe(Layer.provide(infraWithVault));
    const runtimeProvided = runtime.layer.pipe(Layer.provide(externals));
    const countedPealLayer = Layer.effect(
      PealApi.Client,
      Effect.map(PealApi.Client, (inner) => ({
        ...inner,
        WorkspaceAds: {
          ...inner.WorkspaceAds,
          get: (...args) =>
            Effect.sync(() => {
              counters.workspaceAdsGetCalls += 1;
            }).pipe(Effect.andThen(inner.WorkspaceAds.get(...args))),
        },
        WorkspaceConnections: {
          ...inner.WorkspaceConnections,
          get: (...args) =>
            Effect.sync(() => {
              counters.workspaceConnectionsGetCalls += 1;
            }).pipe(Effect.andThen(inner.WorkspaceConnections.get(...args))),
        },
      })),
    ).pipe(Layer.provide(runtimeProvided));

    const fullLayer = Layer.mergeAll(infraWithVault, externals, runtimeProvided, countedPealLayer);
    const built = yield* Layer.build(fullLayer);
    const sharedLayer = Layer.succeedContext(built);

    const { auth, opStore, peal, vault } = yield* Effect.gen(function* () {
      return {
        auth: yield* AuthService,
        opStore: yield* OperationalStore,
        peal: yield* PealApi.Client,
        vault: yield* TokenVault,
      };
    }).pipe(Effect.provide(sharedLayer));

    const seedWorkspace = (slug: string) =>
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make(`ws_${slug}`);
        const ownerId = UserId.make(`usr_${slug}`);
        const personToken = `tok_person_${slug}`;
        const ownerToken = `tok_owner_${slug}`;

        yield* opStore.upsertMembership({
          email: `owner@${slug}.example`,
          mfaEnabled: true,
          name: `Owner ${slug}`,
          role: "owner",
          userId: ownerId,
          workspaceId,
        });
        yield* auth.registerSession({
          secondFactor: true,
          token: personToken,
          userId: ownerId,
        });
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: ownerToken,
          userId: ownerId,
          workspaceId,
        });

        const personHeaders = Headers.fromInput({ authorization: `Bearer ${personToken}` });
        const ownerHeaders = Headers.fromInput({ authorization: `Bearer ${ownerToken}` });

        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: `Workspace ${slug}`,
            ownerId,
            slug,
            timeZone: TimeZone.make("UTC"),
            workspaceId,
          }),
          { headers: personHeaders },
        );
        yield* runtime.control.drain;

        return { ownerHeaders, workspaceId };
      });

    const connectSocial = (input: {
      readonly accountId: string;
      readonly ownerHeaders: Headers.Headers;
      readonly platform: SocialPlatform;
      readonly serviceUrl?: string;
      readonly workspaceId: WorkspaceId;
    }) =>
      Effect.gen(function* () {
        const socialAccountId = SocialAccountId.make(input.accountId);
        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: `Account ${input.accountId}`,
            externalAccountId: `ext_${input.accountId}`,
            handle: `@${input.accountId}`,
            loginKind: null,
            platform: input.platform,
            socialAccountId,
            tokenExpiresAt: null,
            vaultRef: `vault/${input.accountId}`,
            workspaceId: input.workspaceId,
          }),
          { headers: input.ownerHeaders },
        );
        yield* vault.storeSocialCredential({
          accountRefId: input.accountId,
          credentials: {
            accessToken: Redacted.make(`tok_${input.accountId}`),
            externalAccountId: `ext_${input.accountId}`,
            handle: `@${input.accountId}`,
            ...(input.serviceUrl !== undefined ? { serviceUrl: input.serviceUrl } : {}),
          },
          expiresAtMs: null,
          platform: input.platform,
          refreshToken: null,
          scopes: "analytics",
          workspaceId: input.workspaceId,
          xAnalyticsOptIn: false,
        });
      });

    const connectAd = (input: {
      readonly accountId: string;
      readonly ownerHeaders: Headers.Headers;
      readonly workspaceId: WorkspaceId;
    }) =>
      Effect.gen(function* () {
        const adAccountId = AdAccountId.make(input.accountId);
        yield* peal.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: `Ad ${input.accountId}`,
            externalAccountId: `act_${input.accountId}`,
            network: "meta",
            vaultRef: `vault/${input.accountId}`,
            workspaceId: input.workspaceId,
          }),
          { headers: input.ownerHeaders },
        );
        yield* vault.storeAdCredential({
          accountRefId: input.accountId,
          credentials: {
            accessToken: Redacted.make(`tok_${input.accountId}`),
            currency: "USD",
            externalAccountId: `act_${input.accountId}`,
          },
          expiresAtMs: null,
          network: "meta",
          refreshToken: null,
          workspaceId: input.workspaceId,
        });
      });

    // 3 workspaces: all 3 have normal platform social tokens; only 1 has ads; only 1 has independent Bluesky.
    const wsPlatforms = yield* seedWorkspace("platforms-only");
    const wsAds = yield* seedWorkspace("with-ads");
    const wsIndep = yield* seedWorkspace("with-indep");

    yield* connectSocial({
      accountId: "soc_plat_1",
      ownerHeaders: wsPlatforms.ownerHeaders,
      platform: "instagram",
      workspaceId: wsPlatforms.workspaceId,
    });
    yield* connectSocial({
      accountId: "soc_ads_bsky",
      ownerHeaders: wsAds.ownerHeaders,
      platform: "bluesky",
      serviceUrl: "https://bsky.social",
      workspaceId: wsAds.workspaceId,
    });
    yield* connectAd({
      accountId: "ad_meta_1",
      ownerHeaders: wsAds.ownerHeaders,
      workspaceId: wsAds.workspaceId,
    });
    yield* connectSocial({
      accountId: "soc_indep_yt",
      ownerHeaders: wsIndep.ownerHeaders,
      platform: "youtube",
      workspaceId: wsIndep.workspaceId,
    });
    yield* connectSocial({
      accountId: "soc_indep_pds",
      ownerHeaders: wsIndep.ownerHeaders,
      platform: "bluesky",
      serviceUrl: "https://custom.pds.example",
      workspaceId: wsIndep.workspaceId,
    });
    yield* runtime.control.drain;

    return {
      connectSocial,
      counters,
      fetchedAdAccounts,
      fetchedSocialAccounts,
      runtime,
      sharedLayer,
      vault,
      wsIndep,
    };
  });

const makeParityToken = (input: {
  readonly accountKind: "ad" | "social";
  readonly accountRefId: string;
  readonly serviceUrl: string | null;
  readonly workspaceId: string;
}): EncryptedOAuthTokenRecord => ({
  accessTokenCiphertext: "synthetic_ct",
  accountKind: input.accountKind,
  accountRefId: input.accountRefId,
  expiresAtMs: null,
  externalAccountId: `ext_${input.accountRefId}`,
  handle: `@${input.accountRefId}`,
  loginCustomerId: null,
  platform: input.accountKind === "ad" ? "meta" : "bluesky",
  refreshTokenCiphertext: null,
  scopes: "analytics",
  serviceUrl: input.serviceUrl,
  workspaceId: input.workspaceId,
  xAnalyticsOptIn: false,
});

const PARITY_TOKENS: readonly EncryptedOAuthTokenRecord[] = [
  makeParityToken({
    accountKind: "social",
    accountRefId: "tok_null",
    serviceUrl: null,
    workspaceId: "ws_null",
  }),
  makeParityToken({
    accountKind: "social",
    accountRefId: "tok_empty",
    serviceUrl: "",
    workspaceId: "ws_empty",
  }),
  makeParityToken({
    accountKind: "social",
    accountRefId: "tok_bsky",
    serviceUrl: "https://bsky.social",
    workspaceId: "ws_bsky",
  }),
  makeParityToken({
    accountKind: "social",
    accountRefId: "tok_bsky_slash",
    serviceUrl: "https://bsky.social/",
    workspaceId: "ws_bsky_slash",
  }),
  makeParityToken({
    accountKind: "social",
    accountRefId: "tok_bsky_upper",
    serviceUrl: "HTTPS://bsky.social",
    workspaceId: "ws_bsky_upper",
  }),
  makeParityToken({
    accountKind: "social",
    accountRefId: "tok_hosted_pds",
    serviceUrl: "https://pds.host.bsky.network",
    workspaceId: "ws_hosted_pds",
  }),
  makeParityToken({
    accountKind: "social",
    accountRefId: "tok_custom_pds",
    serviceUrl: "https://custom.pds.example",
    workspaceId: "ws_custom_pds",
  }),
  makeParityToken({
    accountKind: "ad",
    accountRefId: "tok_ad_only",
    serviceUrl: null,
    workspaceId: "ws_ad_only",
  }),
  makeParityToken({
    accountKind: "social",
    accountRefId: "tok_mixed_plat",
    serviceUrl: "https://bsky.social",
    workspaceId: "ws_mixed",
  }),
  makeParityToken({
    accountKind: "social",
    accountRefId: "tok_mixed_indep",
    serviceUrl: "https://custom.pds.example",
    workspaceId: "ws_mixed",
  }),
  makeParityToken({
    accountKind: "ad",
    accountRefId: "tok_mixed_ad",
    serviceUrl: null,
    workspaceId: "ws_mixed",
  }),
];

const PART_COMBINATIONS: readonly (readonly TokenWorkspacePart[])[] = [
  [],
  ["ads"],
  ["independentServers"],
  ["platforms"],
  ["ads", "independentServers"],
  ["ads", "platforms"],
  ["independentServers", "platforms"],
  ["ads", "independentServers", "platforms"],
];

const SOCIAL_SCOPES: readonly SocialServerScope[] = ["all", "independent", "platforms"];

const evaluateStoreParity = (store: OperationalStoreShape) =>
  Effect.gen(function* () {
    for (const token of PARITY_TOKENS) {
      yield* store.saveEncryptedToken(token);
    }

    const allDistinct = (yield* store.listDistinctTokenWorkspaces).toSorted();
    const byParts: Record<string, readonly string[]> = {};
    for (const parts of PART_COMBINATIONS) {
      const key = parts.join("+") || "empty";
      byParts[key] = (yield* store.listDistinctTokenWorkspacesForParts(parts)).toSorted();
    }

    const mixedSocialByScope: Record<SocialServerScope, readonly string[]> = {
      all: [],
      independent: [],
      platforms: [],
    };
    for (const scope of SOCIAL_SCOPES) {
      const rows = yield* store.listWorkspaceTokens("ws_mixed", "social", scope);
      mixedSocialByScope[scope] = rows.map((row) => row.accountRefId).toSorted();
    }

    return { allDistinct, byParts, mixedSocialByScope };
  });

const EXPECTED_PARITY = {
  allDistinct: [
    "ws_ad_only",
    "ws_bsky",
    "ws_bsky_slash",
    "ws_bsky_upper",
    "ws_custom_pds",
    "ws_empty",
    "ws_hosted_pds",
    "ws_mixed",
    "ws_null",
  ],
  byParts: {
    ads: ["ws_ad_only", "ws_mixed"],
    "ads+independentServers": [
      "ws_ad_only",
      "ws_bsky_slash",
      "ws_bsky_upper",
      "ws_custom_pds",
      "ws_empty",
      "ws_mixed",
    ],
    "ads+independentServers+platforms": [
      "ws_ad_only",
      "ws_bsky",
      "ws_bsky_slash",
      "ws_bsky_upper",
      "ws_custom_pds",
      "ws_empty",
      "ws_hosted_pds",
      "ws_mixed",
      "ws_null",
    ],
    "ads+platforms": ["ws_ad_only", "ws_bsky", "ws_hosted_pds", "ws_mixed", "ws_null"],
    empty: [],
    independentServers: ["ws_bsky_slash", "ws_bsky_upper", "ws_custom_pds", "ws_empty", "ws_mixed"],
    "independentServers+platforms": [
      "ws_bsky",
      "ws_bsky_slash",
      "ws_bsky_upper",
      "ws_custom_pds",
      "ws_empty",
      "ws_hosted_pds",
      "ws_mixed",
      "ws_null",
    ],
    platforms: ["ws_bsky", "ws_hosted_pds", "ws_mixed", "ws_null"],
  },
  mixedSocialByScope: {
    all: ["tok_mixed_indep", "tok_mixed_plat"],
    independent: ["tok_mixed_indep"],
    platforms: ["tok_mixed_plat"],
  },
};

describe("metrics sync part-filtered workspace & credential discovery", () => {
  it.effect(
    "scans only workspaces matching the active part, decrypts only scoped tokens, and skips unused domain views",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { counters, fetchedAdAccounts, fetchedSocialAccounts, sharedLayer } =
            yield* makeCountingHarness();

          // 1. ads sweep
          resetCounters(counters);
          fetchedAdAccounts.length = 0;
          fetchedSocialAccounts.length = 0;
          const adsSummary = yield* runMetricsSyncAllWorkspacesOnce(["ads"]).pipe(
            Effect.provide(sharedLayer),
          );
          const adsResult = {
            adFetches: counters.adFetches,
            adTokensReturned: counters.adTokensReturned,
            listWorkspaceTokensCalls: counters.listWorkspaceTokensCalls,
            socialTokensReturned: counters.socialTokensReturned,
            workspaceAdsGetCalls: counters.workspaceAdsGetCalls,
            workspaceConnectionsGetCalls: counters.workspaceConnectionsGetCalls,
            workspacesScanned: adsSummary.workspacesScanned,
          };
          const adsFetched = [...fetchedAdAccounts];

          // 2. independentServers sweep
          resetCounters(counters);
          fetchedAdAccounts.length = 0;
          fetchedSocialAccounts.length = 0;
          const indepSummary = yield* runMetricsSyncAllWorkspacesOnce(["independentServers"]).pipe(
            Effect.provide(sharedLayer),
          );
          const indepResult = {
            adTokensReturned: counters.adTokensReturned,
            listWorkspaceTokensCalls: counters.listWorkspaceTokensCalls,
            socialFetches: counters.socialFetches,
            socialTokensReturned: counters.socialTokensReturned,
            workspaceAdsGetCalls: counters.workspaceAdsGetCalls,
            workspaceConnectionsGetCalls: counters.workspaceConnectionsGetCalls,
            workspacesScanned: indepSummary.workspacesScanned,
          };
          const indepFetched = [...fetchedSocialAccounts];

          // 3. platforms sweep
          resetCounters(counters);
          fetchedAdAccounts.length = 0;
          fetchedSocialAccounts.length = 0;
          const platformsSummary = yield* runMetricsSyncAllWorkspacesOnce(["platforms"]).pipe(
            Effect.provide(sharedLayer),
          );
          const platformsResult = {
            adTokensReturned: counters.adTokensReturned,
            listWorkspaceTokensCalls: counters.listWorkspaceTokensCalls,
            socialFetches: counters.socialFetches,
            socialTokensReturned: counters.socialTokensReturned,
            workspaceAdsGetCalls: counters.workspaceAdsGetCalls,
            workspaceConnectionsGetCalls: counters.workspaceConnectionsGetCalls,
            workspacesScanned: platformsSummary.workspacesScanned,
          };
          const platformsFetched = [...fetchedSocialAccounts].toSorted();

          // 4. combined social sweep (platforms + independentServers) decrypts and syncs both scopes
          resetCounters(counters);
          fetchedAdAccounts.length = 0;
          fetchedSocialAccounts.length = 0;
          const bothSocialSummary = yield* runMetricsSyncAllWorkspacesOnce([
            "platforms",
            "independentServers",
          ]).pipe(Effect.provide(sharedLayer));
          const bothSocialFetched = [...fetchedSocialAccounts].toSorted();

          // 5. empty parts sweep does no work
          resetCounters(counters);
          const emptySummary = yield* runMetricsSyncAllWorkspacesOnce([]).pipe(
            Effect.provide(sharedLayer),
          );

          expect({
            ads: adsResult,
            bothSocial: {
              adTokensReturned: counters.adTokensReturned,
              socialFetches: bothSocialFetched.length,
              workspacesScanned: bothSocialSummary.workspacesScanned,
            },
            empty: {
              listWorkspaceTokensCalls: counters.listWorkspaceTokensCalls,
              workspaceAdsGetCalls: counters.workspaceAdsGetCalls,
              workspaceConnectionsGetCalls: counters.workspaceConnectionsGetCalls,
              workspacesScanned: emptySummary.workspacesScanned,
            },
            independentServers: indepResult,
            platforms: platformsResult,
          }).toEqual({
            ads: {
              adFetches: 1,
              adTokensReturned: 1,
              listWorkspaceTokensCalls: 1,
              socialTokensReturned: 0,
              workspaceAdsGetCalls: 1,
              workspaceConnectionsGetCalls: 0,
              workspacesScanned: 1,
            },
            bothSocial: {
              adTokensReturned: 0,
              socialFetches: 4,
              workspacesScanned: 3,
            },
            empty: {
              listWorkspaceTokensCalls: 0,
              workspaceAdsGetCalls: 0,
              workspaceConnectionsGetCalls: 0,
              workspacesScanned: 0,
            },
            independentServers: {
              adTokensReturned: 0,
              listWorkspaceTokensCalls: 1,
              socialFetches: 1,
              socialTokensReturned: 1,
              workspaceAdsGetCalls: 0,
              workspaceConnectionsGetCalls: 2,
              workspacesScanned: 1,
            },
            platforms: {
              adTokensReturned: 0,
              listWorkspaceTokensCalls: 3,
              socialFetches: 3,
              socialTokensReturned: 3,
              workspaceAdsGetCalls: 0,
              workspaceConnectionsGetCalls: 6,
              workspacesScanned: 3,
            },
          });
          expect(adsFetched).toEqual(["act_ad_meta_1"]);
          expect(indepFetched).toEqual(["ext_soc_indep_pds"]);
          expect(platformsFetched).toEqual([
            "ext_soc_ads_bsky",
            "ext_soc_indep_yt",
            "ext_soc_plat_1",
          ]);
          expect(bothSocialFetched).toEqual([
            "ext_soc_ads_bsky",
            "ext_soc_indep_pds",
            "ext_soc_indep_yt",
            "ext_soc_plat_1",
          ]);
        }),
      ),
    30_000,
  );

  it.effect(
    "preserves quiet polling cadence across scopes while pruning absent accounts within the active scope",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const {
            connectSocial,
            counters,
            fetchedSocialAccounts,
            runtime,
            sharedLayer,
            vault,
            wsIndep,
          } = yield* makeCountingHarness();

          // Add a second platform account in ws_with-indep so platforms still scans it after one is removed.
          yield* connectSocial({
            accountId: "soc_indep_ig",
            ownerHeaders: wsIndep.ownerHeaders,
            platform: "instagram",
            workspaceId: wsIndep.workspaceId,
          });
          yield* runtime.control.drain;

          // Initial scheduled sweeps populate cadence state for both scopes in ws_with-indep.
          yield* runMetricsSyncAllWorkspacesOnce(["platforms"], {
            respectPollingCadence: true,
          }).pipe(Effect.provide(sharedLayer));
          yield* runMetricsSyncAllWorkspacesOnce(["independentServers"], {
            respectPollingCadence: true,
          }).pipe(Effect.provide(sharedLayer));

          // 30 minutes later, neither sweep may have evicted the other scope's quiet cadence state.
          yield* TestClock.adjust(30 * MINUTE_MS);
          resetCounters(counters);
          fetchedSocialAccounts.length = 0;

          yield* runMetricsSyncAllWorkspacesOnce(["platforms"], {
            respectPollingCadence: true,
          }).pipe(Effect.provide(sharedLayer));
          yield* runMetricsSyncAllWorkspacesOnce(["independentServers"], {
            respectPollingCadence: true,
          }).pipe(Effect.provide(sharedLayer));

          expect(counters.socialFetches).toBe(0);
          expect(fetchedSocialAccounts).toEqual([]);

          // Removing soc_indep_yt and sweeping platforms prunes soc_indep_yt's cadence state
          // without disturbing soc_indep_pds in the independentServers scope.
          yield* vault.deleteCredential(wsIndep.workspaceId, "soc_indep_yt");
          yield* runMetricsSyncAllWorkspacesOnce(["platforms"], {
            respectPollingCadence: true,
          }).pipe(Effect.provide(sharedLayer));

          yield* vault.storeSocialCredential({
            accountRefId: "soc_indep_yt",
            credentials: {
              accessToken: Redacted.make("tok_soc_indep_yt_reconnected"),
              externalAccountId: "ext_soc_indep_yt",
              handle: "@soc_indep_yt",
            },
            expiresAtMs: null,
            platform: "youtube",
            refreshToken: null,
            scopes: "analytics",
            workspaceId: wsIndep.workspaceId,
            xAnalyticsOptIn: false,
          });

          fetchedSocialAccounts.length = 0;
          yield* runMetricsSyncAllWorkspacesOnce(["platforms"], {
            respectPollingCadence: true,
          }).pipe(Effect.provide(sharedLayer));
          yield* runMetricsSyncAllWorkspacesOnce(["independentServers"], {
            respectPollingCadence: true,
          }).pipe(Effect.provide(sharedLayer));

          expect(fetchedSocialAccounts).toEqual(["ext_soc_indep_yt"]);

          // An all-parts sweep ("all" scope) prunes an absent independent account's cadence state too.
          yield* vault.deleteCredential(wsIndep.workspaceId, "soc_indep_pds");
          yield* runMetricsSyncAllWorkspacesOnce(undefined, {
            respectPollingCadence: true,
          }).pipe(Effect.provide(sharedLayer));
          yield* vault.storeSocialCredential({
            accountRefId: "soc_indep_pds",
            credentials: {
              accessToken: Redacted.make("tok_soc_indep_pds_reconnected"),
              externalAccountId: "ext_soc_indep_pds",
              handle: "@soc_indep_pds",
              serviceUrl: "https://custom.pds.example",
            },
            expiresAtMs: null,
            platform: "bluesky",
            refreshToken: null,
            scopes: "analytics",
            workspaceId: wsIndep.workspaceId,
            xAnalyticsOptIn: false,
          });

          fetchedSocialAccounts.length = 0;
          yield* runMetricsSyncAllWorkspacesOnce(["independentServers"], {
            respectPollingCadence: true,
          }).pipe(Effect.provide(sharedLayer));
          expect(fetchedSocialAccounts).toEqual(["ext_soc_indep_pds"]);
        }),
      ),
    30_000,
  );

  it.effect("matches expected part and server-scope classification in OperationalStoreMemory", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const result = yield* evaluateStoreParity(store);
      expect(result).toEqual(EXPECTED_PARITY);
    }).pipe(Effect.provide(OperationalStoreMemory)),
  );
});

describe.skipIf(postgresUrl.length === 0)(
  "PostgreSQL 18 parity: metrics sync part-filtered token queries",
  () => {
    it.effect(
      "matches OperationalStoreMemory across NULL, empty, entryway, hosted PDS, custom PDS, and ad rows",
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const databaseUrl = yield* ownDatabase;
            const pgLayer = OperationalStorePostgres.pipe(
              Layer.provide(makePostgresSqlLayer(Redacted.make(databaseUrl), 2)),
            );

            const [memoryResult, postgresResult] = yield* Effect.all(
              [
                Effect.flatMap(OperationalStore, evaluateStoreParity).pipe(
                  Effect.provide(OperationalStoreMemory),
                ),
                Effect.flatMap(OperationalStore, evaluateStoreParity).pipe(Effect.provide(pgLayer)),
              ],
              { concurrency: 2 },
            );

            expect(postgresResult).toEqual(EXPECTED_PARITY);
            expect(postgresResult).toEqual(memoryResult);
          }),
        ),
      30_000,
    );
  },
);
