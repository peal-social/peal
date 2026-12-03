import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { InvitationId } from "peal-domain-access/Invitation/Invitation.id";
import { Invitee, inviteeSubject } from "peal-domain-access/Invitation/Invitee";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Auth, AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { signInMethodOf } from "../src/Auth/AuthOptions.ts";
import { maxClientErrorBytes, redacted, reportsPerMinute } from "../src/ClientErrors.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, openWorkspace, origin } from "./accounts.ts";
import { ports } from "./support.ts";

// The routes the web app reads beside the Domain protocol, over every model
// in memory: the sign-in settings, the way a browser last signed in, the
// invitations waiting for a person, the error reports, and the short
// link's not-found answer. Synthetic people and text only.

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
          PEAL_SIGN_UP: "invitation",
          INDEX_DATABASE_URL: "postgres://unused",
        }),
      ),
    ),
  );
};

const call = (
  method: "GET" | "POST",
  path: string,
  headers: Record<string, string> = {},
  body?: string,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request =
      body === undefined ? base : HttpClientRequest.bodyText(base, body, "application/json");
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;
    const json: any = text === "" ? undefined : JSON.parse(text);
    return { status: response.status, cookies: response.headers["set-cookie"] ?? "", body: json };
  }).pipe(Effect.orDie);

const report = {
  digest: null,
  kind: "uncaught" as const,
  message: "Failed for someone@example.test with peal_synthetic_key",
  path: "/ws/123e4567-e89b-12d3-a456-426614174000/posts",
  release: "synthetic",
  route: "/[workspaceId]/posts",
  stack: null,
  userAgent: "Mozilla/5.0",
};

describe("the web app's routes beside the protocol", () => {
  it.live(
    "tell who may sign up, and the providers, to anyone: open while the server has no account, by invitation after",
    () =>
      Effect.gen(function* () {
        const first = yield* call("GET", "/api/sign-in-settings");
        assert.strictEqual(first.status, 200);
        assert.deepStrictEqual(first.body, {
          signUp: "open",
          signInProviders: [],
          turnstileSiteKey: null,
        });
        yield* openWorkspace("ws-web-routes-settings");
        const after = yield* call("GET", "/api/sign-in-settings");
        assert.strictEqual(after.body.signUp, "invitation");
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "set the cookie of the way a browser last signed in, and show a person the invitations waiting for their address",
    () =>
      Effect.gen(function* () {
        const owner = yield* openWorkspace("ws-web-routes");
        const access = yield* AccessApi.Client;
        const invitationId = InvitationId.make("inv_webroutes1");
        yield* access.Invite(
          {
            workspaceId: WorkspaceId.make("ws-web-routes"),
            invitationId,
            invitee: Invitee.plain(inviteeSubject(invitationId), "Invitee-Web@Example.test"),
            role: "editor",
          },
          { headers: browser(owner, "ws-web-routes"), consistency: "strong" },
        );
        // The invitee signs up (the server lets in someone an invitation went to) with the invitation's header.
        const signedUp = yield* call(
          "POST",
          "/api/auth/sign-up/email",
          { origin, "peal-invitation": invitationId },
          JSON.stringify({
            name: "invitee-web",
            email: "invitee-web@example.test",
            password: "synthetic-password-for-tests",
          }),
        );
        assert.strictEqual(signedUp.status, 200);
        assert.include(signedUp.cookies, "peal.last-sign-in=email");
        const cookie = signedUp.cookies
          .split(/,(?=\s*[\w.-]+=)/u)
          .map((line: string) => line.split(";")[0]?.trim())
          .join("; ");
        // Not confirmed yet: nothing waits.
        assert.deepStrictEqual((yield* call("GET", "/api/invitations", { cookie })).body, {
          items: [],
        });
        // Confirmed: the invitation shows, with its workspace's name.
        const auth = yield* Auth;
        const instance = yield* auth.auth.pipe(
          Effect.provide(RuntimeContext.phantom),
          Effect.scoped,
        );
        const context = yield* Effect.promise(() => instance.$context);
        yield* Effect.promise(() =>
          context.internalAdapter.updateUser(signedUp.body.user.id, { emailVerified: true }),
        );
        const waiting = yield* call("GET", "/api/invitations", { cookie });
        assert.strictEqual(waiting.status, 200);
        assert.strictEqual(waiting.body.items.length, 1);
        assert.deepInclude(waiting.body.items[0], {
          invitationId,
          workspaceId: "ws-web-routes",
          workspaceName: "Workspace ws-web-routes",
          role: "editor",
        });
        assert.strictEqual((yield* call("GET", "/api/invitations")).status, 401);
      }).pipe(Effect.provide(served())),
  );

  it.live("take the web app's error reports, bounded, and refuse what is not one", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        (yield* call("POST", "/api/client-errors", {}, JSON.stringify(report))).status,
        204,
      );
      assert.strictEqual(
        (yield* call(
          "POST",
          "/api/client-errors",
          {},
          JSON.stringify({ ...report, kind: "other" }),
        )).status,
        400,
      );
      const large = JSON.stringify({ ...report, stack: "x".repeat(maxClientErrorBytes) });
      assert.strictEqual((yield* call("POST", "/api/client-errors", {}, large)).status, 413);
    }).pipe(Effect.provide(served())),
  );

  it.live(
    "count error reports by the address the edge sets (AUTH_IP_HEADERS), never by a header the client chose",
    () =>
      Effect.gen(function* () {
        // One client, x-forwarded-for as the edge sets it, a new cf-connecting-ip on each report.
        const sent = (n: number) =>
          call(
            "POST",
            "/api/client-errors",
            { "x-forwarded-for": "203.0.113.7", "cf-connecting-ip": `198.51.100.${n}` },
            JSON.stringify(report),
          );
        for (let n = 1; n <= reportsPerMinute; n += 1)
          assert.strictEqual((yield* sent(n)).status, 204);
        assert.strictEqual((yield* sent(reportsPerMinute + 1)).status, 429);
      }).pipe(Effect.provide(served())),
  );

  it.live("answer an unknown short link 404 with its code, as the uptime monitor reads it", () =>
    Effect.gen(function* () {
      const answer = yield* call("GET", "/l/0000000");
      assert.strictEqual(answer.status, 404);
      assert.deepStrictEqual(answer.body, { code: "not_found" });
    }).pipe(Effect.provide(served())),
  );

  it.live(
    "answer the short link at /api/l/<code> too, where the edge's rewrite and the tunnel's route send it",
    () =>
      Effect.gen(function* () {
        const answer = yield* call("GET", "/api/l/0000000");
        assert.strictEqual(answer.status, 404);
        assert.deepStrictEqual(answer.body, { code: "not_found" });
      }).pipe(Effect.provide(served())),
  );
});

describe("an error report as it is logged", () => {
  it("keeps no address, key or id, and no character that would forge a line", () => {
    const kept = redacted({
      ...report,
      message: "for someone@example.test\u001b[31m with peal_synthetic_key",
      userAgent: "a\nb",
    });
    assert.strictEqual(kept.message, "for [email][31m with [key]");
    assert.strictEqual(kept.path, "/ws/:id/posts");
    assert.strictEqual(kept.userAgent, "ab");
  });
});

describe("the way a browser last signed in", () => {
  it("is the provider of a callback, and email for a password, a confirmation or a second step", () => {
    assert.strictEqual(signInMethodOf("/oauth2/callback/google"), "google");
    assert.strictEqual(signInMethodOf("/oauth2/callback/oidc"), "oidc");
    assert.strictEqual(signInMethodOf("/sign-in/email"), "email");
    assert.strictEqual(signInMethodOf("/two-factor/verify-totp"), "email");
    assert.strictEqual(signInMethodOf("/get-session"), null);
  });
});
