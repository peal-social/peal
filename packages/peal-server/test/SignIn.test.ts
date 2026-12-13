import http from "node:http";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Cookies from "effect/http/Cookies";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { InvitationId } from "peal-domain-access/Invitation/Invitation.id";
import { Invitee, inviteeSubject } from "peal-domain-access/Invitation/Invitee";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InviteeAddresses, InviteeAddressesLive } from "../src/Access/InviteeAddresses.ts";
import { Auth, AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { type AuthMessage, MemoryAuthMail, Outbox } from "../src/Auth/AuthMail.ts";
import { disabledPaths, signInMethodOf } from "../src/Auth/AuthOptions.ts";
import { Memberships, MembershipsLive } from "../src/Auth/Memberships.ts";
import { grantedPermissions, publishingPermissions, scopesFor } from "../src/Auth/OAuth.ts";
import { personOnlyPermissions, roleTable } from "../src/Auth/Roles.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, keyOf, openWorkspace, origin, signUp } from "./accounts.ts";
import { byText } from "./order.ts";
import { unique } from "./stores/support.ts";
import { ports } from "./support.ts";

// Sign-in as a browser and the command line meet it, on a real HTTP server
// with Better Auth in memory, each test under the settings it names (in
// place of the environment), its emails kept in an outbox it reads.
const served = (settings: Record<string, string> = {}) => {
  const mail = MemoryAuthMail;
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(MemoryAuthDatabase, {
      secret: inMemorySecret,
      mail,
      requireEmailVerification: false,
      rateLimit: false,
    }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]), mail)),
    Layer.provide(
      Layer.succeed(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(settings)),
    ),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers: Record<string, string> = {}) =>
  HttpClient.execute(HttpClientRequest.setHeaders(request, headers)).pipe(
    Effect.flatMap((response) =>
      Effect.map(
        Effect.orElseSucceed(response.json, () => null),
        (body) => ({
          status: response.status,
          body: body as any,
          cookie: Cookies.toCookieHeader(response.cookies),
        }),
      ),
    ),
  );

const postJson = <T>(path: string, body: T, headers: Record<string, string> = {}) =>
  call(HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe(body)), {
    origin,
    ...headers,
  });

const postForm = (path: string, form: Record<string, string>) =>
  call(HttpClientRequest.post(path).pipe(HttpClientRequest.bodyUrlParams(form)));

const password = "synthetic-password-for-tests";

/** The messages sent so far, of one kind. */
const sent = <T extends AuthMessage["_tag"]>(tag: T) =>
  Effect.flatMap(Outbox, (outbox) => outbox.messages).pipe(
    Effect.map((all) => all.filter((m): m is Extract<AuthMessage, { _tag: T }> => m._tag === tag)),
  );

/** The token in the link of an email. */
const tokenOf = (url: string) => new URL(url).searchParams.get("token") ?? "";

/** Mail goes out in the background: waits for the message to `to`. */
const mailTo = <T extends AuthMessage["_tag"]>(tag: T, to: string) =>
  sent(tag).pipe(
    Effect.map((all) => all.find((m) => m.to === to)),
    Effect.filterOrFail(
      (found) => found !== undefined,
      () => "not yet" as const,
    ),
    Effect.retry({ times: 100, schedule: Schedule.spaced("20 millis") }),
  );

describe("signing up and in with a password", () => {
  it.live(
    "an address is confirmed before the first sign-in, by posting the link's token; opening the link does nothing",
    () =>
      Effect.gen(function* () {
        const email = `confirm-${unique()}@example.test`;
        const signedUp = yield* postJson("/api/auth/sign-up/email", {
          name: "Synthetic",
          email,
          password,
        });
        assert.strictEqual(signedUp.status, 200);
        const early = yield* postJson("/api/auth/sign-in/email", { email, password });
        assert.strictEqual(early.status, 403);
        const message = yield* mailTo("ConfirmEmail", email);
        assert.match(message.url, /^http:\/\/localhost:8787\/confirm-email\?token=/u);
        const token = tokenOf(message.url);
        const opened = yield* call(
          HttpClientRequest.get(`/api/auth/verify-email?token=${encodeURIComponent(token)}`),
        );
        assert.strictEqual(opened.status, 404);
        const confirmed = yield* postJson("/api/auth/confirm-email", { token });
        assert.strictEqual(confirmed.status, 200);
        const signedIn = yield* postJson("/api/auth/sign-in/email", { email, password });
        assert.strictEqual(signedIn.status, 200);
        assert.include(signedIn.cookie, "peal.session_token=");
      }).pipe(Effect.provide(served({ AUTH_REQUIRE_EMAIL_VERIFICATION: "true" }))),
  );

  it.live(
    "a password reset is mailed as a link to the web app's page, and never says whether the address has an account",
    () =>
      Effect.gen(function* () {
        const address = `reset-known-${unique()}@example.test`;
        yield* postJson("/api/auth/sign-up/email", { name: "Synthetic", email: address, password });
        const asked = yield* postJson("/api/auth/request-password-reset", { email: address });
        const unknown = yield* postJson("/api/auth/request-password-reset", {
          email: `nobody-${unique()}@example.test`,
        });
        assert.strictEqual(asked.status, 200);
        assert.strictEqual(unknown.status, asked.status);
        assert.deepStrictEqual(unknown.body, asked.body);
        const message = yield* mailTo("ResetPassword", address);
        assert.match(message.url, /^http:\/\/localhost:8787\/reset-password\?token=/u);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "Better Auth's routes Peal does not serve answer 404, and each names a route it has",
    () =>
      Effect.gen(function* () {
        const auth = yield* Auth;
        const instance = yield* auth.auth.pipe(
          Effect.provide(RuntimeContext.phantom),
          Effect.scoped,
        );
        const served = new Set(
          Object.values(instance.api as Record<string, { readonly path?: string }>).map(
            (endpoint) => endpoint.path,
          ),
        );
        for (const path of disabledPaths) {
          assert.isTrue(served.has(path), `${path} is not a route of Better Auth's`);
          const answer = yield* postJson(`/api/auth${path}`, {});
          assert.strictEqual(answer.status, 404, path);
        }
      }).pipe(Effect.provide(served())),
  );

  it.live("sign-in attempts from one address are limited, through the shared storage", () =>
    Effect.gen(function* () {
      const email = `limited-${unique()}@example.test`;
      const from = { "x-forwarded-for": "198.51.100.7" };
      const statuses: Array<number> = [];
      for (let attempt = 0; attempt < 5; attempt++) {
        statuses.push(
          (yield* postJson(
            "/api/auth/sign-in/email",
            { email, password: "wrong-password-synthetic" },
            from,
          )).status,
        );
      }
      assert.include(statuses, 429);
      // Another address is not held back.
      const other = yield* postJson(
        "/api/auth/sign-in/email",
        { email, password: "wrong-password-synthetic" },
        { "x-forwarded-for": "198.51.100.8" },
      );
      assert.notStrictEqual(other.status, 429);
    }).pipe(Effect.provide(served({ AUTH_RATE_LIMIT: "true" }))),
  );

  it.live("with a captcha key, signing up and in needs the captcha's answer", () =>
    Effect.gen(function* () {
      const email = `captcha-${unique()}@example.test`;
      const up = yield* postJson("/api/auth/sign-up/email", { name: "Synthetic", email, password });
      assert.strictEqual(up.status, 400);
      const inn = yield* postJson("/api/auth/sign-in/email", { email, password });
      assert.strictEqual(inn.status, 400);
    }).pipe(
      Effect.provide(
        served({
          TURNSTILE_SECRET_KEY: "synthetic-turnstile-secret",
          TURNSTILE_VERIFY_URL: "http://127.0.0.1:9/siteverify",
        }),
      ),
    ),
  );
});

describe("sign-up by invitation", () => {
  it.live(
    "the first account is admitted, then only someone an invitation went to, who joins by accepting it",
    () =>
      Effect.gen(function* () {
        const workspace = `ws-${unique()}`;
        // The server's first account: admitted.
        const owner = yield* openWorkspace(workspace, `first-${unique()}`);
        const invitee = `invited-${unique()}@example.test`;
        const refused = yield* postJson("/api/auth/sign-up/email", {
          name: "Synthetic",
          email: invitee,
          password,
        });
        assert.strictEqual(refused.status, 403);
        assert.strictEqual(refused.body.code, "SIGN_UP_BY_INVITATION");

        const access = yield* AccessApi.Client;
        const invitationId = InvitationId.make(`inv_${unique()}${unique()}`);
        yield* access.Invite(
          {
            workspaceId: WorkspaceId.make(workspace),
            invitationId,
            invitee: Invitee.plain(inviteeSubject(invitationId), invitee),
            role: "editor",
          },
          { headers: Headers.fromInput(browser(owner, workspace)), consistency: "strong" },
        );
        const message = yield* mailTo("Invitation", invitee);
        assert.strictEqual(message.url, `http://localhost:8787/invitations/${invitationId}`);
        assert.strictEqual(message.workspaceName, `Workspace ${workspace}`);

        // Another invitation id, or another address, is refused the same.
        const wrong = yield* postJson(
          "/api/auth/sign-up/email",
          { name: "Synthetic", email: `other-${unique()}@example.test`, password },
          { "peal-invitation": invitationId },
        );
        assert.strictEqual(wrong.status, 403);
        const joined = yield* postJson(
          "/api/auth/sign-up/email",
          { name: "Synthetic", email: invitee, password },
          { "peal-invitation": invitationId },
        );
        assert.strictEqual(joined.status, 200);
        // Unconfirmed, the address may not accept yet: the same answer as no invitation.
        const unconfirmed = yield* postJson(
          `/api/invitations/${invitationId}/accept`,
          {},
          { cookie: joined.cookie },
        );
        assert.strictEqual(unconfirmed.status, 404);
        const confirmed = yield* postJson("/api/auth/confirm-email", {
          token: tokenOf((yield* mailTo("ConfirmEmail", invitee)).url),
        });
        assert.strictEqual(confirmed.status, 200);
        const accepted = yield* postJson(
          `/api/invitations/${invitationId}/accept`,
          {},
          { cookie: confirmed.cookie },
        );
        assert.strictEqual(accepted.status, 200, JSON.stringify(accepted.body));
        const members = yield* access.Members.get(WorkspaceId.make(workspace), {
          headers: Headers.fromInput(browser(owner, workspace)),
        });
        assert.strictEqual(
          Object.values(members?.members ?? {}).filter((role) => role === "editor").length,
          1,
        );
        // Accepted once: its link no longer works.
        const again = yield* postJson(
          `/api/invitations/${invitationId}/accept`,
          {},
          { cookie: confirmed.cookie },
        );
        assert.strictEqual(again.status, 404);
      }).pipe(Effect.provide(served({ PEAL_SIGN_UP: "invitation" }))),
  );

  it.live(
    "two people signing up at once on a server with no account yet: one is its first account, the other is refused",
    () =>
      Effect.gen(function* () {
        const signUps = yield* Effect.forEach(
          [`first-a-${unique()}@example.test`, `first-b-${unique()}@example.test`],
          (email) => postJson("/api/auth/sign-up/email", { name: "Synthetic", email, password }),
          { concurrency: "unbounded" },
        );
        assert.deepStrictEqual(signUps.map((answer) => answer.status).toSorted(byText), [200, 403]);
        // The one admitted, trying again (a form sent twice), is still the one the server waits for.
        const admitted = signUps.findIndex((answer) => answer.status === 200);
        const refused = signUps[1 - admitted];
        assert.strictEqual(refused?.body.code, "SIGN_UP_BY_INVITATION");
      }).pipe(Effect.provide(served({ PEAL_SIGN_UP: "invitation" }))),
  );

  it.live(
    "a first sign-up the server refused holds the place: its address tries again and gets in, another is refused",
    () =>
      Effect.gen(function* () {
        const first = `first-${unique()}@example.test`;
        // Its password too short: refused after the gate, which it passed.
        const tooShort = yield* postJson("/api/auth/sign-up/email", {
          name: "Synthetic",
          email: first,
          password: "short",
        });
        assert.strictEqual(tooShort.status, 400);
        const other = yield* postJson("/api/auth/sign-up/email", {
          name: "Synthetic",
          email: `other-${unique()}@example.test`,
          password,
        });
        assert.strictEqual(other.status, 403);
        assert.strictEqual(other.body.code, "SIGN_UP_BY_INVITATION");
        const again = yield* postJson("/api/auth/sign-up/email", {
          name: "Synthetic",
          email: first.toUpperCase(),
          password,
        });
        assert.strictEqual(again.status, 200);
      }).pipe(Effect.provide(served({ PEAL_SIGN_UP: "invitation" }))),
  );

  it.effect("an expired pending invitation is refused by the sign-up gate", () =>
    Effect.gen(function* () {
      const addresses = yield* InviteeAddresses;
      const email = `expired-${unique()}@example.test`;
      const digest = yield* addresses.digestOf(email);
      const now = yield* DateTime.now;
      const expiredId = InvitationId.make(`inv_${unique()}exp`);
      const activeId = InvitationId.make(`inv_${unique()}act`);
      const fakeAccess = Layer.succeed(AccessInternalApi.Client, {
        Standing: { get: () => Effect.succeed(null) },
        Invitations: {
          get: (id: InvitationId) => {
            if (id === expiredId) {
              return Effect.succeed({
                _tag: "Pending" as const,
                workspaceId: WorkspaceId.make("ws-1"),
                addressDigest: digest,
                role: "editor" as const,
                expiresAt: DateTime.subtract(now, { minutes: 1 }),
              });
            }
            if (id === activeId) {
              return Effect.succeed({
                _tag: "Pending" as const,
                workspaceId: WorkspaceId.make("ws-1"),
                addressDigest: digest,
                role: "editor" as const,
                expiresAt: DateTime.add(now, { hours: 1 }),
              });
            }
            return Effect.succeed({ _tag: "Unknown" as const });
          },
        },
      } as never);
      const memberships = yield* Effect.provide(
        Memberships,
        MembershipsLive.pipe(Layer.provide(fakeAccess)),
      );
      const expiredInvited = yield* memberships.invited(email, expiredId);
      assert.isFalse(expiredInvited);
      const activeInvited = yield* memberships.invited(email, activeId);
      assert.isTrue(activeInvited);
    }).pipe(Effect.provide(InviteeAddressesLive(inMemorySecret))),
  );
});

describe("the command line's sign-in and OAuth discovery", () => {
  it.live(
    "the discovery documents name the issuer, the device endpoint and the API's resource",
    () =>
      Effect.gen(function* () {
        const server = yield* call(
          HttpClientRequest.get("/.well-known/oauth-authorization-server/api/auth"),
        );
        assert.strictEqual(server.status, 200);
        assert.strictEqual(server.body.issuer, "http://localhost:8787/api/auth");
        assert.strictEqual(
          server.body.device_authorization_endpoint,
          "http://localhost:8787/api/auth/device/code",
        );
        const api = yield* call(HttpClientRequest.get("/.well-known/oauth-protected-resource/api"));
        assert.deepInclude(api.body, {
          resource: "http://localhost:8787/api",
          authorization_servers: ["http://localhost:8787/api/auth"],
        });
        assert.include(api.body.scopes_supported, "workspace:ads");
        const mcp = yield* call(HttpClientRequest.get("/.well-known/oauth-protected-resource/mcp"));
        assert.strictEqual(mcp.body.resource, "http://localhost:8787/mcp");
        assert.notInclude(mcp.body.scopes_supported, "workspace:ads");
        // The public address, `/api/mcp`, is a resource of its own, named as clients reach it.
        const publicMcp = yield* call(
          HttpClientRequest.get("/.well-known/oauth-protected-resource/api/mcp"),
        );
        assert.strictEqual(publicMcp.status, 200);
        assert.deepInclude(publicMcp.body, {
          resource: "http://localhost:8787/api/mcp",
          authorization_servers: ["http://localhost:8787/api/auth"],
        });
        assert.include(publicMcp.body.scopes_supported, "offline_access");
        assert.notInclude(publicMcp.body.scopes_supported, "workspace:ads");

        // Root fallbacks for MCP 2025-03-26 / RFC 9728 root discovery clients.
        const rootResource = yield* call(
          HttpClientRequest.get("/.well-known/oauth-protected-resource"),
        );
        assert.strictEqual(rootResource.status, 200);
        assert.strictEqual(rootResource.body.resource, "http://localhost:8787/api/mcp");

        const rootAuthServer = yield* call(
          HttpClientRequest.get("/.well-known/oauth-authorization-server"),
        );
        assert.strictEqual(rootAuthServer.status, 200);
        assert.strictEqual(rootAuthServer.body.issuer, "http://localhost:8787/api/auth");

        // OpenAI Apps domain challenge returns 404 when unconfigured.
        const missingChallenge = yield* call(
          HttpClientRequest.get("/.well-known/openai-apps-challenge"),
        );
        assert.strictEqual(missingChallenge.status, 404);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "the device grant: the terminal's code, approved in the browser, gives a token that acts in the workspace named",
    () =>
      Effect.gen(function* () {
        const workspace = `ws-${unique()}`;
        const owner = yield* openWorkspace(workspace, `cli-${unique()}`);
        const resource = "http://localhost:8787/api";
        const scope =
          "offline_access workspace:read workspace:write workspace:publish workspace:ads";
        const started = yield* postForm("/api/auth/device/code", {
          client_id: "peal-cli",
          scope,
          resource,
        });
        assert.strictEqual(started.status, 200, JSON.stringify(started.body));
        const grant = {
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: started.body.device_code,
          client_id: "peal-cli",
          resource,
        };
        const verifying = yield* call(
          HttpClientRequest.get(
            `/api/auth/device?user_code=${encodeURIComponent(started.body.user_code)}`,
          ),
          { cookie: owner.cookie, origin },
        );
        assert.strictEqual(verifying.status, 200, JSON.stringify(verifying.body));
        const approved = yield* postJson(
          "/api/auth/device/approve",
          { userCode: started.body.user_code },
          { cookie: owner.cookie },
        );
        assert.strictEqual(approved.status, 200, JSON.stringify(approved.body));
        const tokens = yield* postForm("/api/auth/oauth2/token", grant);
        assert.strictEqual(tokens.status, 200, JSON.stringify(tokens.body));
        assert.isString(tokens.body.refresh_token);
        const bearer = { authorization: `Bearer ${tokens.body.access_token}` };
        assert.strictEqual(
          (yield* call(HttpClientRequest.get("/api/v1/links/status"), {
            ...bearer,
            "peal-workspace": workspace,
          })).status,
          200,
        );
        // Its person is not in another workspace: not found, as for anyone.
        assert.strictEqual(
          (yield* call(HttpClientRequest.get("/api/v1/links/status"), {
            ...bearer,
            "peal-workspace": `ws-${unique()}`,
          })).status,
          404,
        );
        // A forged token is refused.
        assert.strictEqual(
          (yield* call(HttpClientRequest.get("/api/v1/links/status"), {
            authorization: "Bearer synthetic.not.a-token",
            "peal-workspace": workspace,
          })).status,
          401,
        );
        // It renews.
        const renewed = yield* postForm("/api/auth/oauth2/token", {
          grant_type: "refresh_token",
          refresh_token: tokens.body.refresh_token,
          client_id: "peal-cli",
          resource,
        });
        assert.strictEqual(renewed.status, 200);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "an unbound OAuth token without workspace:* scope cannot enumerate workspaces or enter a workspace",
    () =>
      Effect.gen(function* () {
        const workspace = `ws-${unique()}`;
        const owner = yield* openWorkspace(workspace, `scope-${unique()}`);
        const resource = "http://localhost:8787/api";
        const auth = yield* Auth;
        const instance = yield* auth.auth.pipe(
          Effect.provide(RuntimeContext.phantom),
          Effect.scoped,
        );
        const context = yield* Effect.promise(() => instance.$context);
        const identityClientId = `identity-only-${unique()}`;
        const now = new Date();
        yield* Effect.promise(async () => {
          await context.adapter.create({
            model: "oauthClient",
            data: {
              clientId: identityClientId,
              name: "Identity Only Client",
              redirectUris: ["https://client.example/callback"],
              grantTypes: ["urn:ietf:params:oauth:grant-type:device_code"],
              tokenEndpointAuthMethod: "none",
              scopes: ["openid", "email"],
              skipConsent: true,
              disabled: false,
              createdAt: now,
              updatedAt: now,
            },
          });
          await context.adapter.create({
            model: "oauthClientResource",
            data: {
              clientId: identityClientId,
              resourceId: resource,
              createdAt: now,
            },
          });
        });
        const issueDeviceToken = (clientId: string, scope: string) =>
          Effect.gen(function* () {
            const started = yield* postForm("/api/auth/device/code", {
              client_id: clientId,
              scope,
              resource,
            });
            assert.strictEqual(started.status, 200, JSON.stringify(started.body));
            yield* call(
              HttpClientRequest.get(
                `/api/auth/device?user_code=${encodeURIComponent(started.body.user_code)}`,
              ),
              { cookie: owner.cookie, origin },
            );
            const approved = yield* postJson(
              "/api/auth/device/approve",
              { userCode: started.body.user_code },
              { cookie: owner.cookie },
            );
            assert.strictEqual(approved.status, 200, JSON.stringify(approved.body));
            const tokens = yield* postForm("/api/auth/oauth2/token", {
              grant_type: "urn:ietf:params:oauth:grant-type:device_code",
              device_code: started.body.device_code,
              client_id: clientId,
              resource,
            });

            assert.strictEqual(tokens.status, 200, JSON.stringify(tokens.body));
            return String(tokens.body.access_token);
          });

        const identityOnly = yield* issueDeviceToken(identityClientId, "openid email");
        const adsOnly = yield* issueDeviceToken("peal-cli", "workspace:ads");
        const access = yield* AccessApi.Client;
        for (const token of [identityOnly, adsOnly]) {
          const refusedList = yield* access
            .Workspaces({}, { headers: Headers.fromInput({ authorization: `Bearer ${token}` }) })
            .pipe(Effect.flip);
          assert.strictEqual(refusedList._tag, "Unauthorized");
          assert.strictEqual(
            (yield* call(HttpClientRequest.get("/api/v1/links/status"), {
              authorization: `Bearer ${token}`,
              "peal-workspace": workspace,
            })).status,
            401,
          );
        }

        const workspaceReader = yield* issueDeviceToken("peal-cli", "workspace:read");
        const listed = yield* access.Workspaces(
          {},
          { headers: Headers.fromInput({ authorization: `Bearer ${workspaceReader}` }) },
        );
        assert.deepStrictEqual(
          listed.workspaces.map((w) => w.workspaceId),
          [workspace],
        );
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "the MCP endpoint refuses a request from a browser page before reading its credential",
    () =>
      Effect.gen(function* () {
        const refused = yield* call(
          HttpClientRequest.post("/mcp").pipe(
            HttpClientRequest.bodyJsonUnsafe({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
          ),
          { origin: "https://elsewhere.example" },
        );
        assert.strictEqual(refused.status, 403);
        assert.strictEqual(refused.body.error.code, -32000);
        const refusedAtPublic = yield* call(
          HttpClientRequest.post("/api/mcp").pipe(
            HttpClientRequest.bodyJsonUnsafe({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
          ),
          { origin: "https://elsewhere.example" },
        );
        assert.strictEqual(refusedAtPublic.status, 403);
        assert.strictEqual(refusedAtPublic.body.error.code, -32000);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "serves the OpenAI Apps domain challenge token and honors MCP_ALLOWED_ORIGINS when configured",
    () =>
      Effect.gen(function* () {
        const challenge = yield* HttpClientRequest.get("/.well-known/openai-apps-challenge").pipe(
          HttpClient.execute,
          Effect.flatMap((res) =>
            Effect.map(res.text, (text) => ({ status: res.status, headers: res.headers, text })),
          ),
        );
        assert.strictEqual(challenge.status, 200);
        assert.strictEqual(challenge.text, "openai-challenge-token-123");
        assert.include(challenge.headers["content-type"] ?? "", "text/plain");

        const preflight = yield* HttpClientRequest.options("/api/mcp").pipe(
          HttpClientRequest.setHeaders({ origin: "https://inspector.example" }),
          HttpClient.execute,
        );
        assert.strictEqual(preflight.status, 204);
        assert.strictEqual(
          preflight.headers["access-control-allow-origin"],
          "https://inspector.example",
        );

        // Authenticated POST with an explicitly allowed Origin must pass both McpOriginGuard and
        // Effect's McpServer.layerHttp allowedOrigins check.
        const wsId = WorkspaceId.make("ws-origin-check");
        const owner = yield* openWorkspace(wsId);
        const credential = yield* keyOf(owner, wsId, ["post:read"]);
        const allowedPost = yield* HttpClientRequest.post("/api/mcp").pipe(
          HttpClientRequest.setHeaders({
            accept: "application/json, text/event-stream",
            origin: "https://inspector.example",
            ...credential,
          }),
          HttpClientRequest.bodyJsonUnsafe({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-11-25",
              capabilities: {},
              clientInfo: { name: "inspector", version: "1.0.0" },
            },
          }),
          HttpClient.execute,
        );
        assert.strictEqual(allowedPost.status, 200);
        assert.strictEqual(
          allowedPost.headers["access-control-allow-origin"],
          "https://inspector.example",
        );

        // Cookie sessions without a Bearer token are refused on `/api/mcp` with HTTP 401.
        const cookieOnly = yield* HttpClientRequest.post("/api/mcp").pipe(
          HttpClientRequest.setHeaders({
            accept: "application/json, text/event-stream",
            ...owner,
          }),
          HttpClientRequest.bodyJsonUnsafe({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
          HttpClient.execute,
        );
        assert.strictEqual(cookieOnly.status, 401);

        const blocked = yield* call(
          HttpClientRequest.post("/api/mcp").pipe(
            HttpClientRequest.bodyJsonUnsafe({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
          ),
          { origin: "https://untrusted.example" },
        );
        assert.strictEqual(blocked.status, 403);
      }).pipe(
        Effect.provide(
          served({
            OPENAI_APPS_CHALLENGE: "openai-challenge-token-123",
            MCP_ALLOWED_ORIGINS: "https://inspector.example",
          }),
        ),
      ),
  );
});

describe("OAuth workspace scope permission mapping", () => {
  it("requires workspace:publish for messages:read, messages:send, and inbox:reply", () => {
    const workspaceId = WorkspaceId.make("ws-oauth-scopes");
    const grantWith = (scopes: ReadonlyArray<string>) =>
      grantedPermissions(
        { clientId: "third-party-app", scopes, workspaceId },
        workspaceId,
        roleTable.owner,
        personOnlyPermissions,
      );

    assert.isTrue(publishingPermissions.has("messages:read"));
    assert.isTrue(publishingPermissions.has("messages:send"));
    assert.isTrue(publishingPermissions.has("inbox:reply"));
    assert.isTrue(publishingPermissions.has("automations:manage"));
    assert.isTrue(publishingPermissions.has("webhooks:manage"));
    assert.deepStrictEqual(scopesFor("messages:read"), ["workspace:publish"]);
    assert.deepStrictEqual(scopesFor("messages:send"), ["workspace:publish"]);
    assert.deepStrictEqual(scopesFor("inbox:reply"), ["workspace:publish"]);
    assert.deepStrictEqual(scopesFor("automations:manage"), ["workspace:publish"]);
    assert.deepStrictEqual(scopesFor("webhooks:manage"), ["workspace:publish"]);
    assert.deepStrictEqual(scopesFor("inbox:read"), ["workspace:read"]);

    // workspace:read-only OAuth app must NOT receive messages:read, messages:send, inbox:reply,
    // automations:manage, or webhooks:manage while still receiving inbox:read and post:read.
    const readOnly = grantWith(["workspace:read"]);
    assert.isTrue(readOnly.includes("inbox:read"));
    assert.isTrue(readOnly.includes("post:read"));
    assert.isFalse(readOnly.includes("messages:read"));
    assert.isFalse(readOnly.includes("messages:send"));
    assert.isFalse(readOnly.includes("inbox:reply"));
    assert.isFalse(readOnly.includes("automations:manage"));
    assert.isFalse(readOnly.includes("webhooks:manage"));

    // workspace:write-only OAuth app (without workspace:publish) must NOT receive them either.
    const writeOnly = grantWith(["workspace:write"]);
    assert.isTrue(writeOnly.includes("inbox:read"));
    assert.isTrue(writeOnly.includes("post:read"));
    assert.isTrue(writeOnly.includes("post:create"));
    assert.isFalse(writeOnly.includes("messages:read"));
    assert.isFalse(writeOnly.includes("messages:send"));
    assert.isFalse(writeOnly.includes("inbox:reply"));
    assert.isFalse(writeOnly.includes("automations:manage"));
    assert.isFalse(writeOnly.includes("webhooks:manage"));

    const readAndWrite = grantWith(["workspace:read", "workspace:write"]);
    assert.isFalse(readAndWrite.includes("messages:read"));
    assert.isFalse(readAndWrite.includes("messages:send"));
    assert.isFalse(readAndWrite.includes("inbox:reply"));

    // OAuth app with workspace:publish receives messages:read, messages:send, and inbox:reply
    // when the user's role holds them (owner/editor), and never when their role lacks them (viewer).
    const publisher = grantWith(["workspace:publish"]);
    assert.isTrue(publisher.includes("inbox:read"));
    assert.isTrue(publisher.includes("post:read"));
    assert.isTrue(publisher.includes("messages:read"));
    assert.isTrue(publisher.includes("messages:send"));
    assert.isTrue(publisher.includes("inbox:reply"));

    const viewerPublisher = grantedPermissions(
      { clientId: "third-party-app", scopes: ["workspace:publish"], workspaceId },
      workspaceId,
      roleTable.viewer,
      personOnlyPermissions,
    );
    assert.isTrue(viewerPublisher.includes("inbox:read"));
    assert.isFalse(viewerPublisher.includes("messages:read"));
    assert.isFalse(viewerPublisher.includes("messages:send"));
    assert.isFalse(viewerPublisher.includes("inbox:reply"));
  });

  it.live(
    "enforces workspace:publish on messages endpoints while allowing inbox:read for workspace:read and workspace:write OAuth tokens",
    () =>
      Effect.gen(function* () {
        const workspace = `ws-${unique()}`;
        const owner = yield* openWorkspace(workspace, `oauth-inbox-${unique()}`);
        const resource = "http://localhost:8787/api";
        const issueDeviceToken = (scope: string) =>
          Effect.gen(function* () {
            const started = yield* postForm("/api/auth/device/code", {
              client_id: "peal-cli",
              scope,
              resource,
            });
            assert.strictEqual(started.status, 200, JSON.stringify(started.body));
            yield* call(
              HttpClientRequest.get(
                `/api/auth/device?user_code=${encodeURIComponent(started.body.user_code)}`,
              ),
              { cookie: owner.cookie, origin },
            );
            const approved = yield* postJson(
              "/api/auth/device/approve",
              { userCode: started.body.user_code },
              { cookie: owner.cookie },
            );
            assert.strictEqual(approved.status, 200, JSON.stringify(approved.body));
            const tokens = yield* postForm("/api/auth/oauth2/token", {
              grant_type: "urn:ietf:params:oauth:grant-type:device_code",
              device_code: started.body.device_code,
              client_id: "peal-cli",
              resource,
            });

            assert.strictEqual(tokens.status, 200, JSON.stringify(tokens.body));
            return {
              authorization: `Bearer ${String(tokens.body.access_token)}`,
              "peal-workspace": workspace,
            };
          });

        const readHeaders = yield* issueDeviceToken("workspace:read");
        const writeHeaders = yield* issueDeviceToken("workspace:write");
        const publishHeaders = yield* issueDeviceToken("workspace:publish");

        // inbox:read works for workspace:read, workspace:write, and workspace:publish
        for (const headers of [readHeaders, writeHeaders, publishHeaders]) {
          const contacts = yield* call(HttpClientRequest.get("/api/v1/contacts"), headers);
          assert.strictEqual(contacts.status, 200, JSON.stringify(contacts.body));
        }

        // messages:read is rejected (403 missingPermission) for workspace:read and workspace:write
        for (const headers of [readHeaders, writeHeaders]) {
          const broadcasts = yield* call(HttpClientRequest.get("/api/v1/broadcasts"), headers);
          assert.strictEqual(broadcasts.status, 403, JSON.stringify(broadcasts.body));
          assert.deepInclude(broadcasts.body, {
            code: "forbidden",
            reason: "missingPermission",
            permission: "messages:read",
          });
        }

        // workspace:publish grants messages:read
        const publishBroadcasts = yield* call(
          HttpClientRequest.get("/api/v1/broadcasts"),
          publishHeaders,
        );
        assert.strictEqual(publishBroadcasts.status, 200, JSON.stringify(publishBroadcasts.body));
      }).pipe(Effect.provide(served())),
  );
});

describe("staff", () => {
  it.live("with PEAL_STAFF_TWO_STEP, staff without a second step are told to turn it on", () =>
    Effect.gen(function* () {
      const desk = yield* signUp(`staff-${unique()}`);
      const auth = yield* Auth;
      const instance = yield* auth.auth.pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);
      const context = yield* Effect.promise(() => instance.$context);
      yield* Effect.promise(() =>
        context.internalAdapter.updateUser(desk.userId, { role: "admin" }),
      );
      const refused = yield* call(
        HttpClientRequest.post("/staff/short-links/DisableLink").pipe(
          HttpClientRequest.bodyJsonUnsafe({
            input: { code: "Abc1234", reason: "Reported as phishing" },
          }),
        ),
        browser(desk),
      );
      assert.strictEqual(refused.status, 403);
      assert.strictEqual(refused.body._tag, "SecondStepRequired");
    }).pipe(Effect.provide(served({ PEAL_STAFF_TWO_STEP: "true" }))),
  );
});

describe("social provider sign-in", () => {
  it("resolves sign-in methods for Better Auth 1.7 /callback/:id routes", () => {
    assert.strictEqual(signInMethodOf("/callback/:id", "google"), "google");
    assert.strictEqual(signInMethodOf("/callback/google"), "google");
    assert.strictEqual(signInMethodOf("/callback/:id"), null);
    assert.strictEqual(signInMethodOf("/oauth2/callback/oidc"), "oidc");
    assert.strictEqual(signInMethodOf("/sign-in/email"), "email");
  });

  it.live("starts Google sign-in via /api/auth/sign-in/social with /api/auth/callback/google", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const issuer = yield* Effect.acquireRelease(
          Effect.promise(
            () =>
              new Promise<{ readonly server: http.Server; readonly url: string }>((resolve) => {
                const server = http.createServer((req, res) => {
                  const address = server.address();
                  const port = address !== null && !Predicate.isString(address) ? address.port : 0;
                  const base = `http://127.0.0.1:${port}`;
                  if (req.url === "/.well-known/openid-configuration") {
                    res.writeHead(200, { "content-type": "application/json" });
                    res.end(
                      JSON.stringify({
                        issuer: base,
                        authorization_endpoint: `${base}/authorize`,
                        token_endpoint: `${base}/token`,
                        jwks_uri: `${base}/jwks`,
                        id_token_signing_alg_values_supported: ["RS256"],
                      }),
                    );
                    return;
                  }
                  if (req.url === "/jwks") {
                    res.writeHead(200, { "content-type": "application/json" });
                    res.end(JSON.stringify({ keys: [] }));
                    return;
                  }
                  res.writeHead(404);
                  res.end();
                });
                server.listen(0, "127.0.0.1", () => {
                  const address = server.address();
                  const port = address !== null && !Predicate.isString(address) ? address.port : 0;
                  resolve({ server, url: `http://127.0.0.1:${port}` });
                });
              }),
          ),
          ({ server }) =>
            Effect.promise(
              () =>
                new Promise<void>((resolve) => {
                  server.close(() => resolve());
                }),
            ),
        );

        yield* Effect.gen(function* () {
          const settings = yield* call(HttpClientRequest.get("/api/sign-in-settings"));
          assert.strictEqual(settings.status, 200);
          assert.deepStrictEqual(settings.body.signInProviders, [{ id: "google", name: "Google" }]);

          const started = yield* call(
            HttpClientRequest.post("/api/auth/sign-in/social").pipe(
              HttpClientRequest.bodyJsonUnsafe({
                provider: "google",
                callbackURL: "/login?next=%2F&from=provider",
                errorCallbackURL: "/login?next=%2F&from=provider",
                disableRedirect: true,
              }),
            ),
            { origin },
          );
          assert.strictEqual(started.status, 200, JSON.stringify(started.body));
          assert.strictEqual(started.body.redirect, false);
          assert.isTrue(Predicate.isString(started.body.url));
          const authorizeUrl = new URL(String(started.body.url));
          assert.strictEqual(
            `${authorizeUrl.origin}${authorizeUrl.pathname}`,
            `${issuer.url}/authorize`,
          );
          assert.strictEqual(authorizeUrl.searchParams.get("client_id"), "synthetic-google-client");
          assert.strictEqual(
            authorizeUrl.searchParams.get("redirect_uri"),
            `${origin}/api/auth/callback/google`,
          );
        }).pipe(
          Effect.provide(
            served({
              GOOGLE_SIGN_IN_CLIENT_ID: "synthetic-google-client",
              GOOGLE_SIGN_IN_CLIENT_SECRET: "synthetic-google-secret",
              GOOGLE_SIGN_IN_ISSUER: issuer.url,
            }),
          ),
        );
      }),
    ),
  );
});
