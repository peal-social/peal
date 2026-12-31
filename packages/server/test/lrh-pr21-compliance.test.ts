import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreateWorkspace,
  DisconnectSocialAccount,
  DisplayHandle,
  PealApi,
  RefreshSocialAccountProfile,
} from "@peal/domain";
import { SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { makeYouTubeAdapter } from "../src/adapters/social/YouTubeAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { deleteUnclaimedDeprovisionedUser } from "../src/auth/DirectoryErasure.ts";
import { PealBetterAuth, PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { makeTestServerConfig, ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { syncDomainCommandPayload } from "../src/http/DomainSync.ts";
import { resolveSocialProfiles } from "../src/http/oauth/profiles.ts";
import {
  revokeLinkedInCredentialTokens,
  revokeLinkedInCredentialTokensIfUnused,
  revokeLinkedInOAuthToken,
} from "../src/http/oauth/tokenRevocation.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import type { PublicHttpShape } from "../src/outbound/PublicHttp.ts";
import { PublicHttp } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { eraseWorkspaceCascade } from "../src/workers/ErasureWorker.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";
import {
  runScheduledJobRetentionOnce,
  SCIM_TOMBSTONE_RETENTION_MS,
} from "../src/workers/WorkerSupervisor.ts";
import { SessionWithoutMediaCheck } from "./media-harness.ts";
import { patch, scimWorkspace } from "./scim-harness.ts";
import { WriterFenceOpen } from "./support/postgres-writer.ts";

const makeRecordingPublicHttp = (
  handler: (
    url: string,
    method: string,
    bodyText: string,
    headers: Record<string, string>,
  ) => { readonly body: string; readonly status: number },
): PublicHttpShape => {
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      let bodyText = "";
      if (request.body._tag === "Uint8Array") {
        bodyText = new TextDecoder().decode(request.body.body);
      }
      const headersRecord: Record<string, string> = {};
      for (const [key, value] of Object.entries(request.headers)) {
        headersRecord[key.toLowerCase()] = value;
      }
      const response = handler(request.url, request.method, bodyText, headersRecord);

      return HttpClientResponse.fromWeb(
        request,
        new Response(response.body, {
          headers: { "content-type": "application/json" },
          status: response.status,
        }),
      );
    }),
  );

  return {
    client,
    clientWithPolicy: () => client,
    execute: (request) => client.execute(request),
    executeWithPolicy: (request) => client.execute(request),
  };
};

describe("PR 21 compliance: LinkedIn upstream revocation, SCIM deprovisioning & tombstone retention, YouTube 30-day metadata refresh", () => {
  describe("1. LinkedIn upstream OAuth revocation", () => {
    it.effect(
      "revokes LinkedIn profile and Company Page tokens using the matching app credentials and degrades safely on failure",
      () =>
        Effect.gen(function* () {
          const calls: Array<{
            readonly body: string;
            readonly contentType: string | undefined;
            readonly method: string;
            readonly url: string;
          }> = [];

          const publicHttp = makeRecordingPublicHttp((url, method, body, headers) => {
            calls.push({
              body,
              contentType: headers["content-type"],
              method,
              url,
            });
            return { body: "{}", status: 200 };
          });

          const config = makeTestServerConfig({
            linkedinClientId: Option.some("li_profile_client"),
            linkedinClientSecret: Option.some(Redacted.make("li_profile_secret")),
            linkedinPagesClientId: Option.some("li_pages_client"),
            linkedinPagesClientSecret: Option.some(Redacted.make("li_pages_secret")),
          });

          const profileOutcome = yield* revokeLinkedInOAuthToken({
            config,
            externalAccountId: "urn:li:person:synthetic123",
            publicHttp,
            scopes: "openid profile w_member_social",
            token: Redacted.make("li_profile_access_tok"),
          });
          expect(profileOutcome).toBe("revoked");

          const pageOutcome = yield* revokeLinkedInOAuthToken({
            config,
            externalAccountId: "urn:li:organization:987654",
            publicHttp,
            scopes: "rw_organization_admin r_organization_social w_organization_social",
            token: Redacted.make("li_page_refresh_tok"),
          });
          expect(pageOutcome).toBe("revoked");

          expect(calls).toHaveLength(2);
          expect(calls[0]?.method).toBe("POST");
          expect(calls[0]?.url).toBe("https://www.linkedin.com/oauth/v2/revoke");
          expect(calls[0]?.contentType).toContain("application/x-www-form-urlencoded");
          const profileParams = new URLSearchParams(calls[0]?.body ?? "");
          expect(profileParams.get("client_id")).toBe("li_profile_client");
          expect(profileParams.get("client_secret")).toBe("li_profile_secret");
          expect(profileParams.get("token")).toBe("li_profile_access_tok");

          const pageParams = new URLSearchParams(calls[1]?.body ?? "");
          expect(pageParams.get("client_id")).toBe("li_pages_client");
          expect(pageParams.get("client_secret")).toBe("li_pages_secret");
          expect(pageParams.get("token")).toBe("li_page_refresh_tok");

          // Revoking both refresh and access tokens issues two POSTs when distinct
          calls.length = 0;
          yield* revokeLinkedInCredentialTokens({
            accessToken: Redacted.make("li_page_access_tok"),
            config,
            externalAccountId: "urn:li:organization:987654",
            loginKind: "linkedinPage",
            publicHttp,
            refreshToken: Redacted.make("li_page_refresh_tok"),
            scopes: "rw_organization_admin w_organization_social",
          });
          expect(calls).toHaveLength(2);
          const revokedTokens = calls
            .map((call) => new URLSearchParams(call.body).get("token") ?? "")
            .toSorted((left, right) => left.localeCompare(right));
          expect(revokedTokens).toEqual(["li_page_access_tok", "li_page_refresh_tok"]);

          // Missing config degrades cleanly to "unconfigured"
          const unconfigured = yield* revokeLinkedInOAuthToken({
            config: makeTestServerConfig({}),
            externalAccountId: "urn:li:person:synthetic123",
            publicHttp,
            token: Redacted.make("li_tok"),
          });
          expect(unconfigured).toBe("unconfigured");

          // Upstream HTTP 500 degrades to "failed" without throwing
          const failingHttp = makeRecordingPublicHttp(() => ({
            body: "upstream error",
            status: 500,
          }));
          const failed = yield* revokeLinkedInOAuthToken({
            config,
            externalAccountId: "urn:li:person:synthetic123",
            publicHttp: failingHttp,
            token: Redacted.make("li_tok"),
          });
          expect(failed).toBe("failed");
        }),
    );

    it.effect(
      "DomainSync disconnect revokes LinkedIn profile & Company Page tokens upstream and never blocks disconnect on failure",
      () =>
        Effect.gen(function* () {
          const revokeCalls: Array<{ readonly body: string; readonly url: string }> = [];
          let shouldFailUpstream = false;

          const publicHttp = makeRecordingPublicHttp((url, _method, body) => {
            revokeCalls.push({ body, url });
            return shouldFailUpstream
              ? { body: "service unavailable", status: 503 }
              : { body: "{}", status: 200 };
          });

          const configLayer = ServerConfigTest({
            linkedinClientId: Option.some("li_prof_id"),
            linkedinClientSecret: Option.some(Redacted.make("li_prof_sec")),
            linkedinPagesClientId: Option.some("li_org_id"),
            linkedinPagesClientSecret: Option.some(Redacted.make("li_org_sec")),
          });
          const payments = makePaymentProviderMemory();
          const dispatcher = makePublishDispatcherMemory();
          const executor = makeAdExecutorMemory();
          const runtime = makePealRuntimeInMemory({ manual: true });

          const coreInfra = Layer.mergeAll(
            AuthServiceMemory,
            OperationalStoreMemory,
            MailerMemory,
            MediaStorageMemory,
            PostHogServiceMemory,
            Layer.succeed(PublicHttp, publicHttp),
            configLayer,
          );
          const vaultLayer = TokenVaultLive.pipe(Layer.provide(coreInfra));
          const betterAuthLayer = PealBetterAuthLive.pipe(Layer.provide(coreInfra), Layer.orDie);
          const infra = Layer.mergeAll(coreInfra, vaultLayer, betterAuthLayer);
          const externals = Layer.mergeAll(
            SessionWithoutMediaCheck,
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

            const wsId = WorkspaceId.make("ws_li_revoke_1");
            const ownerId = UserId.make("usr_li_owner");
            yield* auth.registerSession({
              email: "owner@northstar.example",
              role: "owner",
              secondFactor: true,
              token: "owner_li_tok",
              userId: ownerId,
              workspaceId: wsId,
            });
            const ownerHeaders = Headers.fromInput({ authorization: "Bearer owner_li_tok" });

            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "Northstar LinkedIn",
                ownerId,
                slug: "northstar-li",
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* runtime.control.drain;

            const profileAccId = SocialAccountId.make("sa_li_profile");
            const pageAccId = SocialAccountId.make("sa_li_page");
            const failingAccId = SocialAccountId.make("sa_li_fail");
            const expiresAt = DateTime.makeUnsafe(Date.now() + 30 * 86_400_000);

            for (const item of [
              {
                accessToken: "li_access_profile",
                displayName: "Ana Synthetic",
                externalAccountId: "urn:li:person:ana1",
                handle: "@ana",
                id: profileAccId,
                loginKind: "linkedinProfile" as const,
                refreshToken: null,
                scopes: "openid profile w_member_social",
              },
              {
                accessToken: "li_access_page",
                displayName: "Northstar Coffee",
                externalAccountId: "urn:li:organization:444",
                handle: "@northstar",
                id: pageAccId,
                loginKind: "linkedinPage" as const,
                refreshToken: "li_refresh_page",
                scopes: "rw_organization_admin r_organization_social w_organization_social",
              },
              {
                accessToken: "li_access_fail",
                displayName: "Failing Upstream",
                externalAccountId: "urn:li:person:fail1",
                handle: "@fail",
                id: failingAccId,
                loginKind: "linkedinProfile" as const,
                refreshToken: null,
                scopes: "openid profile w_member_social",
              },
            ]) {
              yield* vault.storeSocialCredential({
                accountRefId: item.id,
                credentials: {
                  accessToken: Redacted.make(item.accessToken),
                  externalAccountId: item.externalAccountId,
                  handle: item.handle,
                },
                expiresAtMs: DateTime.toEpochMillis(expiresAt),
                platform: "linkedin",
                refreshToken: item.refreshToken !== null ? Redacted.make(item.refreshToken) : null,
                scopes: item.scopes,
                workspaceId: wsId,
                xAnalyticsOptIn: false,
              });
              yield* peal.ConnectSocialAccount(
                new ConnectSocialAccount({
                  displayName: DisplayHandle.make(item.displayName),
                  externalAccountId: item.externalAccountId,
                  handle: DisplayHandle.make(item.handle),
                  loginKind: item.loginKind,
                  platform: "linkedin",
                  socialAccountId: item.id,
                  tokenExpiresAt: expiresAt,
                  vaultRef: `vault:${wsId}:${item.id}`,
                  workspaceId: wsId,
                }),
                { headers: ownerHeaders },
              );
            }
            yield* runtime.control.drain;

            // Disconnect personal profile
            const profReceipt = yield* peal.DisconnectSocialAccount(
              new DisconnectSocialAccount({ socialAccountId: profileAccId, workspaceId: wsId }),
              { headers: ownerHeaders },
            );
            yield* syncDomainCommandPayload({
              commandName: "DisconnectSocialAccount",
              payload: { socialAccountId: profileAccId, workspaceId: wsId },
              version: profReceipt.version,
            });

            const profileTokenAfter = yield* store.getEncryptedToken(profileAccId);
            expect(profileTokenAfter).toBeNull();
            expect(revokeCalls).toHaveLength(1);
            expect(revokeCalls[0]?.url).toBe("https://www.linkedin.com/oauth/v2/revoke");
            expect(new URLSearchParams(revokeCalls[0]?.body ?? "").get("client_id")).toBe(
              "li_prof_id",
            );
            expect(new URLSearchParams(revokeCalls[0]?.body ?? "").get("token")).toBe(
              "li_access_profile",
            );

            // Disconnect Company Page (revokes both refresh_token and access_token with Pages app creds)
            revokeCalls.length = 0;
            const pageReceipt = yield* peal.DisconnectSocialAccount(
              new DisconnectSocialAccount({ socialAccountId: pageAccId, workspaceId: wsId }),
              { headers: ownerHeaders },
            );
            yield* syncDomainCommandPayload({
              commandName: "DisconnectSocialAccount",
              payload: { socialAccountId: pageAccId, workspaceId: wsId },
              version: pageReceipt.version,
            });

            const pageTokenAfter = yield* store.getEncryptedToken(pageAccId);
            expect(pageTokenAfter).toBeNull();
            expect(revokeCalls).toHaveLength(2);
            expect(
              revokeCalls.every(
                (call) => new URLSearchParams(call.body).get("client_id") === "li_org_id",
              ),
            ).toBe(true);
            expect(
              revokeCalls
                .map((call) => new URLSearchParams(call.body).get("token") ?? "")
                .toSorted((left, right) => left.localeCompare(right)),
            ).toEqual(["li_access_page", "li_refresh_page"]);

            // Disconnect when upstream returns 503 must still succeed and delete local credential
            revokeCalls.length = 0;
            shouldFailUpstream = true;
            const failReceipt = yield* peal.DisconnectSocialAccount(
              new DisconnectSocialAccount({ socialAccountId: failingAccId, workspaceId: wsId }),
              { headers: ownerHeaders },
            );
            yield* syncDomainCommandPayload({
              commandName: "DisconnectSocialAccount",
              payload: { socialAccountId: failingAccId, workspaceId: wsId },
              version: failReceipt.version,
            });
            const failingTokenAfter = yield* store.getEncryptedToken(failingAccId);
            expect(failingTokenAfter).toBeNull();
            expect(revokeCalls).toHaveLength(1);

            // Workspace erasure also revokes remaining LinkedIn tokens upstream
            revokeCalls.length = 0;
            shouldFailUpstream = false;
            const eraseAccId = SocialAccountId.make("sa_li_erase");
            yield* vault.storeSocialCredential({
              accountRefId: eraseAccId,
              credentials: {
                accessToken: Redacted.make("li_erase_access"),
                externalAccountId: "urn:li:organization:777",
                handle: "@northstar-erase",
              },
              expiresAtMs: DateTime.toEpochMillis(expiresAt),
              platform: "linkedin",
              providerUserId: "urn:li:person:erase_only",
              refreshToken: Redacted.make("li_erase_refresh"),
              scopes: "rw_organization_admin w_organization_social",
              workspaceId: wsId,
              xAnalyticsOptIn: false,
            });
            yield* eraseWorkspaceCascade({ workspaceId: wsId });
            const erasedTokenAfter = yield* store.getEncryptedToken(eraseAccId);
            expect(erasedTokenAfter).toBeNull();
            expect(revokeCalls).toHaveLength(2);
            expect(
              revokeCalls
                .map((call) => new URLSearchParams(call.body).get("token") ?? "")
                .toSorted((left, right) => left.localeCompare(right)),
            ).toEqual(["li_erase_access", "li_erase_refresh"]);
            expect(
              revokeCalls.every(
                (call) => new URLSearchParams(call.body).get("client_id") === "li_org_id",
              ),
            ).toBe(true);
          }).pipe(Effect.provide(fullLayer), Effect.scoped);
        }),
    );

    it.effect(
      "skips upstream LinkedIn revocation while another connection still shares the same token or (loginKind, providerUserId) grant, and revokes once the last sibling disconnects",
      () =>
        Effect.gen(function* () {
          const revokeCalls: Array<{ readonly body: string; readonly url: string }> = [];
          const publicHttp = makeRecordingPublicHttp((url, _method, body) => {
            revokeCalls.push({ body, url });
            return { body: "{}", status: 200 };
          });

          const configLayer = ServerConfigTest({
            linkedinClientId: Option.some("li_prof_id"),
            linkedinClientSecret: Option.some(Redacted.make("li_prof_sec")),
            linkedinPagesClientId: Option.some("li_org_id"),
            linkedinPagesClientSecret: Option.some(Redacted.make("li_org_sec")),
          });
          const payments = makePaymentProviderMemory();
          const dispatcher = makePublishDispatcherMemory();
          const executor = makeAdExecutorMemory();
          const runtime = makePealRuntimeInMemory({ manual: true });

          const coreInfra = Layer.mergeAll(
            AuthServiceMemory,
            OperationalStoreMemory,
            MailerMemory,
            MediaStorageMemory,
            PostHogServiceMemory,
            Layer.succeed(PublicHttp, publicHttp),
            configLayer,
          );
          const vaultLayer = TokenVaultLive.pipe(Layer.provide(coreInfra));
          const betterAuthLayer = PealBetterAuthLive.pipe(Layer.provide(coreInfra), Layer.orDie);
          const infra = Layer.mergeAll(coreInfra, vaultLayer, betterAuthLayer);
          const externals = Layer.mergeAll(
            SessionWithoutMediaCheck,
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

            const wsA = WorkspaceId.make("ws_li_shared_a");
            const wsB = WorkspaceId.make("ws_li_shared_b");
            const ownerId = UserId.make("usr_li_shared_owner");
            const expiresAt = DateTime.makeUnsafe(Date.now() + 30 * 86_400_000);

            yield* auth.registerSession({
              email: "owner@northstar.example",
              role: "owner",
              secondFactor: true,
              token: "tok_ws_a",
              userId: ownerId,
              workspaceId: wsA,
            });
            yield* auth.registerSession({
              email: "owner@northstar.example",
              role: "owner",
              secondFactor: true,
              token: "tok_ws_b",
              userId: ownerId,
              workspaceId: wsB,
            });
            const headersA = Headers.fromInput({ authorization: "Bearer tok_ws_a" });
            const headersB = Headers.fromInput({ authorization: "Bearer tok_ws_b" });

            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "Northstar A",
                ownerId,
                slug: "northstar-shared-a",
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsA,
              }),
              { headers: headersA },
            );
            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "Northstar B",
                ownerId,
                slug: "northstar-shared-b",
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsB,
              }),
              { headers: headersB },
            );
            yield* runtime.control.drain;

            // Two Company Pages authorized by the same LinkedIn member (same pages OAuth grant)
            const page1Id = SocialAccountId.make("sa_li_shared_page1");
            const page2Id = SocialAccountId.make("sa_li_shared_page2");
            const pageBId = SocialAccountId.make("sa_li_shared_page_b");
            const sharedProviderUserId = "urn:li:person:shared_admin_42";

            for (const entry of [
              {
                accessToken: "li_shared_access_1",
                externalAccountId: "urn:li:organization:1001",
                handle: "@org-1001",
                headers: headersA,
                id: page1Id,
                refreshToken: "li_shared_refresh_1",
                workspaceId: wsA,
              },
              {
                accessToken: "li_shared_access_2",
                externalAccountId: "urn:li:organization:1002",
                handle: "@org-1002",
                headers: headersA,
                id: page2Id,
                refreshToken: "li_shared_refresh_2",
                workspaceId: wsA,
              },
              {
                accessToken: "li_shared_access_b",
                externalAccountId: "urn:li:organization:1003",
                handle: "@org-1003",
                headers: headersB,
                id: pageBId,
                refreshToken: "li_shared_refresh_b",
                workspaceId: wsB,
              },
            ]) {
              yield* vault.storeSocialCredential({
                accountRefId: entry.id,
                credentials: {
                  accessToken: Redacted.make(entry.accessToken),
                  externalAccountId: entry.externalAccountId,
                  handle: entry.handle,
                },
                expiresAtMs: DateTime.toEpochMillis(expiresAt),
                platform: "linkedin",
                providerUserId: sharedProviderUserId,
                refreshToken: Redacted.make(entry.refreshToken),
                scopes: "rw_organization_admin r_organization_social w_organization_social",
                workspaceId: entry.workspaceId,
                xAnalyticsOptIn: false,
              });
              yield* peal.ConnectSocialAccount(
                new ConnectSocialAccount({
                  displayName: DisplayHandle.make(entry.handle),
                  externalAccountId: entry.externalAccountId,
                  handle: DisplayHandle.make(entry.handle),
                  loginKind: "linkedinPage",
                  platform: "linkedin",
                  socialAccountId: entry.id,
                  tokenExpiresAt: expiresAt,
                  vaultRef: `vault:${entry.workspaceId}:${entry.id}`,
                  workspaceId: entry.workspaceId,
                }),
                { headers: entry.headers },
              );
            }
            yield* runtime.control.drain;

            // Disconnecting page 1 must delete local token but NOT revoke upstream while page 2 & page B exist
            const r1 = yield* peal.DisconnectSocialAccount(
              new DisconnectSocialAccount({ socialAccountId: page1Id, workspaceId: wsA }),
              { headers: headersA },
            );
            yield* syncDomainCommandPayload({
              commandName: "DisconnectSocialAccount",
              payload: { socialAccountId: page1Id, workspaceId: wsA },
              version: r1.version,
            });
            const page1TokenAfter = yield* store.getEncryptedToken(page1Id);
            expect(page1TokenAfter).toBeNull();
            expect(revokeCalls).toHaveLength(0);

            // Erasing workspace A must NOT revoke upstream while workspace B still holds a pages connection for the same member
            yield* eraseWorkspaceCascade({ workspaceId: wsA });
            const page2TokenAfter = yield* store.getEncryptedToken(page2Id);
            expect(page2TokenAfter).toBeNull();
            expect(revokeCalls).toHaveLength(0);

            // Disconnecting the final remaining sibling in workspace B DOES revoke upstream
            const rB = yield* peal.DisconnectSocialAccount(
              new DisconnectSocialAccount({ socialAccountId: pageBId, workspaceId: wsB }),
              { headers: headersB },
            );
            yield* syncDomainCommandPayload({
              commandName: "DisconnectSocialAccount",
              payload: { socialAccountId: pageBId, workspaceId: wsB },
              version: rB.version,
            });
            const pageBTokenAfter = yield* store.getEncryptedToken(pageBId);
            expect(pageBTokenAfter).toBeNull();
            expect(revokeCalls).toHaveLength(2);
            expect(
              revokeCalls
                .map((call) => new URLSearchParams(call.body).get("token") ?? "")
                .toSorted((left, right) => left.localeCompare(right)),
            ).toEqual(["li_shared_access_b", "li_shared_refresh_b"]);
          }).pipe(Effect.provide(fullLayer), Effect.scoped);
        }),
    );

    it.effect(
      "resolveSocialProfiles populates providerUserId for LinkedIn profiles and Company Pages, and legacy null-providerUserId or lookup-error cases fail closed",
      () =>
        Effect.gen(function* () {
          const publicHttp = makeRecordingPublicHttp((url) => {
            if (url.includes("/v2/userinfo")) {
              return {
                body: JSON.stringify({
                  name: "Sam Member",
                  sub: "member_abc_123",
                }),
                status: 200,
              };
            }
            if (url.includes("/rest/organizationAcls")) {
              return {
                body: JSON.stringify({
                  elements: [
                    {
                      organization: "urn:li:organization:555001",
                      role: "ADMINISTRATOR",
                      roleAssignee: "urn:li:person:admin_xyz_789",
                      state: "APPROVED",
                    },
                  ],
                }),
                status: 200,
              };
            }
            if (url.includes("/rest/organizations/555001")) {
              return {
                body: JSON.stringify({
                  localizedName: "Northstar Labs",
                  vanityName: "northstar-labs",
                }),
                status: 200,
              };
            }

            return { body: "{}", status: 200 };
          });

          const [profileResult] = yield* resolveSocialProfiles(
            publicHttp,
            "linkedin",
            "li_prof_tok",
            { access_token: "li_prof_tok" },
            "linkedinProfile",
          );
          expect(profileResult.externalAccountId).toBe("urn:li:person:member_abc_123");
          expect(profileResult.providerUserId).toBe("urn:li:person:member_abc_123");

          const [pageResult] = yield* resolveSocialProfiles(
            publicHttp,
            "linkedin",
            "li_page_tok",
            { access_token: "li_page_tok" },
            "linkedinPage",
          );
          expect(pageResult.externalAccountId).toBe("urn:li:organization:555001");
          expect(pageResult.providerUserId).toBe("urn:li:person:admin_xyz_789");

          // Legacy null-providerUserId profile and page rows fail closed when a sibling exists
          const revokeCalls: string[] = [];
          const revokeHttp = makeRecordingPublicHttp((url, _method, body) => {
            revokeCalls.push(`${url}?${body}`);
            return { body: "{}", status: 200 };
          });
          const config = makeTestServerConfig({
            linkedinClientId: Option.some("li_prof_id"),
            linkedinClientSecret: Option.some(Redacted.make("li_prof_sec")),
            linkedinPagesClientId: Option.some("li_org_id"),
            linkedinPagesClientSecret: Option.some(Redacted.make("li_org_sec")),
          });
          const infra = Layer.mergeAll(OperationalStoreMemory, ServerConfigTest({}));
          const vaultLayer = TokenVaultLive.pipe(Layer.provide(infra));

          yield* Effect.gen(function* () {
            const store = yield* OperationalStore;
            const vault = yield* TokenVault;

            // Legacy linkedinProfile rows without providerUserId still match on urn:li:person:... externalAccountId
            yield* vault.storeSocialCredential({
              accountRefId: "sa_li_legacy_prof_1",
              credentials: {
                accessToken: Redacted.make("tok_legacy_prof_1"),
                externalAccountId: "urn:li:person:legacy_same",
                handle: "@legacy",
              },
              expiresAtMs: Date.now() + 3600_000,
              platform: "linkedin",
              providerUserId: null,
              refreshToken: null,
              scopes: "openid profile w_member_social",
              workspaceId: "ws_legacy_1",
              xAnalyticsOptIn: false,
            });
            yield* vault.storeSocialCredential({
              accountRefId: "sa_li_legacy_prof_2",
              credentials: {
                accessToken: Redacted.make("tok_legacy_prof_2"),
                externalAccountId: "urn:li:person:legacy_same",
                handle: "@legacy",
              },
              expiresAtMs: Date.now() + 3600_000,
              platform: "linkedin",
              providerUserId: null,
              refreshToken: null,
              scopes: "openid profile w_member_social",
              workspaceId: "ws_legacy_2",
              xAnalyticsOptIn: false,
            });

            yield* revokeLinkedInCredentialTokensIfUnused({
              accessToken: Redacted.make("tok_legacy_prof_1"),
              config,
              excludeAccountRefId: "sa_li_legacy_prof_1",
              externalAccountId: "urn:li:person:legacy_same",
              loginKind: "linkedinProfile",
              providerUserId: null,
              publicHttp: revokeHttp,
              refreshToken: null,
              scopes: "openid profile w_member_social",
              store,
              vault,
              workspaceId: "ws_legacy_1",
            });
            expect(revokeCalls).toHaveLength(0);

            // Legacy linkedinPage rows without providerUserId fail closed while another page exists
            yield* vault.storeSocialCredential({
              accountRefId: "sa_li_legacy_page_1",
              credentials: {
                accessToken: Redacted.make("tok_legacy_page_1"),
                externalAccountId: "urn:li:organization:9001",
                handle: "@org9001",
              },
              expiresAtMs: Date.now() + 3600_000,
              platform: "linkedin",
              providerUserId: null,
              refreshToken: null,
              scopes: "rw_organization_admin w_organization_social",
              workspaceId: "ws_legacy_1",
              xAnalyticsOptIn: false,
            });
            yield* vault.storeSocialCredential({
              accountRefId: "sa_li_legacy_page_2",
              credentials: {
                accessToken: Redacted.make("tok_legacy_page_2"),
                externalAccountId: "urn:li:organization:9002",
                handle: "@org9002",
              },
              expiresAtMs: Date.now() + 3600_000,
              platform: "linkedin",
              providerUserId: null,
              refreshToken: null,
              scopes: "rw_organization_admin w_organization_social",
              workspaceId: "ws_legacy_1",
              xAnalyticsOptIn: false,
            });

            yield* revokeLinkedInCredentialTokensIfUnused({
              accessToken: Redacted.make("tok_legacy_page_1"),
              config,
              excludeAccountRefId: "sa_li_legacy_page_1",
              externalAccountId: "urn:li:organization:9001",
              loginKind: "linkedinPage",
              providerUserId: null,
              publicHttp: revokeHttp,
              refreshToken: null,
              scopes: "rw_organization_admin w_organization_social",
              store,
              vault,
              workspaceId: "ws_legacy_1",
            });
            expect(revokeCalls).toHaveLength(0);
          }).pipe(Effect.provide([infra, vaultLayer]));
        }),
    );
  });

  describe("2. SCIM deprovisioning unclaimed-user cleanup & tombstone 90-day retention", () => {
    it.live(
      "deletes unclaimed SCIM user, scimSubject, and tombstone on DELETE /Users/:id while preserving claimed, soft-deactivated, multi-workspace, and account-linked users",
      () =>
        Effect.gen(function* () {
          const workspace = yield* scimWorkspace(undefined);
          const { app, create, domain, findUser, issueToken, owner, verifyDomain } = workspace;

          const { claimedUserId, deactivatedUserId } = yield* Effect.promise(async () => {
            await verifyDomain();
            const token = await issueToken();

            // A) Unclaimed user with externalId -> DELETE removes user, scimSubject, and tombstone immediately
            const unclaimed = await create(`unclaimed@${domain}`, {
              extra: {
                externalId: "emp-unclaimed-1",
              },
              token,
            });
            expect(await findUser(`unclaimed@${domain}`)).not.toBeNull();
            expect(
              (await app.scim(`/Users/${unclaimed.scimId}`, { method: "DELETE", token })).status,
            ).toBe(204);
            expect(await findUser(`unclaimed@${domain}`)).toBeNull();
            expect(
              await app.adapter.count({
                model: "scimSubject",
                where: [{ field: "userId", value: unclaimed.userId }],
              }),
            ).toBe(0);
            expect(
              await app.adapter.count({
                model: "scimIdentityTombstone",
                where: [{ field: "userId", value: unclaimed.userId }],
              }),
            ).toBe(0);

            // B) Claimed user (emailVerified = true) -> DELETE preserves user and tombstone
            const claimed = await create(`claimed@${domain}`, {
              extra: {
                externalId: "emp-claimed-1",
              },
              token,
            });
            await app.openVerificationMail(`claimed@${domain}`, app.newBrowser());
            expect(
              (await app.scim(`/Users/${claimed.scimId}`, { method: "DELETE", token })).status,
            ).toBe(204);
            expect(await findUser(`claimed@${domain}`)).not.toBeNull();
            expect(
              await app.adapter.count({
                model: "scimIdentityTombstone",
                where: [{ field: "userId", value: claimed.userId }],
              }),
            ).toBe(1);

            // C) Unverified user with another workspace membership -> preserved on DELETE
            const multiWs = await create(`multiws@${domain}`, {
              extra: {
                externalId: "emp-multiws-1",
              },
              token,
            });
            await app.saveMembership({
              email: `multiws@${domain}`,
              mfaEnabled: false,
              name: "Multi Workspace",
              role: "editor",
              userId: multiWs.userId,
              workspaceId: "ws_other_tenant",
            });
            expect(
              (await app.scim(`/Users/${multiWs.scimId}`, { method: "DELETE", token })).status,
            ).toBe(204);
            expect(await findUser(`multiws@${domain}`)).not.toBeNull();

            // D) Unverified user with an account sign-in method -> preserved on DELETE
            const withAccount = await create(`withacct@${domain}`, {
              extra: {
                externalId: "emp-withacct-1",
              },
              token,
            });
            await app.adapter.create({
              data: {
                accountId: withAccount.userId,
                createdAt: new Date(),
                providerId: "credential",
                updatedAt: new Date(),
                userId: withAccount.userId,
              },
              model: "account",
            });
            expect(
              (await app.scim(`/Users/${withAccount.scimId}`, { method: "DELETE", token })).status,
            ).toBe(204);
            expect(await findUser(`withacct@${domain}`)).not.toBeNull();

            // E) Soft deactivation (PATCH active=false) on unclaimed user -> preserves user & scimSubject for reactivation
            const deactivated = await create(`softoff@${domain}`, { token });
            const offPatch = patch({ op: "replace", path: "active", value: false });
            const onPatch = patch({ op: "replace", path: "active", value: true });
            expect(
              (
                await app.scim(`/Users/${deactivated.scimId}`, {
                  body: offPatch,
                  method: "PATCH",
                  token,
                })
              ).status,
            ).toBe(200);
            expect(await findUser(`softoff@${domain}`)).not.toBeNull();
            expect(
              await app.adapter.count({
                model: "scimSubject",
                where: [{ field: "userId", value: deactivated.userId }],
              }),
            ).toBe(1);
            // Reactivating works cleanly
            expect(
              (
                await app.scim(`/Users/${deactivated.scimId}`, {
                  body: onPatch,
                  method: "PATCH",
                  token,
                })
              ).status,
            ).toBe(200);
            expect(await app.membershipOf(owner.workspaceId, deactivated.userId)).not.toBeNull();

            return { claimedUserId: claimed.userId, deactivatedUserId: deactivated.userId };
          });

          // Direct helper returns false while a scimUser row still exists or for a verified user
          const keptResult = yield* deleteUnclaimedDeprovisionedUser(
            app.adapter,
            app.store,
            deactivatedUserId,
          );
          expect(keptResult).toBe(false);
          const claimedKeptResult = yield* deleteUnclaimedDeprovisionedUser(
            app.adapter,
            app.store,
            claimedUserId,
          );
          expect(claimedKeptResult).toBe(false);
        }).pipe(Effect.scoped),
    );

    it.live(
      "runScheduledJobRetentionOnce prunes scimIdentityTombstone rows older than 90 days and preserves newer ones",
      () =>
        Effect.gen(function* () {
          const workspace = yield* scimWorkspace(undefined);
          const { app, create, domain, issueToken, owner, verifyDomain } = workspace;

          const nowMs = yield* Clock.currentTimeMillis;

          yield* Effect.promise(async () => {
            await verifyDomain();
            const token = await issueToken();

            // Create two claimed users and delete both so both produce tombstones
            const oldLeft = await create(`old-left@${domain}`, {
              extra: {
                externalId: "emp-old-91d",
              },
              token,
            });
            const recentLeft = await create(`recent-left@${domain}`, {
              extra: {
                externalId: "emp-recent-10d",
              },
              token,
            });
            await app.openVerificationMail(`old-left@${domain}`, app.newBrowser());
            await app.openVerificationMail(`recent-left@${domain}`, app.newBrowser());
            expect(
              (await app.scim(`/Users/${oldLeft.scimId}`, { method: "DELETE", token })).status,
            ).toBe(204);
            expect(
              (await app.scim(`/Users/${recentLeft.scimId}`, { method: "DELETE", token })).status,
            ).toBe(204);

            // Age the first tombstone to 91 days ago; keep the second at 10 days ago
            await app.adapter.updateMany({
              model: "scimIdentityTombstone",
              update: { deletedAt: new Date(nowMs - SCIM_TOMBSTONE_RETENTION_MS - 86_400_000) },
              where: [{ field: "userId", value: oldLeft.userId }],
            });
            await app.adapter.updateMany({
              model: "scimIdentityTombstone",
              update: { deletedAt: new Date(nowMs - 10 * 86_400_000) },
              where: [{ field: "userId", value: recentLeft.userId }],
            });

            expect(
              await app.adapter.count({
                model: "scimIdentityTombstone",
                where: [{ field: "provisioningDomainId", value: owner.workspaceId }],
              }),
            ).toBe(2);
          });

          const retention = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, app.store),
            Effect.provideService(PealBetterAuth, app.betterAuth),
          );
          expect(retention.scimTombstonesPruned).toBe(1);

          yield* Effect.promise(async () => {
            const remaining = await app.adapter.findMany<{ readonly externalId?: string }>({
              model: "scimIdentityTombstone",
              where: [{ field: "provisioningDomainId", value: owner.workspaceId }],
            });
            expect(remaining).toHaveLength(1);
            expect(remaining[0]?.externalId).toBe("emp-recent-10d");
          });

          // Legacy unclaimed deprovisioned user whose tombstone aged past 90d is cleaned up before tombstone pruning
          const legacyEmail = `legacy-unclaimed@${domain}`;
          let legacyTombstoneId = "";
          yield* Effect.promise(async () => {
            const legacyUser = await app.adapter.create<{ readonly id: string }>({
              data: {
                createdAt: new Date(nowMs - SCIM_TOMBSTONE_RETENTION_MS - 10 * 86_400_000),
                email: legacyEmail,
                emailVerified: false,
                name: "Legacy Unclaimed",
                updatedAt: new Date(nowMs - SCIM_TOMBSTONE_RETENTION_MS - 10 * 86_400_000),
              },
              model: "user",
            });
            const createdTombstone = await app.adapter.create<{ readonly id: string }>({
              data: {
                deletedAt: new Date(nowMs - SCIM_TOMBSTONE_RETENTION_MS - 86_400_000),
                emailNormalized: legacyEmail.toLowerCase(),
                externalId: "emp-legacy-91d",
                provisioningDomainId: owner.workspaceId,
                userId: legacyUser.id,
              },
              model: "scimIdentityTombstone",
            });
            legacyTombstoneId = createdTombstone.id;
          });

          const legacyRetention = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, app.store),
            Effect.provideService(PealBetterAuth, app.betterAuth),
          );
          expect(legacyRetention.scimTombstonesPruned).toBe(1);

          yield* Effect.promise(async () => {
            expect(
              await app.adapter.findOne({
                model: "user",
                where: [{ field: "email", value: legacyEmail }],
              }),
            ).toBeNull();
            expect(
              await app.adapter.count({
                model: "scimIdentityTombstone",
                where: [{ field: "id", value: legacyTombstoneId }],
              }),
            ).toBe(0);
          });

          // Without PealBetterAuth or SqlClient, retention degrades gracefully with 0 pruned
          const memoryOnly = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, app.store),
          );
          expect(memoryOnly.scimTombstonesPruned).toBe(0);

          // With SqlClient fallback (no PealBetterAuth): skips DELETE when table is absent, prunes when present
          let tablePresent = false;
          let deleteQueries = 0;
          const execute = (sqlText: string) =>
            Effect.sync(() => {
              if (sqlText.includes("to_regclass")) {
                return [{ name: tablePresent ? '"scimIdentityTombstone"' : null }];
              }
              if (sqlText.includes('DELETE FROM "scimIdentityTombstone"')) {
                deleteQueries += 1;
                return [{ id: "tomb_1" }, { id: "tomb_2" }];
              }
              return [];
            });
          const unsupported = Effect.fail(
            new SqlError.SqlError({
              reason: new SqlError.ConnectionError({
                cause: new Error("unsupported"),
                message: "unsupported",
              }),
            }),
          );
          const fakeConnection: Connection = {
            execute,
            executeRaw: execute,
            executeStream: () => Stream.empty,
            executeUnprepared: execute,
            executeValues: () => unsupported,
            executeValuesUnprepared: () => unsupported,
          };
          const fakeSql = yield* SqlClient.make({
            acquirer: Effect.succeed(fakeConnection),
            compiler: PgClient.makeCompiler(),
            driver: "pg",
            spanAttributes: [],
          }).pipe(Effect.provide(Reactivity.layer));

          const absentTableSummary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, app.store),
            Effect.provideService(SqlClient.SqlClient, fakeSql),
            Effect.provide(WriterFenceOpen),
          );
          expect(absentTableSummary.scimTombstonesPruned).toBe(0);
          expect(deleteQueries).toBe(0);

          tablePresent = true;
          const presentTableSummary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provideService(OperationalStore, app.store),
            Effect.provideService(SqlClient.SqlClient, fakeSql),
            Effect.provide(WriterFenceOpen),
          );
          expect(presentTableSummary.scimTombstonesPruned).toBe(2);
          expect(deleteQueries).toBe(1);
        }).pipe(Effect.scoped),
    );
  });

  describe("3. YouTube 30-day channel metadata refresh", () => {
    it.effect(
      "YouTubeAdapter requests part=snippet,contentDetails and reports updated channel title & handle even with zero videos",
      () =>
        Effect.gen(function* () {
          const requestedUrls: string[] = [];
          const httpClient = HttpClient.make((request) =>
            Effect.sync(() => {
              requestedUrls.push(request.url);
              if (request.url.includes("/youtube/v3/channels")) {
                return HttpClientResponse.fromWeb(
                  request,
                  new Response(
                    JSON.stringify({
                      items: [
                        {
                          contentDetails: { relatedPlaylists: { uploads: "" } },
                          id: "UCnorthstar123",
                          snippet: {
                            customUrl: "@NorthstarStudioNew",
                            title: "Northstar Studio (Rebranded)",
                          },
                        },
                      ],
                    }),
                    { headers: { "content-type": "application/json" }, status: 200 },
                  ),
                );
              }
              return HttpClientResponse.fromWeb(
                request,
                new Response(JSON.stringify({ items: [] }), {
                  headers: { "content-type": "application/json" },
                  status: 200,
                }),
              );
            }),
          );

          const adapter = makeYouTubeAdapter(httpClient);
          const refreshed: Array<{ readonly displayName: string; readonly handle: string }> = [];
          const posts = yield* adapter.fetchNativePosts(
            {
              accessToken: Redacted.make("yt_access_tok"),
              externalAccountId: "UCnorthstar123",
              handle: "@OldHandle",
            },
            20,
            {
              onProfileRefreshed: (profile) => {
                refreshed.push(profile);
              },
            },
          );

          expect(posts).toEqual([]);
          expect(requestedUrls).toHaveLength(1);
          const channelUrl = new URL(requestedUrls[0] ?? "https://example.invalid");
          const parts = channelUrl.searchParams.getAll("part").flatMap((part) => part.split(","));
          expect(parts).toContain("snippet");
          expect(parts).toContain("contentDetails");
          expect(refreshed).toEqual([
            {
              displayName: "Northstar Studio (Rebranded)",
              handle: "@NorthstarStudioNew",
            },
          ]);
        }),
    );

    it.effect(
      "MetricsSyncWorker refreshes YouTube displayName and handle in both TokenVault and WorkspaceConnections, and enforces system-only access on RefreshSocialAccountProfile",
      () =>
        Effect.gen(function* () {
          let currentTitle = "Northstar Coffee Rebranded";
          let currentCustomUrl = "@northstar_new";

          const publicHttp = makeRecordingPublicHttp((url) => {
            if (url.includes("/youtube/v3/channels")) {
              return {
                body: JSON.stringify({
                  items: [
                    {
                      contentDetails: { relatedPlaylists: { uploads: "UU_uploads_1" } },
                      id: "UCnorthstar456",
                      snippet: {
                        customUrl: currentCustomUrl,
                        title: currentTitle,
                      },
                    },
                  ],
                }),
                status: 200,
              };
            }
            if (url.includes("/youtube/v3/playlistItems")) {
              return {
                body: JSON.stringify({
                  items: [{ contentDetails: { videoId: "vid_sync_1" } }],
                }),
                status: 200,
              };
            }
            if (url.includes("/youtube/v3/videos")) {
              return {
                body: JSON.stringify({
                  items: [
                    {
                      id: "vid_sync_1",
                      snippet: { publishedAt: "2026-12-20T10:00:00Z" },
                      statistics: { commentCount: "4", likeCount: "42", viewCount: "1200" },
                    },
                  ],
                }),
                status: 200,
              };
            }
            return { body: "{}", status: 200 };
          });

          const payments = makePaymentProviderMemory();
          const dispatcher = makePublishDispatcherMemory();
          const executor = makeAdExecutorMemory();
          const runtime = makePealRuntimeInMemory({ manual: true });

          const coreInfra = Layer.mergeAll(
            AuthServiceMemory,
            OperationalStoreMemory,
            PlatformStoreMemory,
            MailerMemory,
            MediaStorageMemory,
            PostHogServiceMemory,
            Layer.succeed(HttpClient.HttpClient, publicHttp.client),
            Layer.succeed(PublicHttp, publicHttp),
            ServerConfigTest({}),
          );
          const vaultLayer = TokenVaultLive.pipe(Layer.provide(coreInfra));
          const socialRegistryLayer = SocialAdapterRegistryLive.pipe(Layer.provide(coreInfra));
          const adRegistryLayer = AdAdapterRegistryLive.pipe(Layer.provide(coreInfra));
          const infra = Layer.mergeAll(coreInfra, vaultLayer, socialRegistryLayer, adRegistryLayer);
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
            const vault = yield* TokenVault;

            const wsId = WorkspaceId.make("ws_yt_refresh_1");
            const ownerId = UserId.make("usr_yt_owner");
            const accId = SocialAccountId.make("sa_yt_channel_1");

            yield* auth.registerSession({
              email: "owner@northstar.example",
              role: "owner",
              secondFactor: true,
              token: "yt_owner_tok",
              userId: ownerId,
              workspaceId: wsId,
            });
            const ownerHeaders = Headers.fromInput({ authorization: "Bearer yt_owner_tok" });

            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "Northstar YouTube",
                ownerId,
                slug: "northstar-yt",
                timeZone: TimeZone.make("UTC"),
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* runtime.control.drain;

            const expiresAt = DateTime.makeUnsafe(Date.now() + 3600_000);
            yield* vault.storeSocialCredential({
              accountRefId: accId,
              credentials: {
                accessToken: Redacted.make("yt_access_1"),
                externalAccountId: "UCnorthstar456",
                handle: "@northstar_old",
              },
              expiresAtMs: DateTime.toEpochMillis(expiresAt),
              platform: "youtube",
              refreshToken: Redacted.make("yt_refresh_1"),
              scopes: "https://www.googleapis.com/auth/youtube.readonly",
              workspaceId: wsId,
              xAnalyticsOptIn: false,
            });

            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: DisplayHandle.make("Northstar Coffee Old"),
                externalAccountId: "UCnorthstar456",
                handle: DisplayHandle.make("@northstar_old"),
                loginKind: null,
                platform: "youtube",
                socialAccountId: accId,
                tokenExpiresAt: expiresAt,
                vaultRef: `vault:${wsId}:${accId}`,
                workspaceId: wsId,
              }),
              { headers: ownerHeaders },
            );
            yield* runtime.control.drain;

            // Non-system human owner cannot invoke internal RefreshSocialAccountProfile directly
            const humanAttempt = yield* peal
              .RefreshSocialAccountProfile(
                new RefreshSocialAccountProfile({
                  displayName: DisplayHandle.make("Spoofed"),
                  handle: DisplayHandle.make("@spoofed"),
                  socialAccountId: accId,
                  workspaceId: wsId,
                }),
                { headers: ownerHeaders },
              )
              .pipe(Effect.result);
            expect(Result.isFailure(humanAttempt)).toBe(true);

            // MetricsSyncWorker sweep refreshes both TokenVault.handle and WorkspaceConnections view
            const summary = yield* syncWorkspaceMetricsOnce({
              parts: ["platforms"],
              workspaceId: wsId,
            });
            yield* runtime.control.drain;
            expect(summary.organicPostsSynced).toBe(1);

            const updatedVault = yield* vault.getSocialCredential(accId, { workspaceId: wsId });
            expect(updatedVault.credentials.handle).toBe("@northstar_new");

            const viewAfter = yield* peal.WorkspaceConnections.get(wsId, {
              headers: ownerHeaders,
            });
            expect(viewAfter?.connections[accId]?.displayName).toBe("Northstar Coffee Rebranded");
            expect(viewAfter?.connections[accId]?.handle).toBe("@northstar_new");
            expect(viewAfter?.connections[accId]?.status).toBe("active");

            // Second sweep with unchanged metadata stays consistent and idempotent
            yield* syncWorkspaceMetricsOnce({
              parts: ["platforms"],
              workspaceId: wsId,
            });
            yield* runtime.control.drain;
            const viewStable = yield* peal.WorkspaceConnections.get(wsId, {
              headers: ownerHeaders,
            });
            expect(viewStable?.connections[accId]?.displayName).toBe("Northstar Coffee Rebranded");
            expect(viewStable?.connections[accId]?.handle).toBe("@northstar_new");

            // Removing customUrl upstream falls back to @channelId cleanly
            currentTitle = "Northstar Coffee Minimal";
            currentCustomUrl = "";
            yield* syncWorkspaceMetricsOnce({
              parts: ["platforms"],
              workspaceId: wsId,
            });
            yield* runtime.control.drain;
            const vaultFallback = yield* vault.getSocialCredential(accId, { workspaceId: wsId });
            expect(vaultFallback.credentials.handle).toBe("@UCnorthstar456");
            const viewFallback = yield* peal.WorkspaceConnections.get(wsId, {
              headers: ownerHeaders,
            });
            expect(viewFallback?.connections[accId]?.displayName).toBe("Northstar Coffee Minimal");
            expect(viewFallback?.connections[accId]?.handle).toBe("@UCnorthstar456");
          }).pipe(Effect.provide(fullLayer), Effect.scoped);
        }),
    );
  });
});
