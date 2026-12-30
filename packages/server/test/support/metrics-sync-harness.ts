import { ConnectSocialAccount, CreateWorkspace, PealApi } from "@peal/domain";
import { SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterError, AdAdapterRegistry } from "../../src/adapters/ads/AdAdapter.ts";
import type {
  NativePostMetricRow,
  SocialCredentials,
  SocialPlatformAdapter,
} from "../../src/adapters/social/SocialAdapter.ts";
import {
  SocialAdapterError,
  SocialAdapterRegistry,
} from "../../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreMemory } from "../../src/db/PlatformStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../../src/workers/ErasureWorker.ts";

export const BASE_MS = Date.UTC(2026, 11, 25, 10, 0, 0);

interface CapturedLogEntry {
  readonly annotations: Readonly<Record<string, string>>;
  readonly level: string;
  readonly message: string;
}

export const makeLogCapture = () => {
  const entries: CapturedLogEntry[] = [];
  const logger = Logger.make(({ fiber, logLevel, message }) => {
    const normalizedAnnotations: Record<string, string> = {};
    for (const [key, value] of Object.entries(fiber.getRef(References.CurrentLogAnnotations))) {
      normalizedAnnotations[key] = String(value);
    }

    entries.push({
      annotations: normalizedAnnotations,
      level: logLevel,
      message: Array.isArray(message) ? message.map(String).join(" ") : String(message),
    });
  });

  return {
    entries,
    layer: Logger.layer([logger]),
  };
};

export const makeOrganicPost = (
  externalPostId: string,
  overrides: Partial<NativePostMetricRow> = {},
): NativePostMetricRow => ({
  avgWatchTimeMs: null,
  clicks: null,
  comments: 4,
  completionRate: null,
  externalPostId,
  impressions: 120,
  likes: 18,
  permalink: `https://example.test/posts/${externalPostId}`,
  platform: "instagram",
  publishedAtIso: "2026-12-24T12:00:00.000Z",
  reach: 95,
  saves: 3,
  shares: 2,
  source: "native",
  views: 210,
  watchTimeMs: null,
  ...overrides,
});

type FetchHandler = (input: {
  readonly credentials: SocialCredentials;
  readonly platform: SocialPlatform;
}) => Effect.Effect<readonly NativePostMetricRow[], SocialAdapterError>;

export const makeMetricsSyncHarness = (fetchNativePosts: FetchHandler) =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    yield* TestClock.setTime(BASE_MS);

    const runtime = makePealRuntimeInMemory({ manual: true });
    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const adExec = makeAdExecutorMemory();

    const socialRegistryLayer = Layer.succeed(SocialAdapterRegistry, {
      all: [],
      get: (platform): SocialPlatformAdapter => ({
        fetchNativePosts: (credentials) => fetchNativePosts({ credentials, platform }),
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
        fetchCampaignSnapshots: () => Effect.succeed([]),
        network,
        readCampaignBudget: () =>
          Effect.succeed({ active: false, budgetRef: "synthetic-budget", dailyBudgetCents: 0 }),
        rollbackChange: () =>
          Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
      }),
    });

    const baseInfra = Layer.mergeAll(
      ServerConfigTest({
        apiUrl: "https://api.peal.example",
        appUrl: "https://app.peal.example",
        billingEnabled: false,
      }),
      OperationalStoreMemory,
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
    const fullLayer = Layer.mergeAll(
      infraWithVault,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );

    const built = yield* Layer.build(fullLayer);
    const sharedLayer = Layer.succeedContext(built);

    const workspaceId = WorkspaceId.make("ws_skip_unchanged");
    const ownerId = UserId.make("usr_skip_unchanged");

    const { auth, opStore, peal, platformStore, vault } = yield* Effect.gen(function* () {
      return {
        auth: yield* AuthService,
        opStore: yield* OperationalStore,
        peal: yield* PealApi.Client,
        platformStore: yield* PlatformStore,
        vault: yield* TokenVault,
      };
    }).pipe(Effect.provide(sharedLayer));

    yield* opStore.upsertMembership({
      email: "owner@skip-unchanged.example",
      mfaEnabled: true,
      name: "Skip Unchanged Owner",
      role: "owner",
      userId: ownerId,
      workspaceId,
    });
    yield* auth.registerSession({
      secondFactor: true,
      token: "tok_person_skip",
      userId: ownerId,
    });
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: "tok_owner_skip",
      userId: ownerId,
      workspaceId,
    });

    const personHeaders = Headers.fromInput({ authorization: "Bearer tok_person_skip" });
    const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_owner_skip" });

    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Skip Unchanged Workspace",
        ownerId,
        slug: "skip-unchanged",
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      { headers: personHeaders },
    );
    yield* runtime.control.drain;

    const connectSocial = (accountId: string, platform: SocialPlatform) =>
      Effect.gen(function* () {
        const socialAccountId = SocialAccountId.make(accountId);
        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: `Account ${accountId}`,
            externalAccountId: `ext_${accountId}`,
            handle: `@${accountId}`,
            loginKind: null,
            platform,
            socialAccountId,
            tokenExpiresAt: null,
            vaultRef: `vault/${accountId}`,
            workspaceId,
          }),
          { headers: ownerHeaders },
        );
        yield* vault.storeSocialCredential({
          accountRefId: accountId,
          credentials: {
            accessToken: Redacted.make(`tok_${accountId}`),
            externalAccountId: `ext_${accountId}`,
            handle: `@${accountId}`,
          },
          expiresAtMs: null,
          platform,
          refreshToken: null,
          scopes: "read write",
          workspaceId,
          xAnalyticsOptIn: false,
        });
        yield* runtime.control.drain;

        return socialAccountId;
      });

    return {
      auth,
      connectSocial,
      drain: runtime.control.drain,
      opStore,
      ownerHeaders,
      peal,
      platformStore,
      sharedLayer,
      vault,
      workspaceId,
    };
  });

type RecordedOrganicCommand = Parameters<
  (typeof PealApi.Client)["Service"]["RecordOrganicPostMetrics"]
>[0];

export const makePealSpy = (
  peal: (typeof PealApi.Client)["Service"],
  overrides?: {
    readonly workspaceOrganicAnalyticsGet?: (typeof PealApi.Client)["Service"]["WorkspaceOrganicAnalytics"]["get"];
  },
) => {
  const recordedCommands: RecordedOrganicCommand[] = [];
  let organicViewReads = 0;

  const layer = Layer.succeed(PealApi.Client, {
    ...peal,
    RecordOrganicPostMetrics: (command, options) => {
      recordedCommands.push(command);

      return peal.RecordOrganicPostMetrics(command, options);
    },
    WorkspaceOrganicAnalytics: {
      ...peal.WorkspaceOrganicAnalytics,
      get: (id, options) => {
        organicViewReads += 1;

        return overrides?.workspaceOrganicAnalyticsGet !== undefined
          ? overrides.workspaceOrganicAnalyticsGet(id, options)
          : peal.WorkspaceOrganicAnalytics.get(id, options);
      },
    },
  });

  return {
    layer,
    organicViewReads: () => organicViewReads,
    recordedCommands,
    reset: () => {
      recordedCommands.length = 0;
      organicViewReads = 0;
    },
  };
};
