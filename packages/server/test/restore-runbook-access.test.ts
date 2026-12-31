import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { PealBetterAuth, PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { withPostgresDatabase } from "../src/backup/BackupConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStorePostgres,
  sha256Hex,
} from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreLive } from "../src/db/PlatformStore.ts";
import { recordOwnerAudit } from "../src/http/HttpHelpers.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { makePostgresWriterLayer } from "./support/postgres-writer.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

const runbook = readFileSync(
  path.join(import.meta.dir, "../../stacks/runbooks/restore-database.md"),
  "utf-8",
);

const between = (
  text: string,
  { end, start }: { readonly end: string; readonly start: string },
): string => {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  if (from === -1 || to === -1) {
    throw new Error(`The restore runbook has no block between "${start}" and "${end}"`);
  }

  return text.slice(from + start.length, to);
};

const accessQuery = between(runbook, { end: "\nSQL", start: "cat > access.sql <<'SQL'\n" });
const rolesQuery = between(runbook, { end: "\nSQL", start: "cat > roles.sql <<'SQL'\n" });
const auditQuery = between(runbook, {
  end: "\n```",
  start: "in the audit events of `peal_damaged`:\n\n```sql\n",
}).replace("<backup-started-at-utc>", "2026-12-01T00:00:00Z");
const endAllAccess = between(
  runbook.slice(runbook.indexOf("### If `peal_damaged` cannot be compared")),
  { end: "\nCOMMIT;\n```", start: "```sql\nBEGIN;\n" },
).split("\n");

const decodeLines = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ regexp_replace: Schema.String })),
);

const printLines = (query: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const rows = yield* sql.unsafe(query);

    return decodeLines(rows).map((row) => row.regexp_replace);
  });

const decodeAuditRows = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ action: Schema.String, target_id: Schema.String })),
);

const applyLines = (lines: readonly string[]) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    yield* sql.withTransaction(
      Effect.forEach(lines, (line) => sql.unsafe(line), { concurrency: 1, discard: true }),
    );
  });

const workspaceId = "ws_restore";
const ownerId = "usr_owner";

const storesLayer = (databaseUrl: Redacted.Redacted<string>) => {
  const sqlLayer = makePostgresWriterLayer(databaseUrl, 3);
  const stores = Layer.mergeAll(
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
      billingEnabled: false,
      databaseUrl: Option.some(databaseUrl),
    }),
    sqlLayer,
    OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
    PlatformStoreLive.pipe(Layer.provide(sqlLayer)),
  );

  return Layer.mergeAll(stores, PealBetterAuthLive.pipe(Layer.provide(stores)));
};

const samlOf = (domain: string) => ({
  acsUrl: "https://api.peal.example/api/auth/sso/saml2/callback",
  certificate: "synthetic-certificate",
  domain,
  domainVerified: true,
  entityId: "https://api.peal.example/saml",
  entryPoint: "https://idp.example/sso",
  issuer: "https://idp.example",
  metadataUrl: "",
});

/** The state of the backup. Each kind has one item that stays, and one that is withdrawn later. */
const seedBackup = Effect.gen(function* () {
  const store = yield* OperationalStore;
  const platform = yield* PlatformStore;
  const betterAuth = yield* PealBetterAuth;
  const sql = yield* SqlClient;

  const roles = {
    [ownerId]: "owner",
    usr_demoted: "owner",
    usr_lost: "editor",
    usr_raised: "editor",
    usr_removed: "owner",
  } as const;

  for (const [userId, role] of Object.entries(roles)) {
    yield* sql`
      INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
      VALUES (${userId}, ${userId}, ${`${userId}@peal.example`}, true, now(), now())
    `;
    yield* sql`
      INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
      VALUES (${`acc_${userId}`}, ${userId}, 'credential', ${userId}, ${`hash_${userId}`}, now(), now())
    `;
    yield* store.upsertMembership({
      email: `${userId}@peal.example`,
      mfaEnabled: false,
      name: userId,
      role,
      userId,
      workspaceId,
    });
  }

  for (const id of ["kept", "revoked"]) {
    yield* store.saveApiKey({
      createdAtIso: "2026-12-01T00:00:00.000Z",
      id: `key_${id}`,
      lastUsedAtIso: null,
      name: id,
      prefix: "peal_live_",
      revoked: false,
      role: "editor",
      scopes: [],
      secretHash: yield* sha256Hex(`secret_${id}`),
      userId: ownerId,
      workspaceId,
    });
    yield* store.saveWebhookEndpoint({
      createdAtIso: "2026-12-01T00:00:00.000Z",
      events: [],
      id: `hook_${id}`,
      revoked: false,
      secretCiphertext: "synthetic",
      url: "https://customer.example/hook",
      workspaceId,
    });
    yield* store.saveEncryptedToken({
      accessTokenCiphertext: "synthetic",
      accountKind: "social",
      accountRefId: `soc_${id}`,
      expiresAtMs: null,
      externalAccountId: id,
      handle: id,
      loginCustomerId: null,
      platform: "x",
      refreshTokenCiphertext: null,
      scopes: "",
      serviceUrl: null,
      workspaceId,
      xAnalyticsOptIn: true,
    });
    yield* platform.upsertAdAccountSafety(workspaceId, {
      adAccountId: `ad_${id}`,
      currency: "USD",
      dailyBudgetCapMinorUnits: 100,
      enableWrites: true,
      learningPhaseWarnDeltaPct: 20,
      max24hBudgetDeltaPct: 50,
      maxCampaignsCreatedPer24h: 10,
      monthlySpendCeilingMinorUnits: 1000,
      status: "writesApproved",
    });

    const client = yield* betterAuth.registerOAuthApp({
      name: id,
      redirectUri: "https://customer.example/callback",
      scopes: ["workspace:read"],
    });
    yield* store.createOAuthApp({
      clientId: client.clientId,
      createdAtIso: "2026-12-01T00:00:00.000Z",
      createdByUserId: ownerId,
      id: `oapp_${id}`,
      name: id,
      redirectUri: "https://customer.example/callback",
      scopes: ["workspace:read"],
      status: "active",
      workspaceId,
    });

    const ssoWorkspaceId = `ws_sso_${id}`;
    const saml = { ...samlOf(`${id}.example`), providerId: `saml_${id}` };
    yield* store.upsertSamlConfig({ ...saml, enabled: true, workspaceId: ssoWorkspaceId });
    yield* betterAuth.registerSamlProvider({
      ...saml,
      ownerUserId: ownerId,
      workspaceId: ssoWorkspaceId,
    });
    yield* store.upsertScimConfig({
      connectionId: `scim_${id}`,
      enabled: true,
      endpointUrl: "https://api.peal.example/scim",
      lastSyncedAt: "Never",
      syncedMembersCount: 0,
      tokenHash: `scim_hash_${id}`,
      tokenPrefix: "peal_scim_",
      workspaceId: ssoWorkspaceId,
    });
  }
});

/** What people did after the backup, through the services the app's routes call. */
const withdrawAccess = Effect.gen(function* () {
  const store = yield* OperationalStore;
  const platform = yield* PlatformStore;
  const betterAuth = yield* PealBetterAuth;
  const sql = yield* SqlClient;

  yield* store.revokeApiKey(workspaceId, "key_revoked");
  yield* store.revokeWebhookEndpoint(workspaceId, "hook_revoked");
  yield* store.deleteEncryptedToken({ workspaceId, accountRefId: "soc_revoked" });
  yield* store.updateTokenXAnalyticsOptIn({
    workspaceId,
    accountRefId: "soc_kept",
    enabled: false,
  });

  const safety = yield* platform.getAdAccountSafety(workspaceId, "ad_revoked");
  if (Option.isSome(safety)) {
    yield* platform.upsertAdAccountSafety(workspaceId, {
      ...safety.value,
      enableWrites: false,
      status: "connectedReadOnly",
    });
  }

  const apps = yield* store.listOAuthApps(workspaceId);
  const revokedApp = apps.find((app) => app.id === "oapp_revoked");
  if (revokedApp === undefined) {
    throw new Error("The seeded OAuth app is missing");
  }
  yield* betterAuth.revokeOAuthClientStrict(revokedApp.clientId);
  yield* store.revokeOAuthApp(workspaceId, revokedApp.id);

  const saml = { ...samlOf("revoked.example"), providerId: "saml_revoked" };
  yield* betterAuth.disableSamlProvider(saml.providerId);
  yield* store.upsertSamlConfig({ ...saml, enabled: false, workspaceId: "ws_sso_revoked" });

  const scim = yield* store.getScimConfig("ws_sso_revoked");
  if (scim !== null) {
    // A rotated token: the old one must stop working although SCIM is still enabled.
    yield* store.upsertScimConfig({ ...scim, tokenHash: "scim_hash_rotated" });
  }

  yield* store.deleteMembership(workspaceId, "usr_removed");
  yield* sql`UPDATE "account" SET "password" = 'hash_changed' WHERE id = 'acc_usr_removed'`;
  yield* store.upsertMembership({
    email: "usr_demoted@peal.example",
    mfaEnabled: false,
    name: "usr_demoted",
    role: "approver",
    userId: "usr_demoted",
    workspaceId,
  });

  return revokedApp.clientId;
});

/** What the damage did to the same tables: a member lost their access, another got a higher role. */
const damageAccess = Effect.gen(function* () {
  const sql = yield* SqlClient;

  yield* sql`DELETE FROM peal_workspace_memberships WHERE user_id = 'usr_lost'`;
  yield* sql`DELETE FROM "account" WHERE "userId" = 'usr_lost'`;
  yield* sql`UPDATE peal_workspace_memberships SET role = 'owner' WHERE user_id = 'usr_raised'`;
});

/** Without a password, an address has to be confirmed again before its owner can choose a new one. */
const clearPassword = (userId: string) => [
  `UPDATE "account" SET "password" = NULL WHERE id = 'acc_${userId}';`,
  `UPDATE "user" SET "emailVerified" = false WHERE id = '${userId}';`,
];

/** The lines the damage causes, which the operator takes out of the files. */
const damageLines = {
  roles: [
    `UPDATE peal_workspace_memberships SET role = 'owner' WHERE workspace_id = 'ws_restore' AND user_id = 'usr_raised';`,
  ],
  withdrawals: [
    `DELETE FROM "account" WHERE id = 'acc_usr_lost';`,
    `DELETE FROM peal_workspace_memberships WHERE workspace_id = 'ws_restore' AND user_id = 'usr_lost';`,
    ...clearPassword("usr_lost"),
  ],
};

const withoutHash = (line: string) => line.replace(/ -- .+$/u, "");

const linesOnlyIn = (lines: readonly string[], other: readonly string[]) => {
  const known = new Set(other);

  return lines.filter((line) => !known.has(line));
};

describe.skipIf(!postgresUrl)("database restore runbook on PostgreSQL", () => {
  it.live(
    "withdraws what people withdrew after the backup, and keeps what the damage removed",
    () =>
      Effect.gen(function* () {
        const baseUrl = Redacted.make(postgresUrl ?? "");
        const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const names = {
          damaged: `peal_runbook_damaged_${suffix}`,
          fallback: `peal_runbook_fallback_${suffix}`,
          restored: `peal_runbook_restored_${suffix}`,
        };
        const maintenanceUrl = yield* withPostgresDatabase(baseUrl, "postgres");
        const maintenanceLayer = makePostgresSqlLayer(maintenanceUrl, 1);
        const layerOf = (name: string) =>
          withPostgresDatabase(baseUrl, name).pipe(Effect.map(storesLayer));
        const restored = yield* layerOf(names.restored);
        const damaged = yield* layerOf(names.damaged);
        const fallback = yield* layerOf(names.fallback);
        const maintain = (statements: readonly string[]) =>
          Effect.gen(function* () {
            const sql = yield* SqlClient;
            yield* Effect.forEach(statements, (statement) => sql.unsafe(statement), {
              concurrency: 1,
              discard: true,
            });
          }).pipe(Effect.provide(maintenanceLayer));

        yield* Effect.addFinalizer(() =>
          maintain(
            Object.values(names).map((name) => `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`),
          ).pipe(Effect.ignore),
        );

        yield* maintain([`CREATE DATABASE "${names.restored}"`]);
        yield* seedBackup.pipe(Effect.provide(restored));
        yield* maintain([
          `CREATE DATABASE "${names.damaged}" TEMPLATE "${names.restored}"`,
          `CREATE DATABASE "${names.fallback}" TEMPLATE "${names.restored}"`,
        ]);

        const { auditRows, damagedLines, damagedRoles, revokedClientId } = yield* Effect.gen(
          function* () {
            const store = yield* OperationalStore;
            const clientId = yield* withdrawAccess;
            yield* damageAccess;
            yield* recordOwnerAudit({
              action: "api_key.revoked",
              category: "keys",
              metadata: {},
              store,
              targetId: "key_revoked",
              userId: ownerId,
              workspaceId,
            });
            const sql = yield* SqlClient;
            const auditEvents = yield* sql.unsafe(auditQuery);

            return {
              auditRows: decodeAuditRows(auditEvents),
              damagedLines: yield* printLines(accessQuery),
              damagedRoles: yield* printLines(rolesQuery),
              revokedClientId: clientId,
            };
          },
        ).pipe(Effect.provide(damaged));

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const restoredLines = yield* printLines(accessQuery);
          const withdrawals = linesOnlyIn(restoredLines, damagedLines);
          const restoredRoles = yield* printLines(rolesQuery);
          const roles = linesOnlyIn(damagedRoles, restoredRoles);

          expect(auditRows).toStrictEqual([
            expect.objectContaining({ action: "api_key.revoked", target_id: "key_revoked" }),
          ]);
          expect(roles.toSorted()).toStrictEqual(
            [
              ...damageLines.roles,
              `UPDATE peal_workspace_memberships SET role = 'approver' WHERE workspace_id = 'ws_restore' AND user_id = 'usr_demoted';`,
            ].toSorted(),
          );
          expect(withdrawals.map(withoutHash).toSorted()).toStrictEqual(
            [
              ...damageLines.withdrawals,
              `DELETE FROM "ssoProvider" WHERE "providerId" = 'saml_revoked';`,
              `DELETE FROM peal_oauth_tokens WHERE account_ref_id = 'soc_revoked';`,
              `DELETE FROM peal_workspace_memberships WHERE workspace_id = 'ws_restore' AND user_id = 'usr_removed';`,
              ...clearPassword("usr_removed"),
              `UPDATE "oauthClient" SET disabled = true WHERE "clientId" = '${revokedClientId}';`,
              `UPDATE peal_ad_account_safety SET enable_writes = false WHERE workspace_id = 'ws_restore' AND ad_account_id = 'ad_revoked';`,
              `UPDATE peal_api_keys SET revoked = true WHERE id = 'key_revoked';`,
              `UPDATE peal_enterprise_saml SET enabled = false WHERE workspace_id = 'ws_sso_revoked';`,
              `UPDATE peal_enterprise_scim SET enabled = false WHERE workspace_id = 'ws_sso_revoked';`,
              `UPDATE peal_oauth_apps SET status = 'revoked' WHERE id = 'oapp_revoked';`,
              `UPDATE peal_oauth_tokens SET x_analytics_opt_in = false WHERE account_ref_id = 'soc_kept';`,
              `UPDATE peal_oauth_tokens SET x_analytics_opt_in = false WHERE account_ref_id = 'soc_revoked';`,
              `UPDATE peal_webhook_endpoints SET revoked = true WHERE id = 'hook_revoked';`,
            ].toSorted(),
          );

          yield* applyLines([
            ...withdrawals.filter((line) => !damageLines.withdrawals.includes(withoutHash(line))),
            ...linesOnlyIn(roles, damageLines.roles),
          ]);

          const linesAfter = yield* printLines(accessQuery);
          const rolesAfter = yield* printLines(rolesQuery);
          const keys = yield* store.listApiKeys(workspaceId);
          const oldScim = yield* store.findScimByTokenHash("scim_hash_revoked");
          const keptScim = yield* store.findScimByTokenHash("scim_hash_kept");
          const removed = yield* store.getMembership(workspaceId, "usr_removed");

          expect(linesOnlyIn(linesAfter, damagedLines).map(withoutHash).toSorted()).toStrictEqual(
            damageLines.withdrawals.toSorted(),
          );
          expect(linesOnlyIn(damagedRoles, rolesAfter)).toStrictEqual(damageLines.roles);
          expect((yield* store.getMembership(workspaceId, "usr_lost"))?.role).toBe("editor");
          expect((yield* store.getMembership(workspaceId, "usr_raised"))?.role).toBe("editor");
          expect(keys.map((key) => key.id)).toStrictEqual(["key_kept"]);
          expect(oldScim).toBeNull();
          expect(keptScim).not.toBeNull();
          expect(removed).toBeNull();
          expect((yield* store.getMembership(workspaceId, "usr_demoted"))?.role).toBe("approver");
          expect((yield* store.getMembership(workspaceId, ownerId))?.role).toBe("owner");
        }).pipe(Effect.provide(restored));

        // Without a damaged database to compare with, nothing in this list may stay usable.
        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* applyLines(endAllAccess);

          const linesAfter = yield* printLines(accessQuery);
          const keys = yield* store.listApiKeys(workspaceId);

          const sql = yield* SqlClient;
          const stillConfirmed = yield* sql`SELECT id FROM "user" WHERE "emailVerified"`;

          expect(keys).toStrictEqual([]);
          expect(stillConfirmed).toStrictEqual([]);
          expect(
            linesAfter.filter((line) =>
              /peal_api_keys|peal_oauth_apps|oauthClient|peal_enterprise|ssoProvider|"password"/u.test(
                line,
              ),
            ),
          ).toStrictEqual([]);
        }).pipe(Effect.provide(fallback));
      }),
    60_000,
  );
});
