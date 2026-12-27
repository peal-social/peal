import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreateWorkspace,
  DisconnectSocialAccount,
  MarkNeedsReconnect,
  PauseSocialAccount,
  PealApi,
  RefreshSocialAccountToken,
  SocialAccount,
  scrubbedSocialDisplayName,
  scrubbedSocialExternalAccountId,
  scrubbedSocialHandle,
} from "@peal/domain";
import { SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterError, AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { pruneDomainSocialDataOnce } from "../src/workers/DomainSocialRetention.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";

const StubSocialRegistry: Layer.Layer<SocialAdapterRegistry> = Layer.succeed(
  SocialAdapterRegistry,
  {
    all: [],
    get: (platform) => ({
      fetchNativePosts: () => Effect.succeed([]),
      platform,
      publish: () =>
        Effect.fail(
          new SocialAdapterError({ kind: "content_rejected", platform, reason: "unused" }),
        ),
      verifyLive: () =>
        Effect.fail(
          new SocialAdapterError({ kind: "verification_unconfirmed", platform, reason: "unused" }),
        ),
    }),
  },
);

const StubAdRegistry: Layer.Layer<AdAdapterRegistry> = Layer.succeed(AdAdapterRegistry, {
  get: (network) => ({
    applyAndVerify: () =>
      Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
    fetchCampaignSnapshots: () => Effect.succeed([]),
    network,
    readCampaignBudget: () =>
      Effect.succeed({ active: false, budgetRef: "synthetic-budget", dailyBudgetCents: 5000 }),
    rollbackChange: () =>
      Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
  }),
});

const makeSocialRetentionHarness = () =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    yield* TestClock.setTime(Date.UTC(2026, 11, 25, 12, 0, 0));

    const runtime = makePealRuntimeInMemory({ manual: true });
    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const adExec = makeAdExecutorMemory();

    const baseInfra = Layer.mergeAll(
      ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
      OperationalStoreMemory,
      PlatformStoreMemory,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      AuthServiceMemory,
      StubSocialRegistry,
      StubAdRegistry,
      Layer.succeed(Clock.Clock, clock),
    );
    const infraWithVault = TokenVaultLive.pipe(Layer.provideMerge(baseInfra));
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

    const { auth, opStore, peal, socialAccounts, vault } = yield* Effect.gen(function* () {
      const auth = yield* AuthService;
      const opStore = yield* OperationalStore;
      const vault = yield* TokenVault;
      const peal = yield* PealApi.Client;
      const socialAccounts = yield* SocialAccount;

      return { auth, opStore, peal, socialAccounts, vault };
    }).pipe(Effect.provide(sharedLayer));

    const workspaceId = WorkspaceId.make("ws_soc_ret_1");
    const otherWorkspaceId = WorkspaceId.make("ws_soc_ret_2");
    const ownerId = UserId.make("usr_soc_ret_owner");
    const otherOwnerId = UserId.make("usr_soc_ret_other");

    const createWs = (
      wsId: WorkspaceId,
      {
        slug,
        tokenPrefix,
        userId,
      }: { readonly slug: string; readonly tokenPrefix: string; readonly userId: UserId },
    ) =>
      Effect.gen(function* () {
        yield* opStore.upsertMembership({
          email: `${slug}@soc-ret.example`,
          mfaEnabled: true,
          name: `Owner ${slug}`,
          role: "owner",
          userId,
          workspaceId: wsId,
        });
        yield* auth.registerSession({ secondFactor: true, token: `${tokenPrefix}_p`, userId });
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: `${tokenPrefix}_o`,
          userId,
          workspaceId: wsId,
        });
        const personHeaders = Headers.fromInput({ authorization: `Bearer ${tokenPrefix}_p` });
        const ownerHeaders = Headers.fromInput({ authorization: `Bearer ${tokenPrefix}_o` });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: `Workspace ${slug}`,
            ownerId: userId,
            slug,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: personHeaders },
        );
        yield* runtime.control.drain;

        return ownerHeaders;
      });

    const ownerHeaders = yield* createWs(workspaceId, {
      slug: "soc-ret-1",
      tokenPrefix: "tok_sr1",
      userId: ownerId,
    });
    const otherOwnerHeaders = yield* createWs(otherWorkspaceId, {
      slug: "soc-ret-2",
      tokenPrefix: "tok_sr2",
      userId: otherOwnerId,
    });
    const sysHeaders = yield* auth.internalSystemHeaders("social-retention-test");

    const seedSocialAccount = (input: {
      readonly displayName: string;
      readonly externalAccountId: string;
      readonly handle: string;
      readonly headers: Headers.Headers;
      readonly loginKind: SocialLoginKind | null;
      readonly platform: SocialPlatform;
      readonly socialAccountId: SocialAccountId;
      readonly workspaceId: WorkspaceId;
    }) =>
      Effect.gen(function* () {
        const expiresAt = DateTime.makeUnsafe(Date.UTC(2026, 11, 30, 0, 0, 0));
        yield* vault.storeSocialCredential({
          accountRefId: input.socialAccountId,
          credentials: {
            accessToken: Redacted.make(`tok_${input.socialAccountId}`),
            externalAccountId: input.externalAccountId,
            handle: input.handle,
          },
          expiresAtMs: DateTime.toEpochMillis(expiresAt),
          platform: input.platform,
          refreshToken: null,
          scopes: "default",
          workspaceId: input.workspaceId,
          xAnalyticsOptIn: false,
        });
        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: input.displayName,
            externalAccountId: input.externalAccountId,
            handle: input.handle,
            loginKind: input.loginKind,
            platform: input.platform,
            socialAccountId: input.socialAccountId,
            tokenExpiresAt: expiresAt,
            vaultRef: `vault:${input.workspaceId}:${input.socialAccountId}`,
            workspaceId: input.workspaceId,
          }),
          { headers: input.headers },
        );
        yield* runtime.control.drain;
      });

    return {
      auth,
      dispatcher,
      drain: runtime.control.drain,
      opStore,
      otherOwnerHeaders,
      otherWorkspaceId,
      ownerHeaders,
      peal,
      seedSocialAccount,
      sharedLayer,
      socialAccounts,
      sysHeaders,
      vault,
      workspaceId,
    };
  });

describe("Domain social account scrubbing on disconnect", () => {
  it.effect(
    "scrubs disconnected Facebook, Instagram, Threads, YouTube, LinkedIn, TikTok, and X accounts while keeping active, paused, needs-reconnect, and other-workspace accounts untouched",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeSocialRetentionHarness();

          const disconnectedSpecs: readonly {
            readonly displayName: string;
            readonly externalAccountId: string;
            readonly handle: string;
            readonly id: SocialAccountId;
            readonly loginKind: SocialLoginKind | null;
            readonly platform: SocialPlatform;
          }[] = [
            {
              displayName: "Northstar Secret FB Page",
              externalAccountId: "fb_page_1001",
              handle: "@northstarfb",
              id: SocialAccountId.make("sa_disc_fb"),
              loginKind: "facebookLogin",
              platform: "facebook",
            },
            {
              displayName: "Northstar Secret IG",
              externalAccountId: "ig_user_2002",
              handle: "@northstarig",
              id: SocialAccountId.make("sa_disc_ig"),
              loginKind: "instagramLogin",
              platform: "instagram",
            },
            {
              displayName: "Northstar Secret Threads",
              externalAccountId: "th_user_3003",
              handle: "@northstarthreads",
              id: SocialAccountId.make("sa_disc_threads"),
              loginKind: null,
              platform: "threads",
            },
            {
              displayName: "Northstar Secret YouTube",
              externalAccountId: "UC_secret_yt_4004",
              handle: "@northstaryt",
              id: SocialAccountId.make("sa_disc_yt"),
              loginKind: null,
              platform: "youtube",
            },
            {
              displayName: "Alex Rivera LinkedIn",
              externalAccountId: "urn:li:person:secret5005",
              handle: "alex-rivera",
              id: SocialAccountId.make("sa_disc_li"),
              loginKind: "linkedinProfile",
              platform: "linkedin",
            },
            {
              displayName: "Northstar TikTok",
              externalAccountId: "tt_open_6006",
              handle: "@northstartt",
              id: SocialAccountId.make("sa_disc_tt"),
              loginKind: null,
              platform: "tiktok",
            },
            {
              displayName: "Northstar X",
              externalAccountId: "x_user_7007",
              handle: "@northstarx",
              id: SocialAccountId.make("sa_disc_x"),
              loginKind: null,
              platform: "x",
            },
          ];

          for (const spec of disconnectedSpecs) {
            yield* harness.seedSocialAccount({
              displayName: spec.displayName,
              externalAccountId: spec.externalAccountId,
              handle: spec.handle,
              headers: harness.ownerHeaders,
              loginKind: spec.loginKind,
              platform: spec.platform,
              socialAccountId: spec.id,
              workspaceId: harness.workspaceId,
            });
          }

          // Emit intermediate token refresh + needs-reconnect events on Facebook before disconnect
          yield* harness.peal.RefreshSocialAccountToken(
            new RefreshSocialAccountToken({
              socialAccountId: SocialAccountId.make("sa_disc_fb"),
              tokenExpiresAt: DateTime.makeUnsafe(Date.UTC(2027, 0, 15, 0, 0, 0)),
              vaultRef: `vault:${harness.workspaceId}:sa_disc_fb`,
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.sysHeaders },
          );
          yield* harness.peal.MarkNeedsReconnect(
            new MarkNeedsReconnect({
              reason: "Meta revoked access for @northstarfb",
              socialAccountId: SocialAccountId.make("sa_disc_fb"),
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.sysHeaders },
          );

          // Active, paused, needsReconnect, and other-workspace accounts must stay untouched
          const activeKeep = SocialAccountId.make("sa_keep_active");
          const pausedKeep = SocialAccountId.make("sa_keep_paused");
          const reconnectKeep = SocialAccountId.make("sa_keep_reconnect");
          const otherWsKeep = SocialAccountId.make("sa_keep_other_ws");

          yield* harness.seedSocialAccount({
            displayName: "Active Bluesky",
            externalAccountId: "did:plc:keepactive",
            handle: "@active.bsky.social",
            headers: harness.ownerHeaders,
            loginKind: null,
            platform: "bluesky",
            socialAccountId: activeKeep,
            workspaceId: harness.workspaceId,
          });
          yield* harness.seedSocialAccount({
            displayName: "Paused Instagram",
            externalAccountId: "ig_keep_paused",
            handle: "@pausedig",
            headers: harness.ownerHeaders,
            loginKind: "instagramLogin",
            platform: "instagram",
            socialAccountId: pausedKeep,
            workspaceId: harness.workspaceId,
          });
          yield* harness.peal.PauseSocialAccount(
            new PauseSocialAccount({
              socialAccountId: pausedKeep,
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.sysHeaders },
          );
          yield* harness.seedSocialAccount({
            displayName: "Needs Reconnect YouTube",
            externalAccountId: "UC_keep_reconnect",
            handle: "@reconnectyt",
            headers: harness.ownerHeaders,
            loginKind: null,
            platform: "youtube",
            socialAccountId: reconnectKeep,
            workspaceId: harness.workspaceId,
          });
          yield* harness.peal.MarkNeedsReconnect(
            new MarkNeedsReconnect({
              reason: "Token expired",
              socialAccountId: reconnectKeep,
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.sysHeaders },
          );
          yield* harness.seedSocialAccount({
            displayName: "Other Workspace Threads",
            externalAccountId: "th_other_ws",
            handle: "@otherthreads",
            headers: harness.otherOwnerHeaders,
            loginKind: null,
            platform: "threads",
            socialAccountId: otherWsKeep,
            workspaceId: harness.otherWorkspaceId,
          });
          yield* harness.drain;

          // Record sync marks for active, absent, and empty-id candidates to prove the live
          // aggregate state guard never scrubs non-disconnected or missing accounts.
          for (const key of [
            `SocialAccount/${activeKeep}`,
            `SocialAccount/${pausedKeep}`,
            `SocialAccount/${reconnectKeep}`,
            "SocialAccount/sa_absent_candidate",
            "SocialAccount/",
          ]) {
            yield* harness.opStore.applyAtVersion(
              { key, version: 1, workspaceId: harness.workspaceId },
              Effect.void,
            );
          }

          // Disconnect all 7 target accounts
          for (const spec of disconnectedSpecs) {
            yield* harness.peal.DisconnectSocialAccount(
              new DisconnectSocialAccount({
                socialAccountId: spec.id,
                workspaceId: harness.workspaceId,
              }),
              { headers: harness.ownerHeaders },
            );
          }
          yield* harness.drain;

          const dispatchesBeforeScrub = (yield* harness.dispatcher.getDispatches()).length;

          // Hourly retention sweep scrubs all 7 disconnected social accounts
          const summary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          expect(summary.disconnectedSocialAccountsScrubbed).toBe(disconnectedSpecs.length);
          // Rewriting history must never re-fire webhooks
          expect((yield* harness.dispatcher.getDispatches()).length).toBe(dispatchesBeforeScrub);

          for (const spec of disconnectedSpecs) {
            const state = yield* harness.socialAccounts.get(spec.id);
            expect(state._tag).toBe("Connected");
            if (state._tag === "Connected") {
              expect(state.status).toBe("disconnected");
              expect(state.displayName).toBe(scrubbedSocialDisplayName);
              expect(state.handle).toBe(scrubbedSocialHandle);
              expect(state.externalAccountId).toBe(scrubbedSocialExternalAccountId);
              expect(state.vaultRef).toBeNull();
              expect(state.tokenExpiresAt).toBeNull();
            }
          }

          // Active, paused, needs-reconnect, and other-workspace accounts stay 100% untouched
          const connections = yield* harness.peal.WorkspaceConnections.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          for (const spec of disconnectedSpecs) {
            expect(connections?.connections[spec.id]).toBeUndefined();
          }
          expect(connections?.connections[activeKeep]?.displayName).toBe("Active Bluesky");
          expect(connections?.connections[activeKeep]?.handle).toBe("@active.bsky.social");
          expect(connections?.connections[pausedKeep]?.displayName).toBe("Paused Instagram");
          expect(connections?.connections[pausedKeep]?.paused).toBe(true);
          expect(connections?.connections[reconnectKeep]?.displayName).toBe(
            "Needs Reconnect YouTube",
          );
          expect(connections?.connections[reconnectKeep]?.status).toBe("needsReconnect");

          const activeState = yield* harness.socialAccounts.get(activeKeep);
          expect(activeState._tag).toBe("Connected");
          if (activeState._tag === "Connected") {
            expect(activeState.displayName).toBe("Active Bluesky");
            expect(activeState.handle).toBe("@active.bsky.social");
            expect(activeState.externalAccountId).toBe("did:plc:keepactive");
          }

          const otherConnections = yield* harness.peal.WorkspaceConnections.get(
            harness.otherWorkspaceId,
            {
              headers: harness.otherOwnerHeaders,
            },
          );
          expect(otherConnections?.connections[otherWsKeep]?.displayName).toBe(
            "Other Workspace Threads",
          );

          // Second hourly sweep is a zero-change idempotent no-op
          const summary2 = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;
          expect(summary2.disconnectedSocialAccountsScrubbed).toBe(0);
        }),
      ),
  );

  it.effect(
    "isolates a failing SocialAccount rewrite so sibling disconnected accounts still scrub and returns 0 when SocialAccount service is absent",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeSocialRetentionHarness();

          const badId = SocialAccountId.make("sa_scrub_bad");
          const goodId = SocialAccountId.make("sa_scrub_good");

          yield* harness.seedSocialAccount({
            displayName: "Bad Account",
            externalAccountId: "ext_bad_1",
            handle: "@bad",
            headers: harness.ownerHeaders,
            loginKind: "facebookLogin",
            platform: "facebook",
            socialAccountId: badId,
            workspaceId: harness.workspaceId,
          });
          yield* harness.seedSocialAccount({
            displayName: "Good Account",
            externalAccountId: "ext_good_1",
            handle: "@good",
            headers: harness.ownerHeaders,
            loginKind: null,
            platform: "threads",
            socialAccountId: goodId,
            workspaceId: harness.workspaceId,
          });

          for (const socialAccountId of [badId, goodId]) {
            yield* harness.peal.DisconnectSocialAccount(
              new DisconnectSocialAccount({ socialAccountId, workspaceId: harness.workspaceId }),
              { headers: harness.ownerHeaders },
            );
          }
          yield* harness.drain;

          const failingLayer = Layer.merge(
            harness.sharedLayer,
            Layer.succeed(SocialAccount, {
              ...harness.socialAccounts,
              rewrite: (target, rewrite, options) => {
                const id = Schema.is(Schema.String)(target) ? target : target.id;
                if (id === badId) {
                  return Effect.die(new Error("Simulated SocialAccount rewrite crash"));
                }

                return harness.socialAccounts.rewrite(target, rewrite, options);
              },
            }),
          );

          const sweep1 = yield* pruneDomainSocialDataOnce.pipe(Effect.provide(failingLayer));
          yield* harness.drain;
          expect(sweep1).toEqual({ disconnectedSocialAccountsScrubbed: 1, ok: false });

          // Next healthy sweep picks up badId and finishes cleanly
          const sweep2 = yield* pruneDomainSocialDataOnce.pipe(Effect.provide(harness.sharedLayer));
          yield* harness.drain;
          expect(sweep2).toEqual({ disconnectedSocialAccountsScrubbed: 1, ok: true });

          // Without SocialAccount service in context, gracefully returns 0
          const noService = yield* pruneDomainSocialDataOnce.pipe(
            Effect.provide(OperationalStoreMemory),
          );
          expect(noService).toEqual({ disconnectedSocialAccountsScrubbed: 0, ok: true });
        }),
      ),
  );
});
