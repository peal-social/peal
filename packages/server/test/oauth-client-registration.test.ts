import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { PealBetterAuth, PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import {
  pruneUnusedOAuthClients,
  UNUSED_OAUTH_CLIENT_RETENTION_MS,
} from "../src/auth/OAuthClientRetention.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { randomTokenHex } from "../src/http/HttpHelpers.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"] ?? "";
const API_URL = "https://api.peal.example";

const config = ServerConfigTest({ apiUrl: API_URL, appUrl: "https://app.peal.example" });

describe("an app that registers itself", () => {
  const register = (fields: Readonly<Record<string, Schema.Json>>) =>
    Effect.flatMap(PealBetterAuth, (betterAuth) =>
      Effect.promise(async () => {
        const response = await betterAuth.handler(
          new Request(`${API_URL}/api/auth/oauth2/register`, {
            body: JSON.stringify({
              client_name: "Synthetic agent",
              grant_types: ["authorization_code"],
              response_types: ["code"],
              token_endpoint_auth_method: "none",
              ...fields,
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          }),
        );

        return response.status;
      }),
    );
  const withAuth = <A, E>(effect: Effect.Effect<A, E, PealBetterAuth>) =>
    effect.pipe(
      Effect.provide(
        PealBetterAuthLive.pipe(Layer.provide(Layer.mergeAll(config, OperationalStoreMemory))),
      ),
    );

  it.live("can't send people to a script, plain http, or a private network", () =>
    withAuth(
      Effect.gen(function* () {
        const refused = [
          "javascript:alert(1)",
          "data:text/html,hello",
          "http://client.example.com/callback",
          "https://10.0.0.8/callback",
          "https://192.168.1.5:8443/callback",
          "https://169.254.169.254/latest/meta-data",
          "https://2130706433/callback",
          "https://[fd00::8]/callback",
          "https://[::ffff:10.0.0.8]/callback",
          "https://metadata.google.internal/callback",
          "https://metadata.google.internal./callback",
          "https://admin.internal/callback",
          "https://printer.local/callback",
          "https://sub.localhost/callback",
          "https://intranet/callback",
        ];
        const statuses = yield* Effect.forEach(
          refused,
          (uri) => register({ application_type: "native", redirect_uris: [uri] }),
          {
            concurrency: 1,
          },
        );
        expect(statuses).toEqual(refused.map(() => 400));

        // One bad address is enough, wherever it is.
        const good = "https://client.example.com/callback";
        const mixed = yield* register({ redirect_uris: [good, "https://10.0.0.8/callback"] });
        expect(mixed).toBe(400);
        const afterSignOut = yield* register({
          post_logout_redirect_uris: ["https://10.0.0.8/bye"],
          redirect_uris: [good],
        });
        expect(afterSignOut).toBe(400);
      }),
    ),
  );

  it.live("can send people to a public address, or to an app on their own computer", () =>
    withAuth(
      Effect.gen(function* () {
        const accepted = [
          { application_type: "web", redirect_uris: ["https://client.example.com/callback"] },
          { application_type: "web", redirect_uris: ["https://203.0.114.8/callback"] },
          { application_type: "native", redirect_uris: ["http://127.0.0.1:33418/callback"] },
          { application_type: "native", redirect_uris: ["http://localhost:33418/callback"] },
          { application_type: "native", redirect_uris: ["http://[::1]:33418/callback"] },
          {
            application_type: "native",
            redirect_uris: ["cursor://anysphere.cursor-mcp/oauth/callback"],
          },
          { redirect_uris: ["http://127.0.0.1:33418/callback"] },
          { redirect_uris: ["cursor://anysphere.cursor-mcp/oauth/callback"] },
        ];
        const statuses = yield* Effect.forEach(accepted, register, { concurrency: 1 });
        expect(statuses).toEqual(accepted.map(() => 201));
      }),
    ),
  );

  it.live("may stay inside the network when a workspace owner adds it", () =>
    withAuth(
      Effect.gen(function* () {
        const { registerOAuthApp } = yield* PealBetterAuth;
        const app = yield* registerOAuthApp({
          name: "Internal tool",
          redirectUri: "https://10.0.0.8/callback",
          scopes: ["workspace:read"],
        });
        expect(app.clientId.length).toBeGreaterThan(0);
      }),
    ),
  );
});

describe.skipIf(postgresUrl.length === 0)("apps nobody approved, on PostgreSQL", () => {
  const sql = makePostgresSqlLayer(Redacted.make(postgresUrl), 4);
  const store = OperationalStorePostgres.pipe(Layer.provideMerge(sql));
  const layer = PealBetterAuthLive.pipe(Layer.provideMerge(Layer.mergeAll(config, store)));

  it.live("are deleted after 30 days, and no app that anyone uses is", () =>
    Effect.gen(function* () {
      const { auth } = yield* PealBetterAuth;
      const operational = yield* OperationalStore;
      const { adapter } = yield* Effect.promise(() => auth.$context);
      const run = randomTokenHex(6);
      const now = yield* DateTime.now;
      const daysAgo = (days: number) => DateTime.toDate(DateTime.subtract(now, { days }));
      const add = (name: string, dates: { readonly created: Date; readonly updated?: Date }) =>
        Effect.promise(async () => {
          await adapter.create({
            data: {
              clientId: `${name}_${run}`,
              createdAt: dates.created,
              redirectUris: ["https://client.example.com/callback"],
              updatedAt: dates.updated ?? dates.created,
            },
            model: "oauthClient",
          });
        });

      yield* add("abandoned", { created: daysAgo(31) });
      yield* add("recent", { created: daysAgo(29) });
      yield* add("revoked", { created: daysAgo(90), updated: daysAgo(80) });
      yield* add("workspace", { created: daysAgo(90) });
      yield* operational.createOAuthApp({
        clientId: `workspace_${run}`,
        createdAtIso: DateTime.formatIso(now),
        createdByUserId: "usr_1",
        id: `app_${run}`,
        name: "Workspace app",
        redirectUri: "https://client.example.com/callback",
        scopes: ["workspace:read"],
        status: "active",
        workspaceId: `ws_${run}`,
      });
      // Approved before Peal noted approvals on the app itself.
      yield* add("approved", { created: daysAgo(90) });
      yield* Effect.promise(async () => {
        const user = await adapter.create<{ readonly id?: string }, { readonly id: string }>({
          data: {
            createdAt: daysAgo(90),
            email: `maya-${run}@northstar.example`,
            emailVerified: true,
            name: "Maya Chen",
            updatedAt: daysAgo(90),
          },
          model: "user",
        });
        await adapter.create({
          data: {
            clientId: `approved_${run}`,
            createdAt: daysAgo(90),
            referenceId: `ws_${run}`,
            scopes: ["workspace:read"],
            updatedAt: daysAgo(90),
            userId: user.id,
          },
          model: "oauthConsent",
        });
      });

      const database = yield* SqlClient;
      const deleted = yield* pruneUnusedOAuthClients(
        database,
        DateTime.toEpochMillis(now) - UNUSED_OAUTH_CLIENT_RETENTION_MS,
      );
      expect(deleted).toBeGreaterThanOrEqual(1);

      const names = ["abandoned", "approved", "recent", "revoked", "workspace"];
      const left = yield* Effect.promise(() =>
        adapter.findMany<object>({
          model: "oauthClient",
          where: [
            { field: "clientId", operator: "in", value: names.map((name) => `${name}_${run}`) },
          ],
        }),
      );
      const leftIds = Schema.decodeUnknownSync(
        Schema.Array(Schema.Struct({ clientId: Schema.String })),
      )(left).map((client) => client.clientId.replace(`_${run}`, ""));
      expect(leftIds.toSorted()).toEqual(["approved", "recent", "revoked", "workspace"]);
    }).pipe(Effect.provide(layer), Effect.scoped),
  );
});
