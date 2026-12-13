import { createHmac } from "node:crypto";
import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { AccessState } from "peal-domain-social-accounts/Account/Access.view";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { servePeal } from "../../src/Http.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { hostPeal, MemoryStores } from "../../src/PealLive.ts";
import { signedUser } from "../../src/SocialAccounts/DataDeletionRoutes.ts";
import { TokenVault } from "../../src/SocialAccounts/TokenVault.ts";
import { browser, origin, secretOf, signUp, slugOf } from "../accounts.ts";
import { ports } from "../support.ts";

// Meta's data deletion callback, its deauthorize callback and the status
// page, over every model in memory: a signed request reaches the accounts
// whose token set rests on its user, and nobody else's. Synthetic ids,
// secrets and users only.

const appSecret = "synthetic-meta-app-secret";

/** A signed request as Meta makes one: the payload's HMAC-SHA256, then the payload, both base64url. */
const signedRequestOf = (payload: Schema.JsonObject, secret = appSecret) => {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${createHmac("sha256", secret).update(body).digest("base64url")}.${body}`;
};

describe("a signed request", () => {
  it.effect("names its user when the app's secret signed it, and nobody otherwise", () =>
    Effect.gen(function* () {
      const secret = Redacted.make(appSecret);
      const signed = signedRequestOf({
        algorithm: "HMAC-SHA256",
        user_id: "1001",
        issued_at: 1_790_000_000,
      });
      const validUser = yield* signedUser(signed, secret);
      assert.deepStrictEqual(
        Option.map(validUser, (read) => read.userId),
        Option.some("1001"),
      );
      const wrongSecret = yield* signedUser(
        signedRequestOf({ algorithm: "HMAC-SHA256", user_id: "1001" }, "another"),
        secret,
      );
      assert.isTrue(Option.isNone(wrongSecret));
      const wrongAlgorithm = yield* signedUser(
        signedRequestOf({ algorithm: "plain", user_id: "1001" }),
        secret,
      );
      assert.isTrue(Option.isNone(wrongAlgorithm));
      const malformed = yield* signedUser("not-a-signed-request", secret);
      assert.isTrue(Option.isNone(malformed));
    }),
  );
});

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
          META_APP_ID: "1000000001",
          META_APP_SECRET: appSecret,
          PUBLIC_URL: "https://peal.example.test",
          // The browser's pages come from the app's own origin, which the address above is not.
          TRUSTED_ORIGINS: origin,
          BETTER_AUTH_SECRET: "synthetic-better-auth-secret-for-tests",
        }),
      ),
    ),
  );
};

const call = <T = undefined>(
  method: "GET" | "POST",
  path: string,
  headers: Record<string, string>,
  body?: T,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    let request = base;
    if (body !== undefined) {
      request = Predicate.isString(body)
        ? HttpClientRequest.bodyText(base, body, "application/x-www-form-urlencoded")
        : HttpClientRequest.bodyJsonUnsafe(base, body);
    }
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;

    const json: any = text === "" ? undefined : JSON.parse(text);
    return { status: response.status, body: json };
  }).pipe(Effect.orDie);

/** A Facebook Page connected on the fake platform, its newest token set resting on `user`'s grant. */
const pageOf = (name: string, user: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(name);
    const workspaceId = WorkspaceId.make(`ws-${name}`);
    yield* (yield* AccessApi.Client)
      .CreateWorkspace(
        { workspaceId, name: "Synthetic workspace", slug: slugOf(`deletion-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const key = yield* secretOf(owner, workspaceId, [
      "social-accounts:read",
      "social-accounts:connect",
    ]);
    const headers = { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin };
    const connected = yield* call(
      "POST",
      "/api/v1/social-accounts/connect/facebook/secret",
      headers,
      {
        workspaceId,
        identifier: `synthetic-page-${name}`,
        secret: "synthetic-secret",
      },
    );
    assert.strictEqual(connected.status, 200, JSON.stringify(connected.body));
    const accountId = SocialAccountId.make(connected.body.socialAccountIds[0]);
    // What the Meta adapters keep with a set: the app-scoped user who signed in.
    const generation = yield* (yield* TokenVault).save(
      accountId,
      "facebook",
      { accessToken: "synthetic-page-token", refreshToken: null, grant: user },
      "signIn",
    );
    // The model holds the set the vault now has, as a renewal records it: a callback names that generation.
    yield* (yield* SocialAccountsInternalApi.Client)
      .RecordRenewal({
        accountId,
        generation: Generation.make(generation),
        lifetime: { _tag: "Lasting" },
        scopes: [],
      })
      .pipe(Effect.orDie);
    // The connect answers once the account waits for its place in the plan; billing's admission connects it later.
    yield* reached(accountId, (access) => access?._tag === "Connected");

    return accountId;
  });

/**
 * Waits for the account's `Access` to reach a state, as the view pushes each
 * change: no sleep, no poll. A command another part sends (billing's
 * admission, the route's removals) leaves the test no receipt to wait on.
 */
const reached = (accountId: SocialAccountId, done: (access: AccessState | null) => boolean) =>
  Effect.gen(function* () {
    const internal = yield* SocialAccountsInternalApi.Client;
    const found = yield* internal.Access.watch(accountId).pipe(
      Stream.map((frame) => frame.state),
      Stream.filter(done),
      Stream.runHead,
      Effect.timeout("20 seconds"),
    );
    return yield* Option.match(found, {
      onNone: () => Effect.die(new Error(`the account ${accountId} never reached the state`)),
      onSome: Effect.succeed,
    });
  }).pipe(Effect.orDie);

describe("Meta's data deletion", () => {
  it.live(
    "removes the user's accounts, says where the status shows, and the status names nobody",
    () =>
      Effect.gen(function* () {
        const theirs = yield* pageOf("deletion-theirs", "2001");
        const another = yield* pageOf("deletion-another", "2002");
        const internal = yield* SocialAccountsInternalApi.Client;
        const form = `signed_request=${encodeURIComponent(signedRequestOf({ algorithm: "HMAC-SHA256", user_id: "2001" }))}`;
        const answered = yield* call("POST", "/api/data-deletion/facebook", {}, form);
        assert.strictEqual(answered.status, 200, JSON.stringify(answered.body));
        const code: string = answered.body.confirmation_code;
        assert.strictEqual(answered.body.url, `https://peal.example.test/data-deletion/${code}`);
        yield* reached(theirs, (access) => access?._tag === "Gone");
        assert.strictEqual((yield* internal.Access.get(another))?._tag, "Connected");
        const status = yield* call("GET", `/api/data-deletion/requests/${code}`, {});
        assert.deepInclude(status.body, {
          app: "facebook",
          accountsRemoved: 1,
          confirmationCode: code,
          status: "completed",
        });
        assert.strictEqual(
          (yield* call("GET", "/api/data-deletion/requests/synthetic-unknown", {})).status,
          404,
        );
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live(
    "refuses a request another secret signed, and an app this server has not",
    () =>
      Effect.gen(function* () {
        const forged = `signed_request=${encodeURIComponent(signedRequestOf({ algorithm: "HMAC-SHA256", user_id: "2001" }, "forged"))}`;
        assert.strictEqual(
          (yield* call("POST", "/api/data-deletion/facebook", {}, forged)).status,
          400,
        );
        const threads = `signed_request=${encodeURIComponent(signedRequestOf({ algorithm: "HMAC-SHA256", user_id: "2001" }))}`;
        assert.strictEqual(
          (yield* call("POST", "/api/data-deletion/threads", {}, threads)).status,
          400,
        );
      }).pipe(Effect.provide(served())),
    30_000,
  );

  it.live(
    "marks the user's accounts to reconnect when they remove Peal, and deletes nothing",
    () =>
      Effect.gen(function* () {
        const theirs = yield* pageOf("deauthorize-theirs", "3001");
        const form = `signed_request=${encodeURIComponent(
          signedRequestOf({
            algorithm: "HMAC-SHA256",
            user_id: "3001",
            issued_at: Math.floor(Date.now() / 1000) + 60,
          }),
        )}`;
        assert.strictEqual(
          (yield* call("POST", "/api/data-deletion/facebook/deauthorize", {}, form)).status,
          204,
        );
        yield* reached(theirs, (access) => access?._tag === "Connected" && access.reconnectNeeded);
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
