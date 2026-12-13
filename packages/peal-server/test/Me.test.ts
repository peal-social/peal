import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import * as Encoding from "effect/encoding/Base64Url";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import { Auth, AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, openWorkspace, signUp } from "./accounts.ts";
import { unique } from "./stores/support.ts";
import { ports } from "./support.ts";

// The person's own routes beside Better Auth's, on a real HTTP server:
// whether they have a password, their measurement choice, an application
// they stop, a copy of their data, and the staff's reads of accounts.
// Synthetic accounts only.

const options = { secret: inMemorySecret, requireEmailVerification: false, rateLimit: false };

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(MemoryAuthDatabase, options),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers: Record<string, string>) =>
  HttpClient.execute(HttpClientRequest.setHeaders(request, headers)).pipe(
    Effect.flatMap((response) =>
      Effect.map(
        Effect.orElseSucceed(response.json, () => null),
        (body) => ({
          status: response.status,
          body: body as any,
          disposition: response.headers["content-disposition"],
        }),
      ),
    ),
  );

/** Better Auth's adapter, to set what a test needs straight in its tables. */
const withAdapter = <A>(f: (context: any) => Promise<A>) =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const instance = yield* auth.auth;
    const context = yield* Effect.promise(() => instance.$context);
    return yield* Effect.promise(() => f(context));
  }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

const reading = (headers: Record<string, string>) => {
  const { origin: _, ...rest } = headers;
  return rest;
};

describe("the person's own routes", () => {
  it.live(
    "GET /api/me says whether the account has a password and the measurement choice that stands",
    () =>
      Effect.gen(function* () {
        const person = yield* signUp(`me-${unique()}`);
        const before = yield* call(HttpClientRequest.get("/api/me"), reading(browser(person)));
        assert.strictEqual(before.status, 200);
        assert.deepStrictEqual(before.body, { hasPassword: true, measurement: null });

        // A choice needs the page's origin.
        const choose = (headers: Record<string, string>, choice: string) =>
          call(
            HttpClientRequest.put("/api/me/measurement").pipe(
              HttpClientRequest.bodyJsonUnsafe({ choice }),
            ),
            headers,
          );
        assert.strictEqual((yield* choose(reading(browser(person)), "granted")).status, 401);
        assert.strictEqual((yield* choose(browser(person), "maybe")).status, 400);
        const chosen = yield* choose(browser(person), "granted");
        assert.strictEqual(chosen.status, 200);
        assert.strictEqual(chosen.body.choice, "granted");
        const after = yield* call(HttpClientRequest.get("/api/me"), reading(browser(person)));
        assert.strictEqual(after.body.measurement.choice, "granted");

        // Nobody signed in reads nothing.
        assert.strictEqual((yield* call(HttpClientRequest.get("/api/me"), {})).status, 401);
      }).pipe(Effect.provide(served())),
  );

  it.live("an account a sign-in provider made has no password", () =>
    Effect.gen(function* () {
      const person = yield* signUp(`provider-${unique()}`);
      yield* withAdapter((context) =>
        context.adapter.update({
          model: "account",
          where: [{ field: "userId", value: person.userId }],
          update: { providerId: "google" },
        }),
      );
      const me = yield* call(HttpClientRequest.get("/api/me"), reading(browser(person)));
      assert.strictEqual(me.body.hasPassword, false);
    }).pipe(Effect.provide(served())),
  );

  it.live(
    "revoking an application deletes its consent and the tokens issued under it, and nobody else's",
    () =>
      Effect.gen(function* () {
        const person = yield* signUp(`apps-${unique()}`);
        const other = yield* signUp(`other-${unique()}`);
        const now = new Date();
        const later = new Date(now.getTime() + 3_600_000);
        const consentId = yield* withAdapter(async (context) => {
          const client = await context.adapter.create({
            model: "oauthClient",
            data: {
              clientId: "synthetic-client",
              name: "Synthetic client",
              redirectUris: ["https://client.example/callback"],
              scopes: ["openid"],
              disabled: false,
              createdAt: now,
              updatedAt: now,
            },
          });
          const consent = await context.adapter.create({
            model: "oauthConsent",
            data: {
              clientId: client.clientId,
              userId: person.userId,
              referenceId: "ws-synthetic",
              scopes: ["openid"],
              createdAt: now,
              updatedAt: now,
            },
          });
          const refresh = await context.adapter.create({
            model: "oauthRefreshToken",
            data: {
              token: `synthetic-refresh-${unique()}`,
              clientId: client.clientId,
              userId: person.userId,
              referenceId: "ws-synthetic",
              scopes: ["openid"],
              createdAt: now,
              expiresAt: later,
            },
          });
          await context.adapter.create({
            model: "oauthAccessToken",
            data: {
              token: `synthetic-access-${unique()}`,
              clientId: client.clientId,
              userId: person.userId,
              referenceId: "ws-synthetic",
              refreshId: refresh.id,
              scopes: ["openid"],
              createdAt: now,
              expiresAt: later,
            },
          });
          return String(consent.id);
        });
        const revoke = (headers: Record<string, string>) =>
          call(HttpClientRequest.post(`/api/me/applications/${consentId}/revoke`), headers);
        // Someone else's consent reads as none.
        assert.strictEqual((yield* revoke(browser(other))).status, 404);
        assert.strictEqual((yield* revoke(browser(person))).status, 204);
        const left = yield* withAdapter(async (context) => ({
          consents: await context.adapter.findMany({
            model: "oauthConsent",
            where: [{ field: "userId", value: person.userId }],
          }),
          refresh: await context.adapter.findMany({
            model: "oauthRefreshToken",
            where: [{ field: "userId", value: person.userId }],
          }),
          access: await context.adapter.findMany({
            model: "oauthAccessToken",
            where: [{ field: "userId", value: person.userId }],
          }),
        }));
        assert.deepStrictEqual(
          [left.consents.length, left.refresh.length, left.access.length],
          [0, 0, 0],
        );
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "revoking an application leaves no usable refresh token even when racing a concurrent refresh_token grant",
    () =>
      Effect.gen(function* () {
        const person = yield* signUp(`apps-race-${unique()}`);
        const now = new Date();
        const later = new Date(now.getTime() + 3_600_000);
        const rawRefresh = `synthetic-rt-${unique()}`;
        const hashedRefresh = yield* Effect.promise(async () => {
          const digest = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(rawRefresh),
          );
          return Encoding.encode(new Uint8Array(digest));
        });
        const clientId = `synthetic-app-${unique()}`;
        const consentId = yield* withAdapter(async (context) => {
          await context.adapter.create({
            model: "oauthClient",
            data: {
              clientId,
              name: "Synthetic OAuth App",
              redirectUris: ["https://client.example/callback"],
              grantTypes: ["authorization_code", "refresh_token"],
              tokenEndpointAuthMethod: "none",
              scopes: ["openid", "offline_access", "workspace:read"],
              disabled: false,
              createdAt: now,
              updatedAt: now,
            },
          });
          const consent = await context.adapter.create({
            model: "oauthConsent",
            data: {
              clientId,
              userId: person.userId,
              referenceId: "ws-synthetic-race",
              scopes: ["openid", "offline_access", "workspace:read"],
              createdAt: now,
              updatedAt: now,
            },
          });
          await context.adapter.create({
            model: "oauthRefreshToken",
            data: {
              token: hashedRefresh,
              clientId,
              userId: person.userId,
              referenceId: "ws-synthetic-race",
              scopes: ["openid", "offline_access", "workspace:read"],
              resources: ["http://localhost:8787/api"],
              createdAt: now,
              expiresAt: later,
            },
          });
          return String(consent.id);
        });

        // Race revokeApplication against a concurrent refresh_token rotation.
        const [revoked, refreshed] = yield* Effect.all(
          [
            call(
              HttpClientRequest.post(`/api/me/applications/${consentId}/revoke`),
              browser(person),
            ),
            call(
              HttpClientRequest.post("/api/auth/oauth2/token").pipe(
                HttpClientRequest.bodyUrlParams({
                  grant_type: "refresh_token",
                  refresh_token: rawRefresh,
                  client_id: clientId,
                  resource: "http://localhost:8787/api",
                }),
              ),
              {},
            ),
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(revoked.status, 204);

        // If a rotated refresh token was returned before revocation finished, presenting it now
        // must fail and leave zero refresh tokens behind.
        if (refreshed.status === 200 && Predicate.isString(refreshed.body?.refresh_token)) {
          const replay = yield* call(
            HttpClientRequest.post("/api/auth/oauth2/token").pipe(
              HttpClientRequest.bodyUrlParams({
                grant_type: "refresh_token",
                refresh_token: refreshed.body.refresh_token,
                client_id: clientId,
                resource: "http://localhost:8787/api",
              }),
            ),
            {},
          );
          assert.strictEqual(replay.status, 400);
        }

        // Even an orphaned refresh token row inserted after consent deletion is rejected and purged.
        const orphanRaw = `synthetic-orphan-${unique()}`;
        const orphanHash = yield* Effect.promise(async () => {
          const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(orphanRaw));
          return Encoding.encode(new Uint8Array(digest));
        });
        yield* withAdapter((context) =>
          context.adapter.create({
            model: "oauthRefreshToken",
            data: {
              token: orphanHash,
              clientId,
              userId: person.userId,
              referenceId: "ws-synthetic-race",
              scopes: ["openid", "offline_access", "workspace:read"],
              resources: ["http://localhost:8787/api"],
              createdAt: now,
              expiresAt: later,
            },
          }),
        );
        const orphanRefresh = yield* call(
          HttpClientRequest.post("/api/auth/oauth2/token").pipe(
            HttpClientRequest.bodyUrlParams({
              grant_type: "refresh_token",
              refresh_token: orphanRaw,
              client_id: clientId,
              resource: "http://localhost:8787/api",
            }),
          ),
          {},
        );
        assert.strictEqual(orphanRefresh.status, 400);

        const remaining = yield* withAdapter(async (context) => ({
          consents: await context.adapter.findMany({
            model: "oauthConsent",
            where: [{ field: "userId", value: person.userId }],
          }),
          refresh: await context.adapter.findMany({
            model: "oauthRefreshToken",
            where: [{ field: "userId", value: person.userId }],
          }),
          access: await context.adapter.findMany({
            model: "oauthAccessToken",
            where: [{ field: "userId", value: person.userId }],
          }),
        }));
        assert.deepStrictEqual(
          [remaining.consents.length, remaining.refresh.length, remaining.access.length],
          [0, 0, 0],
        );
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "GET /api/me/export is a file of the account, its sign-in methods, sessions and workspaces",
    () =>
      Effect.gen(function* () {
        const workspace = `ws-${unique()}`;
        const owner = yield* openWorkspace(workspace);
        const copy = yield* call(HttpClientRequest.get("/api/me/export"), reading(browser(owner)));
        assert.strictEqual(copy.status, 200);
        assert.match(copy.disposition ?? "", /attachment; filename="peal-account-/u);
        assert.strictEqual(copy.body.account.id, owner.userId);
        assert.deepStrictEqual(
          copy.body.signInMethods.map((m: { method: string }) => m.method),
          ["password"],
        );
        assert.isAtLeast(copy.body.sessions.length, 1);
        assert.deepStrictEqual(
          copy.body.workspaces.map((w: { workspaceId: string; role: string }) => [
            w.workspaceId,
            w.role,
          ]),
          [[workspace, "owner"]],
        );
        // Nothing secret: no password hash, no token.
        assert.notMatch(JSON.stringify(copy.body), /password":|token/u);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "staff search accounts and read one, with the workspaces it is in; nobody else does",
    () =>
      Effect.gen(function* () {
        const workspace = `ws-${unique()}`;
        const name = `findme-${unique()}`;
        const owner = yield* openWorkspace(workspace, name);
        const desk = yield* signUp(`desk-${unique()}`);
        yield* withAdapter((context) =>
          context.internalAdapter.updateUser(desk.userId, { role: "admin" }),
        );
        const found = yield* call(
          HttpClientRequest.get(`/staff/users?query=${name}`),
          reading(browser(desk)),
        );
        assert.strictEqual(found.status, 200);
        assert.deepStrictEqual(
          found.body.items.map((u: { userId: string }) => u.userId),
          [owner.userId],
        );
        const one = yield* call(
          HttpClientRequest.get(`/staff/users/${owner.userId}`),
          reading(browser(desk)),
        );
        assert.strictEqual(one.status, 200);
        assert.deepStrictEqual(one.body.signInMethods, ["password"]);
        assert.strictEqual(one.body.workspaces[0].workspaceId, workspace);
        assert.strictEqual(
          (yield* call(
            HttpClientRequest.get(`/staff/users/${owner.userId}`),
            reading(browser(owner)),
          )).status,
          403,
        );
        assert.strictEqual((yield* call(HttpClientRequest.get("/staff/users"), {})).status, 401);
      }).pipe(Effect.provide(served())),
  );
});
