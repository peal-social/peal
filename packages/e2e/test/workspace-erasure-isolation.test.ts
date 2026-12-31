import { describe, expect, it } from "@effect/vitest";
import {
  ApproveAdChange,
  CancelPost,
  ConfigureAdAccountWrites,
  ConfigureQueueSlots,
  ConnectAdAccount,
  ConnectSocialAccount,
  CreateConnectLink,
  CreatePost,
  CreateReviewBatch,
  CreateWorkspace,
  DisconnectSocialAccount,
  EraseWorkspace,
  GrantOAuthConsent,
  InitializeBilling,
  IssueApiKey,
  OAuthConsentId,
  PealApi,
  PostMetricKey,
  ProposeAdChange,
  RecordOrganicPostMetrics,
  RecordPaidCampaignSnapshot,
  RegisterWebhookEndpoint,
  ReserveMediaUpload,
  SyncAdAccountMonthSpend,
  UpdatePost,
} from "@peal/domain";
import {
  AdAdapterRegistryLive,
  AdCredentialStoreVaultLive,
  AuthService,
  AuthServiceLive,
  ErasureCascadeLive,
  MailerMemory,
  MediaStorageMemory,
  OperationalStore,
  OperationalStorePostgres,
  PealBetterAuthLive,
  PealRuntimePostgres,
  PostHogServiceMemory,
  PublicHttpFake,
  PublishDispatcherLive,
  ReconnectAlertsLive,
  ServerConfigTest,
  SessionLive,
  SocialAdapterRegistryLive,
  TokenVaultLive,
  eraseWorkspaceCascade,
  makeAdExecutorMemory,
  makePaymentProviderMemory,
} from "@peal/server";
import {
  AdAccountId,
  AdCampaignId,
  AdChangeProposalId,
  ApiKeyId,
  ConnectLinkId,
  MediaAssetId,
  PostId,
  PostTargetId,
  ReviewBatchId,
  SocialAccountId,
  UserId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { LocalTime } from "@peal/shared/WallClock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import { SqlClient } from "effect/sql/SqlClient";

import { makePostgresWriterLayer } from "./support/postgres-writer.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"]?.trim() ?? "";

const buildStackLayer = (databaseUrl: string) => {
  const redactedUrl = Redacted.make(databaseUrl);

  const cfg = ServerConfigTest({
    apiUrl: "https://api.peal.example",
    appUrl: "https://app.peal.example",
    billingEnabled: true,
    databaseUrl: Option.some(redactedUrl),
  });

  const sqlLayer = makePostgresWriterLayer(redactedUrl, 6);
  const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));

  const baseInfra = Layer.mergeAll(
    cfg,
    sqlLayer,
    fakeHttp,
    OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
    AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp))
  );

  const authAndVault = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
    TokenVaultLive.pipe(Layer.provide(baseInfra))
  );

  const fullInfra = Layer.mergeAll(
    baseInfra,
    authAndVault,
    AuthServiceLive.pipe(
      Layer.provide(Layer.mergeAll(baseInfra, authAndVault))
    ),
    AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault))
  );

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    PublishDispatcherLive,
    makeAdExecutorMemory({ currentDailyBudgetCents: 1000 }).layer
  ).pipe(Layer.provide(fullInfra));

  return Layer.mergeAll(
    fullInfra,
    externals,
    PealRuntimePostgres.pipe(Layer.provide(Layer.mergeAll(sqlLayer, externals)))
  );
};

const createWorkspace = (workspaceId: WorkspaceId, headers: Headers.Headers) =>
  Effect.gen(function* runCreateWorkspace() {
    const peal = yield* PealApi.Client;
    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: `Workspace ${workspaceId}`,
        ownerId: UserId.make("usr_erasure_owner"),
        slug: "erasure-isolation",
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      { headers }
    );
    yield* peal
      .InitializeBilling(
        new InitializeBilling({ billingEnabled: true, workspaceId }),
        { headers }
      )
      .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
  });

/** One workspace holding at least one instance of every aggregate and view. */
const seedFullWorkspace = (suffix: string, sys: Headers.Headers) =>
  Effect.gen(function* runSeedFullWorkspace() {
    const peal = yield* PealApi.Client;
    const auth = yield* AuthService;
    const workspaceId = WorkspaceId.make(`ws_${suffix}`);

    const ids = {
      adAccountId: AdAccountId.make(`ad_${suffix}`),
      apiKeyId: ApiKeyId.make(`key_${suffix}`),
      connectLinkId: ConnectLinkId.make(`lnk_${suffix}`),
      consentId: OAuthConsentId.make(`cns_${suffix}`),
      endpointId: WebhookEndpointId.make(`wh_${suffix}`),
      mediaId: MediaAssetId.make(`med_${suffix}`),
      postId: PostId.make(`post_${suffix}`),
      proposalId: AdChangeProposalId.make(`prop_${suffix}`),
      reviewBatchId: ReviewBatchId.make(`rev_${suffix}`),
      socialAccountId: SocialAccountId.make(`soc_${suffix}`),
    };

    const now = yield* DateTime.now;
    const later = DateTime.add(now, { days: 7 });
    const strong = { consistency: "strong", headers: sys } as const;

    yield* createWorkspace(workspaceId, sys);
    yield* (yield* OperationalStore).upsertWorkspaceBilling({
      billingEnabled: true,
      byoXAppConfigured: false,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      tier: "pro",
      workspaceId,
    });
    yield* peal.IssueApiKey(
      new IssueApiKey({
        apiKeyId: ids.apiKeyId,
        digest: Redacted.make(`digest_key_${suffix}`),
        label: "Key",
        prefix: "peal_sk_1",
        scopes: ["workspace:read"],
        workspaceId,
      }),
      strong
    );
    yield* peal.GrantOAuthConsent(
      new GrantOAuthConsent({
        clientId: "client",
        clientName: "Client",
        consentId: ids.consentId,
        scopes: ["workspace:read"],
        workspaceId,
      }),
      strong
    );
    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: "Account",
        externalAccountId: "ext",
        handle: "@account",
        loginKind: null,
        platform: "instagram",
        socialAccountId: ids.socialAccountId,
        tokenExpiresAt: null,
        vaultRef: "vault",
        workspaceId,
      }),
      strong
    );
    yield* peal.CreateConnectLink(
      new CreateConnectLink({
        allowedAdNetworks: [],
        allowedPlatforms: ["instagram"],
        connectLinkId: ids.connectLinkId,
        expiresAt: later,
        label: "Link",
        maxUses: 1,
        workspaceId,
      }),
      strong
    );
    yield* peal.ReserveMediaUpload(
      new ReserveMediaUpload({
        byteSize: 10,
        contentType: "image/png",
        fileName: "a.png",
        mediaId: ids.mediaId,
        storageKey: `workspaces/${workspaceId}/media/${ids.mediaId}/a.png`,
        workspaceId,
      }),
      strong
    );
    yield* peal.CreatePost(
      new CreatePost({
        idempotencyKey: "idem",
        parts: [{ mediaIds: [], text: "Content" }],
        postId: ids.postId,
        targets: [
          {
            platform: "instagram",
            socialAccountId: ids.socialAccountId,
            targetId: PostTargetId.make(`tgt_${suffix}`),
          },
        ],
        workspaceId,
      }),
      strong
    );
    yield* peal.ConfigureQueueSlots(
      new ConfigureQueueSlots({
        slots: [
          { dayOfWeek: 2, time: LocalTime.make({ hour: 11, minute: 0 }) },
        ],
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      strong
    );
    yield* peal.RegisterWebhookEndpoint(
      new RegisterWebhookEndpoint({
        endpointId: ids.endpointId,
        events: ["post.published"],
        secret: Redacted.make("whsec_synthetic_isolation_012345"),
        url: "https://hooks.isolation.example/peal",
        workspaceId,
      }),
      strong
    );
    yield* peal.CreateReviewBatch(
      new CreateReviewBatch({
        expiresAt: later,
        postIds: [ids.postId],
        reviewBatchId: ids.reviewBatchId,
        title: "Batch",
        workspaceId,
      }),
      strong
    );
    yield* peal.ConnectAdAccount(
      new ConnectAdAccount({
        adAccountId: ids.adAccountId,
        currency: "USD",
        defaultAttributionWindow: "7d_click",
        displayName: "Ads",
        externalAccountId: "act_1",
        network: "meta",
        vaultRef: "vault",
        workspaceId,
      }),
      strong
    );
    yield* peal.ConfigureAdAccountWrites(
      new ConfigureAdAccountWrites({
        adAccountId: ids.adAccountId,
        currency: "USD",
        dailyBudgetCapCents: 100_000,
        enableWrites: true,
        monthlySpendCeilingCents: 5_000_000,
        workspaceId,
      }),
      strong
    );
    yield* peal.ProposeAdChange(
      new ProposeAdChange({
        adAccountId: ids.adAccountId,
        campaignId: AdCampaignId.make("cmp_1"),
        currentValue: "1000",
        estimatedDailySpendDeltaCents: 0,
        field: "daily_budget",
        kind: "updateBudget",
        linkedPostId: null,
        network: "meta",
        proposalId: ids.proposalId,
        proposedDailyBudgetCents: 1000,
        proposedValue: "1000",
        rationale: "Reason",
        targetRef: "cmp_1",
        workspaceId,
      }),
      strong
    );
    yield* peal.SyncAdAccountMonthSpend(
      new SyncAdAccountMonthSpend({
        adAccountId: ids.adAccountId,
        currentMonthSpendCents: 0,
        running: { budgets: [], readAtMs: DateTime.toEpochMillis(now) },
        workspaceId,
      }),
      strong
    );
    // An approval needs the live budget, which a policy reads once the proposal is in.
    yield* peal.WorkspaceAds.get(workspaceId, { headers: sys }).pipe(
      Effect.repeat({
        schedule: Schedule.spaced("50 millis"),
        times: 100,
        until: (ads) =>
          ads?.proposals[ids.proposalId]?.currentDailyBudgetCents !== undefined,
      })
    );
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: `owner_${suffix}`,
      userId: UserId.make("usr_erasure_owner"),
      workspaceId,
    });
    yield* peal.ApproveAdChange(
      new ApproveAdChange({
        adAccountId: ids.adAccountId,
        expectedDailyBudgetCents: 1000,
        proposalId: ids.proposalId,
        workspaceId,
      }),
      {
        consistency: "strong",
        headers: Headers.fromInput({ authorization: `Bearer owner_${suffix}` }),
      }
    );
    yield* peal.RecordOrganicPostMetrics(
      new RecordOrganicPostMetrics({
        clicks: 1,
        comments: 1,
        externalPostId: "ext_post",
        impressions: 1,
        likes: 1,
        metricKey: PostMetricKey.make(`${ids.socialAccountId}:ext_post`),
        platform: "instagram",
        postId: ids.postId,
        publishedAt: now,
        saves: 1,
        shares: 1,
        socialAccountId: ids.socialAccountId,
        source: "peal",
        syncedAt: now,
        views: 1,
        workspaceId,
      }),
      strong
    );
    yield* peal.RecordPaidCampaignSnapshot(
      new RecordPaidCampaignSnapshot({
        row: {
          adAccountId: ids.adAccountId,
          attributionWindow: "7d_click",
          campaignId: AdCampaignId.make("cmp_1"),
          clicks: 1,
          conversionAction: "purchase",
          conversions: 1,
          currency: "USD",
          impressions: 1,
          linkedPostId: null,
          network: "meta",
          spendCents: 100,
        },
        syncedAt: now,
        workspaceId,
      }),
      strong
    );
    // Let policies and outboxes finish so the rows read below are settled.
    yield* Effect.sleep(Duration.millis(400));

    return { ids, workspaceId };
  });

interface DomainRow {
  readonly key: string;
  readonly object: string;
  readonly value: string;
}

const readDomainRows = Effect.gen(function* runReadDomainRows() {
  const sql = yield* SqlClient;

  const rows = yield* sql<DomainRow>`
    SELECT object, key, value FROM alchemy_domain_objects ORDER BY object, key
  `;

  return new Map(
    rows.map((row) => [`${row.object}\n${row.key}`, row.value] as const)
  );
});

const SETTLE_ATTEMPTS = 60;

/**
 * Waits until policies and outboxes have stopped writing. A policy that is still handling an event
 * notes that it has seen it, and that note may land after an erase that didn't wait.
 */
const settled = Effect.gen(function* waitUntilQuiet() {
  let previous = "";
  let quietReads = 0;

  for (let attempt = 0; attempt < SETTLE_ATTEMPTS; attempt += 1) {
    const rows = JSON.stringify([...(yield* readDomainRows)]);
    quietReads = rows === previous ? quietReads + 1 : 0;

    if (quietReads === 3) {
      return;
    }

    previous = rows;
    yield* Effect.sleep(Duration.millis(100));
  }
});

/** Rows of `before` that are gone. A wake-up time goes by itself once its work has run. */
const lostRows = (
  before: Iterable<string>,
  after: ReadonlyMap<string, string>
) => [...before].filter((row) => !after.has(row) && !row.endsWith("\n~alarm"));

const withStack = <A, E>(
  body: (
    sys: Headers.Headers,
    suffix: string
  ) => Effect.Effect<A, E, StackServices>
) =>
  Effect.scoped(
    Effect.gen(function* runWithStack() {
      const ctx = yield* Layer.build(buildStackLayer(postgresUrl));

      return yield* Effect.gen(function* runBody() {
        const auth = yield* AuthService;
        const sys = yield* auth.internalSystemHeaders("erasure-isolation");
        const suffix = `${String(Date.now())}${Math.random().toString(36).slice(2, 6)}`;

        return yield* body(sys, suffix);
      }).pipe(Effect.provide(ctx));
    })
  );

type StackServices = Layer.Success<ReturnType<typeof buildStackLayer>>;

const erase = (workspaceId: string) => eraseWorkspaceCascade({ workspaceId });

describe.skipIf(postgresUrl.length === 0)("workspace erasure isolation", () => {
  it.live(
    "erasing a workspace whose id equals another tenant's object id leaves that tenant's rows and cache alone",
    () =>
      withStack((sys, suffix) =>
        Effect.gen(function* runCollisions() {
          const peal = yield* PealApi.Client;
          const victim = yield* seedFullWorkspace(suffix, sys);
          const before = yield* readDomainRows;

          const colliding = [...Object.values(victim.ids), "node"].map((id) =>
            WorkspaceId.make(id)
          );

          for (const workspaceId of colliding) {
            yield* createWorkspace(workspaceId, sys);
          }

          yield* settled;

          for (const workspaceId of colliding) {
            yield* erase(workspaceId);
          }

          const after = yield* readDomainRows;
          const lost = lostRows(before.keys(), after);
          expect(lost).toEqual([]);

          // The live instances still hold the tenant's state: these commands need it.
          yield* peal.CancelPost(
            new CancelPost({
              postId: victim.ids.postId,
              workspaceId: victim.workspaceId,
            }),
            { headers: sys }
          );
          yield* peal.DisconnectSocialAccount(
            new DisconnectSocialAccount({
              socialAccountId: victim.ids.socialAccountId,
              workspaceId: victim.workspaceId,
            }),
            { headers: sys }
          );
          yield* settled;
          yield* erase(victim.workspaceId);
        })
      ),
    { timeout: 60_000 }
  );

  it.live(
    "erasing a workspace leaves another tenant's post alone when its alt text names the erased workspace",
    () =>
      withStack((sys, suffix) =>
        Effect.gen(function* runNamedInRecord() {
          const peal = yield* PealApi.Client;
          const sql = yield* SqlClient;
          const victim = yield* seedFullWorkspace(suffix, sys);
          const attacker = WorkspaceId.make(`wsx_${suffix}`);
          yield* createWorkspace(attacker, sys);

          const altTextByMediaId = { workspaceId: attacker };
          // PostgreSQL can't store these characters, and JSON writes them as escapes.
          const text = `Escapes \u0000 \uD800 \\u0000 "workspaceId":"${attacker}"`;
          yield* peal.UpdatePost(
            new UpdatePost({
              parts: [{ altTextByMediaId, mediaIds: [], text }],
              postId: victim.ids.postId,
              targets: [
                {
                  platform: "instagram",
                  socialAccountId: victim.ids.socialAccountId,
                  targetId: PostTargetId.make(`tgt_${suffix}`),
                },
              ],
              workspaceId: victim.workspaceId,
            }),
            { consistency: "strong", headers: sys }
          );

          // A policy still waiting to handle an event, and a forgotten object with only events left.
          const leftovers = (owner: string, named: string) => {
            const event = JSON.stringify({
              event: {
                _tag: "PostUpdated",
                parts: [{ altTextByMediaId: { workspaceId: named }, text }],
                workspaceId: owner,
              },
            });

            const forgotten = `Peal.PostAggregate/gone_${owner}`;

            return [
              {
                key: "inbox:000000000001",
                object: `Peal.PublishNotificationsPolicy/Post/waiting_${owner}`,
                value: event,
              },
              { key: "event:000000000001", object: forgotten, value: event },
              {
                key: "meta",
                object: forgotten,
                value: JSON.stringify({
                  state: { _tag: "Absent" },
                  version: 1,
                }),
              },
            ];
          };

          const theirs = leftovers(attacker, victim.workspaceId);

          for (const row of [
            ...leftovers(victim.workspaceId, attacker),
            ...theirs,
          ]) {
            yield* sql`INSERT INTO alchemy_domain_objects ${sql.insert(row)}`;
          }

          yield* settled;
          const before = yield* readDomainRows;

          yield* erase(attacker);

          const after = yield* readDomainRows;
          const lost = lostRows(before.keys(), after);
          expect(lost.filter((row) => !row.includes(attacker))).toEqual([]);
          expect(lost).toEqual(
            expect.arrayContaining(
              theirs.map((row) => `${row.object}\n${row.key}`)
            )
          );

          yield* peal.CancelPost(
            new CancelPost({
              postId: victim.ids.postId,
              workspaceId: victim.workspaceId,
            }),
            { headers: sys }
          );

          yield* settled;
          yield* erase(victim.workspaceId);

          const left = [...(yield* readDomainRows)].filter(
            ([row, value]) =>
              !row.startsWith("Peal.DomainDirectory/") &&
              (row.includes(suffix) || value.includes(suffix))
          );

          expect(left.map(([row]) => row)).toEqual([]);
        })
      ),
    { timeout: 60_000 }
  );

  it.live(
    "erasing a workspace removes every object it owns and keeps only the erased marker",
    () =>
      withStack((sys, suffix) =>
        Effect.gen(function* runFullErasure() {
          const target = yield* seedFullWorkspace(suffix, sys);
          const other = yield* seedFullWorkspace(`${suffix}b`, sys);

          const otherRows = [...(yield* readDomainRows).keys()].filter((row) =>
            row.includes(`${suffix}b`)
          );

          const peal = yield* PealApi.Client;
          yield* peal.EraseWorkspace(
            new EraseWorkspace({ workspaceId: target.workspaceId }),
            { headers: sys }
          );
          yield* settled;
          yield* erase(target.workspaceId);

          const after = yield* readDomainRows;

          const mine = (text: string) =>
            text.includes(suffix) && !text.includes(`${suffix}b`);

          const left = [...after].filter(
            ([row, value]) =>
              !row.startsWith("Peal.DomainDirectory/") &&
              (mine(row) || value.includes(`"${target.workspaceId}"`))
          );

          expect(left.map(([row]) => row)).toEqual([
            `Peal.WorkspaceAggregate/${target.workspaceId}\nmeta`,
          ]);
          expect(left[0]?.[1]).toContain('"_tag":"Erased"');
          expect(otherRows.length).toBeGreaterThan(100);
          expect(lostRows(otherRows, after)).toEqual([]);
          yield* erase(other.workspaceId);
        })
      ),
    { timeout: 60_000 }
  );
});
