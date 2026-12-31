import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreateWorkspace,
  DisconnectSocialAccount,
  PealApi,
} from "@peal/domain";
import { SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import {
  PlatformStore,
  PlatformStoreMemory,
  makePostgresPlatformStore,
} from "../src/db/PlatformStore.ts";
import { syncDomainCommandPayload } from "../src/http/DomainSync.ts";
import { revokeBlueskySession } from "../src/http/oauth/tokenRevocation.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttp } from "../src/outbound/PublicHttp.ts";
import type { PublicHttpShape } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import {
  ErasureNotifierLive,
  PostHogService,
  PostHogServiceMemory,
} from "../src/telemetry/PostHogService.ts";
import { eraseWorkspaceCascade } from "../src/workers/ErasureWorker.ts";

interface RecordedOutboundCall {
  readonly auth: string | undefined;
  readonly body: string;
  readonly method: string;
  readonly url: string;
}

const makeRecordingPublicHttp = (
  handler: (call: RecordedOutboundCall) => { readonly body: string; readonly status: number },
) => {
  const calls: RecordedOutboundCall[] = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const body =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
      const headersRecord: Record<string, string> = {};
      for (const [key, value] of Object.entries(request.headers)) {
        headersRecord[key.toLowerCase()] = value;
      }
      const call: RecordedOutboundCall = {
        auth: headersRecord["authorization"],
        body,
        method: request.method,
        url: request.url,
      };
      calls.push(call);
      const reply = handler(call);

      return HttpClientResponse.fromWeb(
        request,
        new Response(reply.body, {
          headers: { "content-type": "application/json" },
          status: reply.status,
        }),
      );
    }),
  );
  const publicHttp: PublicHttpShape = {
    client,
    clientWithPolicy: () => client,
    execute: (request) => client.execute(request),
    executeWithPolicy: (request) => client.execute(request),
  };

  return { calls, publicHttp };
};

const makeSqlConnectionError = (message: string) =>
  new SqlError.SqlError({
    reason: new SqlError.ConnectionError({
      cause: new Error(message),
      message,
    }),
  });

const DAY_MS = 24 * 60 * 60 * 1000;

describe("Workspace erasure PostHog cleanup, upstream OAuth/Bluesky revocations, and X Ads 90-day retention", () => {
  it.effect(
    "erases workspaceId and solo-workspace members in PostHog while preserving multi-workspace members",
    () =>
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const posthog = yield* PostHogService;

        const targetWs = "ws_ph_erase_target";
        const otherWs = "ws_ph_keep_other";
        const soloUser = "usr_ph_solo";
        const sharedUser = "usr_ph_shared";

        yield* store.upsertMembership({
          email: "solo@northstar.example",
          mfaEnabled: false,
          name: "Solo Member",
          role: "editor",
          userId: soloUser,
          workspaceId: targetWs,
        });
        yield* store.upsertMembership({
          email: "shared@northstar.example",
          mfaEnabled: true,
          name: "Shared Owner",
          role: "owner",
          userId: sharedUser,
          workspaceId: targetWs,
        });
        yield* store.upsertMembership({
          email: "shared@northstar.example",
          mfaEnabled: true,
          name: "Shared Owner",
          role: "owner",
          userId: sharedUser,
          workspaceId: otherWs,
        });

        const summary = yield* eraseWorkspaceCascade({
          actorUserId: sharedUser,
          workspaceId: targetWs,
        });

        expect(summary.posthogPurged).toBe(true);
        expect(summary.erasedMembers).toBe(1);

        const erasures = yield* posthog.getErasures;
        expect(erasures).toContain(targetWs);
        expect(erasures).toContain(soloUser);
        expect(erasures).not.toContain(sharedUser);

        // Late-arriving members during Step 6: solo late member is erased, shared late member is preserved,
        // and a false return from the late PostHog call keeps posthogPurged=false and does not increment erasedMembers.
        const lateWs = "ws_ph_late_target";
        let erasePass = 0;
        const latePosthog: PostHogService["Service"] = {
          ...posthog,
          erasePersons: (ids) =>
            Effect.gen(function* () {
              erasePass += 1;
              if (erasePass === 1) {
                yield* store
                  .upsertMembership({
                    email: "late-solo@northstar.example",
                    mfaEnabled: false,
                    name: "Late Solo",
                    role: "editor",
                    userId: "usr_late_solo",
                    workspaceId: lateWs,
                  })
                  .pipe(Effect.orDie);
                yield* store
                  .upsertMembership({
                    email: "late-shared@northstar.example",
                    mfaEnabled: false,
                    name: "Late Shared",
                    role: "editor",
                    userId: sharedUser,
                    workspaceId: lateWs,
                  })
                  .pipe(Effect.orDie);

                return yield* posthog.erasePersons(ids);
              }

              return false;
            }),
        };
        const lateFalseSummary = yield* eraseWorkspaceCascade({ workspaceId: lateWs }).pipe(
          Effect.provideService(PostHogService, latePosthog),
        );
        expect(lateFalseSummary.posthogPurged).toBe(false);
        expect(lateFalseSummary.erasedMembers).toBe(0);

        const lateOkWs = "ws_ph_late_ok";
        let okPass = 0;
        const lateOkPosthog: PostHogService["Service"] = {
          ...posthog,
          erasePersons: (ids) =>
            Effect.gen(function* () {
              okPass += 1;
              if (okPass === 1) {
                yield* store
                  .upsertMembership({
                    email: "late-ok@northstar.example",
                    mfaEnabled: false,
                    name: "Late OK",
                    role: "editor",
                    userId: "usr_late_ok",
                    workspaceId: lateOkWs,
                  })
                  .pipe(Effect.orDie);
              }

              return yield* posthog.erasePersons(ids);
            }),
        };
        const lateOkSummary = yield* eraseWorkspaceCascade({ workspaceId: lateOkWs }).pipe(
          Effect.provideService(PostHogService, lateOkPosthog),
        );
        expect(lateOkSummary.posthogPurged).toBe(true);
        expect(lateOkSummary.erasedMembers).toBe(1);
        const erasuresAfterLate = yield* posthog.getErasures;
        expect(erasuresAfterLate).toContain("usr_late_ok");
        expect(erasuresAfterLate).not.toContain(sharedUser);
      }).pipe(Effect.provide([OperationalStoreMemory, PlatformStoreMemory, PostHogServiceMemory])),
  );

  it.effect(
    "revokes Google/YouTube, TikTok Organic, X Organic (BYO X), Bluesky, Google Ads, and exclusive TikTok Ads tokens on workspace erasure while sparing shared TikTok Ads tokens",
    () =>
      Effect.gen(function* () {
        const { calls, publicHttp } = makeRecordingPublicHttp((call) =>
          new URL(call.url).hostname === "business-api.tiktok.com"
            ? { body: JSON.stringify({ code: 0 }), status: 200 }
            : { body: "{}", status: 200 },
        );

        const configLayer = ServerConfigTest({
          tiktokAdsAppId: Option.some("tt_ads_app_1"),
          tiktokAdsAppSecret: Option.some(Redacted.make("tt_ads_secret_1")),
          tiktokClientKey: Option.some("tt_org_key_1"),
          tiktokClientSecret: Option.some(Redacted.make("tt_org_secret_1")),
          xClientId: Option.some("x_peal_client_1"),
          xClientSecret: Option.some(Redacted.make("x_peal_secret_1")),
        });
        const baseLayer = Layer.mergeAll(
          configLayer,
          OperationalStoreMemory,
          PlatformStoreMemory,
          PostHogServiceMemory,
          Layer.succeed(PublicHttp, publicHttp),
        );
        const fullLayer = Layer.mergeAll(baseLayer, TokenVaultLive.pipe(Layer.provide(baseLayer)));

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;

          const targetWs = "ws_revoke_erase_1";
          const otherWs = "ws_revoke_keep_2";

          yield* vault.storeByoXAppCredentials({
            clientId: "x_byo_client_erase",
            clientSecret: Redacted.make("x_byo_secret_erase"),
            workspaceId: targetWs,
          });
          yield* vault.storeSocialCredential({
            accountRefId: "soc_yt_erase",
            credentials: {
              accessToken: Redacted.make("yt_access_tok"),
              externalAccountId: "yt_ext_1",
              handle: "@northstar_yt",
            },
            expiresAtMs: null,
            platform: "youtube",
            refreshToken: Redacted.make("yt_refresh_tok"),
            scopes: "youtube.upload",
            workspaceId: targetWs,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeSocialCredential({
            accountRefId: "soc_tt_erase",
            credentials: {
              accessToken: Redacted.make("tt_org_access_tok"),
              externalAccountId: "tt_ext_1",
              handle: "@northstar_tt",
            },
            expiresAtMs: null,
            platform: "tiktok",
            refreshToken: null,
            scopes: "video.publish",
            workspaceId: targetWs,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeSocialCredential({
            accountRefId: "soc_x_erase",
            credentials: {
              accessToken: Redacted.make("x_access_tok"),
              externalAccountId: "x_ext_1",
              handle: "@northstar_x",
            },
            expiresAtMs: null,
            oauthClientId: "x_byo_client_erase",
            platform: "x",
            refreshToken: Redacted.make("x_refresh_tok"),
            scopes: "tweet.write",
            workspaceId: targetWs,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeSocialCredential({
            accountRefId: "soc_x_peal_erase",
            credentials: {
              accessToken: Redacted.make("x_peal_access_tok"),
              externalAccountId: "x_ext_2",
              handle: "@northstar_x2",
            },
            expiresAtMs: null,
            oauthClientId: "x_peal_client_1",
            platform: "x",
            refreshToken: Redacted.make("x_peal_refresh_tok"),
            scopes: "tweet.write",
            workspaceId: targetWs,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeSocialCredential({
            accountRefId: "soc_bsky_erase",
            credentials: {
              accessToken: Redacted.make("bsky_access_jwt"),
              externalAccountId: "did:plc:northstar123",
              handle: "northstar.bsky.social",
              serviceUrl: "https://pds.northstar.example",
            },
            expiresAtMs: null,
            platform: "bluesky",
            refreshToken: Redacted.make("bsky_refresh_jwt_erase"),
            scopes: "atproto",
            workspaceId: targetWs,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeAdCredential({
            accountRefId: "ad_gads_erase",
            credentials: {
              accessToken: Redacted.make("gads_access_tok"),
              externalAccountId: "1234567890",
            },
            expiresAtMs: null,
            network: "google",
            refreshToken: Redacted.make("gads_refresh_tok"),
            workspaceId: targetWs,
          });
          yield* vault.storeAdCredential({
            accountRefId: "ad_gads_access_only",
            credentials: {
              accessToken: Redacted.make("gads_access_only_tok"),
              externalAccountId: "1234567891",
            },
            expiresAtMs: null,
            network: "google",
            refreshToken: null,
            workspaceId: targetWs,
          });
          // Two TikTok ad accounts in the erasing workspace sharing one exclusive token -> revoke ONCE
          yield* vault.storeAdCredential({
            accountRefId: "ad_tt_exclusive_1",
            credentials: {
              accessToken: Redacted.make("tt_ads_exclusive_tok"),
              externalAccountId: "70001",
            },
            expiresAtMs: null,
            network: "tiktok",
            refreshToken: null,
            workspaceId: targetWs,
          });
          yield* vault.storeAdCredential({
            accountRefId: "ad_tt_exclusive_2",
            credentials: {
              accessToken: Redacted.make("tt_ads_exclusive_tok"),
              externalAccountId: "70002",
            },
            expiresAtMs: null,
            network: "tiktok",
            refreshToken: null,
            workspaceId: targetWs,
          });
          // Shared TikTok ad token also present in otherWs -> MUST NOT be revoked
          yield* vault.storeAdCredential({
            accountRefId: "ad_tt_shared_target",
            credentials: {
              accessToken: Redacted.make("tt_ads_shared_tok"),
              externalAccountId: "80001",
            },
            expiresAtMs: null,
            network: "tiktok",
            refreshToken: null,
            workspaceId: targetWs,
          });
          yield* vault.storeAdCredential({
            accountRefId: "ad_tt_shared_other",
            credentials: {
              accessToken: Redacted.make("tt_ads_shared_tok"),
              externalAccountId: "80002",
            },
            expiresAtMs: null,
            network: "tiktok",
            refreshToken: null,
            workspaceId: otherWs,
          });

          yield* eraseWorkspaceCascade({ workspaceId: targetWs });

          // Local rows deleted for targetWs, preserved for otherWs
          const targetTokensAfter = yield* store.listWorkspaceTokens(targetWs);
          const otherTokensAfter = yield* store.listWorkspaceTokens(otherWs);
          expect(targetTokensAfter).toEqual([]);
          expect(otherTokensAfter).toHaveLength(1);

          // Verify all expected upstream revocation calls fired
          const googleRevokes = calls.filter(
            (call) => call.url === "https://oauth2.googleapis.com/revoke",
          );
          expect(googleRevokes.map((call) => call.body).toSorted()).toEqual([
            "token=gads_access_only_tok",
            "token=gads_refresh_tok",
            "token=yt_refresh_tok",
          ]);

          const ttOrgRevokes = calls.filter(
            (call) => call.url === "https://open.tiktokapis.com/v2/oauth/revoke/",
          );
          expect(ttOrgRevokes).toHaveLength(1);
          expect(ttOrgRevokes[0]?.body).toContain("token=tt_org_access_tok");

          const xRevokes = calls.filter((call) => call.url === "https://api.x.com/2/oauth2/revoke");
          expect(xRevokes).toHaveLength(2);
          const xByoCall = xRevokes.find((call) => call.body.includes("token=x_refresh_tok"));
          const xPealCall = xRevokes.find((call) => call.body.includes("token=x_peal_refresh_tok"));
          expect(xByoCall?.auth).toBe(
            `Basic ${Buffer.from("x_byo_client_erase:x_byo_secret_erase").toString("base64")}`,
          );
          expect(xPealCall?.auth).toBe(
            `Basic ${Buffer.from("x_peal_client_1:x_peal_secret_1").toString("base64")}`,
          );

          const bskyRevokes = calls.filter(
            (call) =>
              call.url === "https://pds.northstar.example/xrpc/com.atproto.server.deleteSession",
          );
          expect(bskyRevokes).toHaveLength(1);
          expect(bskyRevokes[0]?.method).toBe("POST");
          expect(bskyRevokes[0]?.auth).toBe("Bearer bsky_refresh_jwt_erase");

          const ttAdsRevokes = calls.filter(
            (call) =>
              call.url === "https://business-api.tiktok.com/open_api/v1.3/oauth2/revoke_token/",
          );
          expect(ttAdsRevokes).toHaveLength(1);
          expect(ttAdsRevokes[0]?.body).toContain("tt_ads_exclusive_tok");
          expect(ttAdsRevokes[0]?.body).not.toContain("tt_ads_shared_tok");
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect(
    "completes workspace erasure even when upstream revocation returns 500 or a stored token cannot be decrypted",
    () =>
      Effect.gen(function* () {
        const { publicHttp } = makeRecordingPublicHttp(() => ({
          body: "upstream fail",
          status: 500,
        }));
        const baseLayer = Layer.mergeAll(
          ServerConfigTest(),
          OperationalStoreMemory,
          PlatformStoreMemory,
          PostHogServiceMemory,
          Layer.succeed(PublicHttp, publicHttp),
        );
        const fullLayer = Layer.mergeAll(baseLayer, TokenVaultLive.pipe(Layer.provide(baseLayer)));

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const targetWs = "ws_revoke_fault_tolerant";

          yield* vault.storeSocialCredential({
            accountRefId: "soc_yt_500",
            credentials: {
              accessToken: Redacted.make("yt_tok_500"),
              externalAccountId: "yt_500",
              handle: "@yt_500",
            },
            expiresAtMs: null,
            platform: "youtube",
            refreshToken: Redacted.make("yt_refresh_500"),
            scopes: "youtube.upload",
            workspaceId: targetWs,
            xAnalyticsOptIn: false,
          });
          // Corrupt ciphertext row that cannot be decrypted
          yield* store.saveEncryptedToken({
            accessTokenCiphertext: "v1:corrupted",
            accountKind: "social",
            accountRefId: "soc_bsky_corrupt",
            expiresAtMs: null,
            externalAccountId: "did:plc:corrupt",
            handle: "corrupt.bsky.social",
            loginCustomerId: null,
            platform: "bluesky",
            refreshTokenCiphertext: "v1:corrupted",
            scopes: "atproto",
            serviceUrl: "https://bsky.social",
            workspaceId: targetWs,
            xAnalyticsOptIn: false,
          });

          const summary = yield* eraseWorkspaceCascade({ workspaceId: targetWs });
          const remainingTokens = yield* store.listWorkspaceTokens(targetWs);
          expect(summary.purgedTables).toBe(27);
          expect(remainingTokens).toEqual([]);
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect(
    "revokeBlueskySession calls deleteSession on safe HTTPS PDS URLs, blocks unsafe URLs, and runs on DisconnectSocialAccount",
    () =>
      Effect.gen(function* () {
        const { calls, publicHttp } = makeRecordingPublicHttp(() => ({ body: "", status: 200 }));

        // 1. Default PDS origin
        const defaultOutcome = yield* revokeBlueskySession({
          publicHttp,
          refreshToken: Redacted.make("bsky_ref_default"),
        });
        expect(defaultOutcome).toBe("revoked");
        expect(calls.at(-1)?.url).toBe("https://bsky.social/xrpc/com.atproto.server.deleteSession");
        expect(calls.at(-1)?.auth).toBe("Bearer bsky_ref_default");

        // 2. Custom PDS URL strips path and trailing slash
        const customOutcome = yield* revokeBlueskySession({
          publicHttp,
          refreshToken: Redacted.make("bsky_ref_custom"),
          serviceUrl: "https://pds.northstar.example/custom/path/",
        });
        expect(customOutcome).toBe("revoked");
        expect(calls.at(-1)?.url).toBe(
          "https://pds.northstar.example/xrpc/com.atproto.server.deleteSession",
        );

        // 3. Unsafe http:// and loopback serviceUrl fail safely without making an outbound call
        const callsBeforeUnsafe = calls.length;
        const httpOutcome = yield* revokeBlueskySession({
          publicHttp,
          refreshToken: Redacted.make("bsky_ref_unsafe"),
          serviceUrl: "http://pds.northstar.example",
        });
        const loopbackOutcome = yield* revokeBlueskySession({
          publicHttp,
          refreshToken: Redacted.make("bsky_ref_loopback"),
          serviceUrl: "https://127.0.0.1",
        });
        expect(httpOutcome).toBe("failed");
        expect(loopbackOutcome).toBe("failed");
        expect(calls).toHaveLength(callsBeforeUnsafe);

        // 4. Null refreshToken returns "unconfigured"
        const unconfigured = yield* revokeBlueskySession({
          publicHttp,
          refreshToken: null,
        });
        expect(unconfigured).toBe("unconfigured");

        // 5. DomainSync DisconnectSocialAccount invokes com.atproto.server.deleteSession
        const payments = makePaymentProviderMemory();
        const dispatcher = makePublishDispatcherMemory();
        const executor = makeAdExecutorMemory();
        const runtime = makePealRuntimeInMemory();
        const coreInfra = Layer.mergeAll(
          AuthServiceMemory,
          OperationalStoreMemory,
          MailerMemory,
          MediaStorageMemory,
          PostHogServiceMemory,
          Layer.succeed(PublicHttp, publicHttp),
          ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
            strictDomainSync: true,
          }),
        );
        const infra = Layer.mergeAll(coreInfra, TokenVaultLive.pipe(Layer.provide(coreInfra)));
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          payments.layer,
          dispatcher.layer,
          executor.layer,
        ).pipe(Layer.provide(infra));
        const fullLayer = Layer.mergeAll(
          infra,
          externals,
          runtime.layer.pipe(Layer.provide(externals)),
        );

        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;

          const workspaceId = WorkspaceId.make("ws_bsky_disconnect");
          const ownerId = UserId.make("usr_bsky_owner");
          const socialAccountId = SocialAccountId.make("soc_bsky_disc_1");

          yield* auth.registerSession({ secondFactor: true, token: "tok_bsky_p", userId: ownerId });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "tok_bsky_o",
            userId: ownerId,
            workspaceId,
          });
          yield* store.upsertMembership({
            email: "owner@northstar.example",
            mfaEnabled: true,
            name: "Owner",
            role: "owner",
            userId: ownerId,
            workspaceId,
          });

          const personHeaders = Headers.fromInput({ authorization: "Bearer tok_bsky_p" });
          const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_bsky_o" });

          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Bluesky Disconnect WS",
              ownerId,
              slug: "bsky-disconnect",
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers: personHeaders },
          );
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "Northstar Bluesky",
              externalAccountId: "did:plc:disc123",
              handle: "northstar.bsky.social",
              loginKind: null,
              platform: "bluesky",
              socialAccountId,
              tokenExpiresAt: null,
              vaultRef: "vault/bsky_disc_1",
              workspaceId,
            }),
            { headers: ownerHeaders },
          );
          yield* vault.storeSocialCredential({
            accountRefId: socialAccountId,
            credentials: {
              accessToken: Redacted.make("bsky_disc_access"),
              externalAccountId: "did:plc:disc123",
              handle: "northstar.bsky.social",
              serviceUrl: "https://pds.disconnect.example",
            },
            expiresAtMs: null,
            platform: "bluesky",
            refreshToken: Redacted.make("bsky_disc_refresh"),
            scopes: "atproto",
            workspaceId,
            xAnalyticsOptIn: false,
          });

          const disconnectCmd = new DisconnectSocialAccount({
            socialAccountId,
            workspaceId,
          });
          yield* peal.DisconnectSocialAccount(disconnectCmd, { headers: ownerHeaders });
          yield* syncDomainCommandPayload({
            commandName: "DisconnectSocialAccount",
            payload: { socialAccountId, workspaceId },
            version: 2,
          });

          const tokenAfterDisconnect = yield* store.getEncryptedToken(socialAccountId);
          expect(tokenAfterDisconnect).toBeNull();
          const discCall = calls.find(
            (call) =>
              call.url === "https://pds.disconnect.example/xrpc/com.atproto.server.deleteSession",
          );
          expect(discCall).toBeDefined();
          expect(discCall?.method).toBe("POST");
          expect(discCall?.auth).toBe("Bearer bsky_disc_refresh");
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect(
    "preserves X Ads paid_ad snapshots for 90 days while pruning X organic_post and YouTube snapshots at 27 days (Memory + Postgres SQL)",
    () =>
      Effect.gen(function* () {
        const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);
        const daysAgoIso = (days: number) =>
          DateTime.formatIso(DateTime.makeUnsafe(nowMs - days * DAY_MS));

        // 1. PlatformStoreMemory behavior
        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const platform = yield* PlatformStore;
          const wsId = "ws_x_ads_retention";

          yield* store.saveEncryptedToken({
            accessTokenCiphertext: "v1:tok_x_ad",
            accountKind: "ad",
            accountRefId: "ad_x_1",
            expiresAtMs: null,
            externalAccountId: "18ce54d4x5t",
            handle: "Northstar X Ads",
            loginCustomerId: null,
            platform: "x",
            refreshTokenCiphertext: null,
            scopes: "ads.read,ads.write",
            serviceUrl: null,
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          yield* store.saveEncryptedToken({
            accessTokenCiphertext: "v1:tok_x_org",
            accountKind: "social",
            accountRefId: "soc_x_1",
            expiresAtMs: null,
            externalAccountId: "x_org_1",
            handle: "@northstar",
            loginCustomerId: null,
            platform: "x",
            refreshTokenCiphertext: null,
            scopes: "tweet.read",
            serviceUrl: null,
            workspaceId: wsId,
            xAnalyticsOptIn: true,
          });
          yield* store.saveEncryptedToken({
            accessTokenCiphertext: "v1:tok_yt_org",
            accountKind: "social",
            accountRefId: "soc_yt_1",
            expiresAtMs: null,
            externalAccountId: "yt_org_1",
            handle: "@northstar_yt",
            loginCustomerId: null,
            platform: "youtube",
            refreshTokenCiphertext: null,
            scopes: "youtube.readonly",
            serviceUrl: null,
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });

          yield* platform.recordAnalyticsSnapshots(wsId, [
            {
              adAccountId: "ad_x_1",
              connectionId: null,
              entityKey: "x_ad_45d",
              payloadJson: JSON.stringify({ spendCents: 1200 }),
              platformOrNetwork: "x",
              scope: "paid_ad",
              syncedAt: daysAgoIso(45),
            },
            {
              adAccountId: "ad_x_1",
              connectionId: null,
              entityKey: "x_ad_95d",
              payloadJson: JSON.stringify({ spendCents: 3400 }),
              platformOrNetwork: "x",
              scope: "paid_ad",
              syncedAt: daysAgoIso(95),
            },
            {
              adAccountId: null,
              connectionId: "soc_x_1",
              entityKey: "x_org_45d",
              payloadJson: JSON.stringify({ likes: 5 }),
              platformOrNetwork: "x",
              scope: "organic_post",
              syncedAt: daysAgoIso(45),
            },
            {
              adAccountId: null,
              connectionId: "soc_yt_1",
              entityKey: "yt_org_28d",
              payloadJson: JSON.stringify({ views: 100 }),
              platformOrNetwork: "youtube",
              scope: "organic_post",
              syncedAt: daysAgoIso(28),
            },
            {
              adAccountId: null,
              connectionId: "soc_yt_1",
              entityKey: "yt_org_26d",
              payloadJson: JSON.stringify({ views: 90 }),
              platformOrNetwork: "youtube",
              scope: "organic_post",
              syncedAt: daysAgoIso(26),
            },
          ]);

          const pruned = yield* platform.pruneAnalyticsSnapshots(nowMs);
          expect(pruned).toBe(3);

          const remainingPaid = yield* platform.listAnalyticsSnapshots({
            limit: 50,
            scope: "paid_ad",
            workspaceId: wsId,
          });
          expect(remainingPaid.items.map((item) => item.entityKey)).toEqual(["x_ad_45d"]);

          const remainingOrganic = yield* platform.listAnalyticsSnapshots({
            limit: 50,
            scope: "organic_post",
            workspaceId: wsId,
          });
          expect(remainingOrganic.items.map((item) => item.entityKey)).toEqual(["yt_org_26d"]);
        }).pipe(Effect.provide([OperationalStoreMemory, PlatformStoreMemory]));

        // 2. Postgres pruneAnalyticsSnapshots SQL scopes 27-day cutoff for 'x' to s.scope <> 'paid_ad'
        const executedSql: string[] = [];
        const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
        const record = (query: string) => {
          const normalized = query.replace(/\s+/gu, " ").trim();
          executedSql.push(normalized);
          if (normalized.includes("SELECT count(*)::int AS deleted_count")) {
            return Effect.succeed([{ deleted_count: 0 }]);
          }

          return Effect.succeed([]);
        };
        const connection: Connection = {
          execute: (query) => record(query),
          executeRaw: (query) => record(query),
          executeStream: () => Stream.fail(makeSqlConnectionError("Streaming unsupported")),
          executeUnprepared: (query) => record(query),
          executeValues: () => unsupported,
          executeValuesUnprepared: () => unsupported,
        };
        const sqlClient = yield* SqlClient.make({
          acquirer: Effect.succeed(connection),
          compiler: PgClient.makeCompiler(),
          driver: "pg",
          spanAttributes: [],
        }).pipe(Effect.provide(Reactivity.layer));
        const pgStore = yield* makePostgresPlatformStore(sqlClient);
        yield* pgStore.pruneAnalyticsSnapshots(nowMs);

        const pruneQuery = executedSql.find((query) =>
          query.includes("DELETE FROM peal_analytics_snapshots"),
        );
        expect(pruneQuery).toBeDefined();
        expect(pruneQuery).toContain("s.platform_or_network = 'x' AND s.scope <> 'paid_ad'");
        expect(pruneQuery).not.toContain("s.platform_or_network IN ('youtube', 'x')");
      }),
  );
});
