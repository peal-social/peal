import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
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
import { SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { AuthService } from "../src/auth/AuthService.ts";
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";
import { readUntil } from "./support/domain-rows.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { buildPostgresRuntime } from "./support/postgres-runtime.ts";

const workspaceId = WorkspaceId.make("ws_social_scrub_pg");

const systemHeaders = Effect.flatMap(AuthService, (auth) =>
  auth.internalSystemHeaders("social-scrub-postgres-test"),
);

const findLeakingRows = (terms: readonly string[]) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const rows = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ key: Schema.String, object: Schema.String }),
      execute: () => sql`
        SELECT object, key
        FROM alchemy_domain_objects
        WHERE ${sql.or(terms.map((term) => sql`value LIKE ${`%${term}%`}`))}
      `,
    })(undefined);

    return rows;
  });

describe.skipIf(postgresUrl.length === 0)(
  "scrubbing disconnected social accounts on PostgreSQL",
  () => {
    it.live(
      "rewrites historical SocialAccountConnected and lifecycle rows in alchemy_domain_objects (aggregate + WorkspaceConnectionsViewV1) while leaving active and paused accounts untouched",
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const runtime = buildPostgresRuntime(databaseUrl);

          const discFb = SocialAccountId.make("sa_pg_disc_fb");
          const discYt = SocialAccountId.make("sa_pg_disc_yt");
          const activeIg = SocialAccountId.make("sa_pg_keep_ig");
          const pausedLi = SocialAccountId.make("sa_pg_keep_li");
          const expiresAt = DateTime.makeUnsafe("2026-12-30T00:00:00Z");

          const leakingTerms = [
            "Northstar Secret FB Page",
            "@northstarfbsecret",
            "fb_page_secret_9911",
            "Meta revoked @northstarfbsecret",
            "Northstar Secret YT Channel",
            "@northstarytsecret",
            "UC_secret_yt_9922",
          ] as const;

          yield* Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const sql = yield* SqlClient;
            const socialAccounts = yield* SocialAccount;
            const headers = yield* systemHeaders;

            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "Northstar Secret FB Page",
                externalAccountId: "fb_page_secret_9911",
                handle: "@northstarfbsecret",
                loginKind: "facebookLogin",
                platform: "facebook",
                socialAccountId: discFb,
                tokenExpiresAt: expiresAt,
                vaultRef: `vault:${workspaceId}:${discFb}`,
                workspaceId,
              }),
              { headers },
            );
            yield* peal.RefreshSocialAccountToken(
              new RefreshSocialAccountToken({
                socialAccountId: discFb,
                tokenExpiresAt: DateTime.makeUnsafe("2027-01-10T00:00:00Z"),
                vaultRef: `vault:${workspaceId}:${discFb}`,
                workspaceId,
              }),
              { headers },
            );
            yield* peal.MarkNeedsReconnect(
              new MarkNeedsReconnect({
                reason: "Meta revoked @northstarfbsecret",
                socialAccountId: discFb,
                workspaceId,
              }),
              { headers },
            );
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "Northstar Secret YT Channel",
                externalAccountId: "UC_secret_yt_9922",
                handle: "@northstarytsecret",
                loginKind: null,
                platform: "youtube",
                socialAccountId: discYt,
                tokenExpiresAt: expiresAt,
                vaultRef: `vault:${workspaceId}:${discYt}`,
                workspaceId,
              }),
              { headers },
            );
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "Active Instagram Keep",
                externalAccountId: "ig_keep_3344",
                handle: "@activeigkeep",
                loginKind: "instagramLogin",
                platform: "instagram",
                socialAccountId: activeIg,
                tokenExpiresAt: expiresAt,
                vaultRef: `vault:${workspaceId}:${activeIg}`,
                workspaceId,
              }),
              { headers },
            );
            yield* peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: "Paused LinkedIn Keep",
                externalAccountId: "urn:li:organization:5566",
                handle: "paused-li-keep",
                loginKind: "linkedinPage",
                platform: "linkedin",
                socialAccountId: pausedLi,
                tokenExpiresAt: expiresAt,
                vaultRef: `vault:${workspaceId}:${pausedLi}`,
                workspaceId,
              }),
              { headers },
            );
            yield* peal.PauseSocialAccount(
              new PauseSocialAccount({ socialAccountId: pausedLi, workspaceId }),
              { headers },
            );

            // Wait for WorkspaceConnections view to project all 4 accounts
            yield* readUntil(
              peal.WorkspaceConnections.get(workspaceId, { headers }),
              (view) => Object.keys(view?.connections ?? {}).length === 4,
            );

            // Disconnect Facebook and YouTube
            yield* peal.DisconnectSocialAccount(
              new DisconnectSocialAccount({ socialAccountId: discFb, workspaceId }),
              { headers },
            );
            yield* peal.DisconnectSocialAccount(
              new DisconnectSocialAccount({ socialAccountId: discYt, workspaceId }),
              { headers },
            );

            // Wait for WorkspaceConnections view to remove both disconnected accounts
            yield* readUntil(
              peal.WorkspaceConnections.get(workspaceId, { headers }),
              (view) =>
                view?.connections[discFb] === undefined &&
                view?.connections[discYt] === undefined &&
                Object.keys(view?.connections ?? {}).length === 2,
            );

            // Delete sync marks to simulate legacy accounts disconnected before this PR existed
            yield* sql`DELETE FROM peal_domain_sync_marks WHERE workspace_id = ${workspaceId}`;

            // Prove raw historical identifiers still exist in alchemy_domain_objects before sweep
            const beforeLeaks = yield* findLeakingRows(leakingTerms);
            expect(beforeLeaks.length).toBeGreaterThanOrEqual(4);

            // Run hourly retention sweep
            const summary = yield* runScheduledJobRetentionOnce();
            expect(summary.disconnectedSocialAccountsScrubbed).toBe(2);

            // Wait for WorkspaceConnectionsViewV1 revisions to settle: ZERO leaking rows anywhere!
            const afterLeaks = yield* readUntil(
              findLeakingRows(leakingTerms),
              (rows) => rows.length === 0,
            );
            expect(afterLeaks).toEqual([]);

            // Aggregate states remain valid disconnected records with scrubbed sentinel fields
            for (const id of [discFb, discYt]) {
              const state = yield* socialAccounts.get(id);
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

            // Active and paused accounts remain 100% untouched in both aggregate and view
            const viewAfter = yield* peal.WorkspaceConnections.get(workspaceId, { headers });
            expect(viewAfter?.connections[discFb]).toBeUndefined();
            expect(viewAfter?.connections[discYt]).toBeUndefined();
            expect(viewAfter?.connections[activeIg]?.displayName).toBe("Active Instagram Keep");
            expect(viewAfter?.connections[activeIg]?.handle).toBe("@activeigkeep");
            expect(viewAfter?.connections[pausedLi]?.displayName).toBe("Paused LinkedIn Keep");
            expect(viewAfter?.connections[pausedLi]?.paused).toBe(true);

            const activeState = yield* socialAccounts.get(activeIg);
            expect(activeState._tag).toBe("Connected");
            if (activeState._tag === "Connected") {
              expect(activeState.externalAccountId).toBe("ig_keep_3344");
            }

            // Subsequent hourly sweep finds zero unscrubbed accounts and is a no-op
            const summary2 = yield* runScheduledJobRetentionOnce();
            expect(summary2.disconnectedSocialAccountsScrubbed).toBe(0);
          }).pipe(Effect.provide(runtime), Effect.scoped);
        }).pipe(Effect.scoped),
      60_000,
    );
  },
);
