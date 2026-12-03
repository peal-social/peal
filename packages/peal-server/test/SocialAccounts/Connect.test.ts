import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { servePeal } from "../../src/Http.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { hostPeal, MemoryStores } from "../../src/PealLive.ts";
import { browser, origin, secretOf, signUp, slugOf } from "../accounts.ts";
import { ports } from "../support.ts";

// The connect routes as the web app reads them, over every model in memory
// and the fake platform: what each platform offers (its ways in and what
// the server does with its accounts), a sign-in through a chosen way in,
// the accounts it connected named by their handles, and a connect link's
// page read by its token alone. Synthetic people, handles and tokens only.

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
        ConfigProvider.fromUnknown({ AUTH_REQUIRE_EMAIL_VERIFICATION: "false" }),
      ),
    ),
  );
};

const call = (
  method: "GET" | "POST",
  path: string,
  headers: Record<string, string>,
  body?: unknown,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request = body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body);
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;
    const json: any = text === "" ? undefined : JSON.parse(text);
    return { status: response.status, body: json };
  }).pipe(Effect.orDie);

/** A person's workspace and an API key of theirs to connect with. */
const opened = (name: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(name);
    const workspaceId = WorkspaceId.make(`ws-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic connecting workspace", slug: slugOf(`connect-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const key = yield* secretOf(owner, workspaceId, [
      "social-accounts:read",
      "social-accounts:connect",
    ]);
    return {
      owner,
      workspaceId,
      headers: { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin },
    };
  });

describe("connecting through the routes", () => {
  it.live(
    "lists each platform's ways in and what the server does with its accounts",
    () =>
      Effect.gen(function* () {
        const { headers } = yield* opened("connect-listing");
        const listing = yield* call("GET", "/api/v1/social-accounts/connect", headers);
        assert.strictEqual(listing.status, 200);
        const byPlatform = new Map<
          string,
          { logins: Array<string>; capabilities: Record<string, unknown> }
        >(listing.body.platforms.map((each: { platform: string }) => [each.platform, each]));
        assert.deepStrictEqual(byPlatform.get("instagram")?.logins, [
          "instagramLogin",
          "facebookLogin",
          "unifiedLogin",
        ]);
        assert.deepStrictEqual(byPlatform.get("linkedin")?.logins, [
          "linkedinProfile",
          "linkedinPage",
        ]);
        assert.deepStrictEqual(byPlatform.get("mastodon")?.logins, []);
        assert.deepInclude(byPlatform.get("mastodon")?.capabilities, {
          posts: true,
          threads: true,
          unpublish: true,
          edit: true,
          postCounts: false,
        });
      }).pipe(Effect.provide(served())),
    30_000,
  );

  it.live(
    "connects through the way in chosen, names the account by its handle, and refuses one the platform has not",
    () =>
      Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("connect-login");
        const page = yield* call(
          "POST",
          "/api/v1/social-accounts/connect/linkedin/secret",
          headers,
          {
            workspaceId,
            identifier: "synthetic-page",
            secret: "synthetic-secret",
            login: "linkedinPage",
          },
        );
        assert.strictEqual(page.status, 200, JSON.stringify(page.body));
        const [account] = page.body.accounts;
        assert.deepStrictEqual(account, {
          socialAccountId: page.body.socialAccountIds[0],
          handle: "@synthetic-page",
          displayName: null,
        });
        const accounts = yield* SocialAccountsApi.Client;
        const details = yield* accounts.Details.get(account.socialAccountId, { headers });
        assert.deepInclude(details, { login: "linkedinPage" });
        // The list carries what the row says of its token and its connection.
        const roster = yield* accounts.Roster.get(workspaceId, { headers }).pipe(
          Effect.repeat({
            schedule: Schedule.spaced("50 millis"),
            until: (read) =>
              (read?.accounts[account.socialAccountId]?.connectedAt ?? null) !== null,
            times: 200,
          }),
        );
        assert.deepInclude(roster?.accounts[account.socialAccountId], {
          reconnectNeeded: false,
          tokenExpiresAt: null,
          login: "linkedinPage",
        });
        // Without a choice, the first way in.
        const profile = yield* call(
          "POST",
          "/api/v1/social-accounts/connect/linkedin/secret",
          headers,
          {
            workspaceId,
            identifier: "synthetic-member",
            secret: "synthetic-secret",
          },
        );
        const first = yield* accounts.Details.get(profile.body.socialAccountIds[0], { headers });
        assert.deepInclude(first, { login: "linkedinProfile" });
        // A way in the platform does not have.
        const refused = yield* call(
          "POST",
          "/api/v1/social-accounts/connect/mastodon/secret",
          headers,
          {
            workspaceId,
            identifier: "synthetic-other",
            secret: "synthetic-secret",
            login: "instagramLogin",
          },
        );
        assert.strictEqual(refused.status, 404);
        assert.deepInclude(refused.body, { _tag: "NotConnectable" });
      }).pipe(Effect.provide(served())),
    30_000,
  );

  it.live(
    "shows a connect link's holder its page by the token alone, and nothing for another token",
    () =>
      Effect.gen(function* () {
        const { owner, workspaceId } = yield* opened("connect-hosted");
        const key = yield* secretOf(owner, workspaceId, [
          "social-accounts:read",
          "social-accounts:connect",
        ]);
        const made = yield* call(
          "POST",
          "/api/v1/connect-links",
          { authorization: `Bearer ${key}` },
          {
            platforms: ["bluesky", "instagram"],
            hours: 2,
          },
        );
        assert.strictEqual(made.status, 200, JSON.stringify(made.body));
        // The token follows the address's #, which a browser never sends.
        const token = new URL(made.body.url).hash.slice(1);
        assert.match(made.body.url, /\/connect\/link#[\w-]+$/u);
        const hosted = yield* call("GET", "/api/connect-links/hosted", {
          "x-connect-link-token": token,
        });
        assert.strictEqual(hosted.status, 200, JSON.stringify(hosted.body));
        assert.deepInclude(hosted.body, {
          status: "open",
          workspaceName: "Synthetic connecting workspace",
          platforms: ["bluesky", "instagram"],
          waiting: ["bluesky", "instagram"],
          reconnecting: false,
        });
        assert.deepStrictEqual(
          hosted.body.connect.map((each: { platform: string; logins: Array<string> }) => [
            each.platform,
            each.logins.length,
          ]),
          [
            ["bluesky", 0],
            ["instagram", 3],
          ],
        );
        // A platform signed in to with a secret, on the page itself: connected, and no longer waiting.
        const secret = yield* call(
          "POST",
          "/api/connect-links/secret",
          { "x-connect-link-token": token },
          {
            platform: "bluesky",
            identifier: "synthetic-holder",
            secret: "synthetic-app-password",
          },
        );
        assert.strictEqual(secret.status, 200, JSON.stringify(secret.body));
        assert.strictEqual(secret.body.accounts[0].handle, "@synthetic-holder");
        const after = yield* call("GET", "/api/connect-links/hosted", {
          "x-connect-link-token": token,
        });
        assert.deepInclude(after.body, { status: "open", waiting: ["instagram"] });
        const twice = yield* call(
          "POST",
          "/api/connect-links/secret",
          { "x-connect-link-token": token },
          {
            platform: "bluesky",
            identifier: "synthetic-holder",
            secret: "synthetic-app-password",
          },
        );
        assert.strictEqual(twice.status, 404);
        const unknown = yield* call("GET", "/api/connect-links/hosted", {
          "x-connect-link-token": "synthetic-not-a-link",
        });
        assert.strictEqual(unknown.status, 404);
        const none = yield* call("GET", "/api/connect-links/hosted", {});
        assert.strictEqual(none.status, 404);
      }).pipe(Effect.provide(served())),
    30_000,
  );
});
