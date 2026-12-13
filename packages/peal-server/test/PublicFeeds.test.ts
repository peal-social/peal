import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Dns from "effect/net/Dns";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outboundGuard } from "../src/Outbound/OutboundGuard.ts";
import { PublicHttpOver } from "../src/Outbound/PublicHttp.ts";
import { type Answer as TransportAnswer, Transport } from "../src/Outbound/Transport.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

// End-to-end public HTTP API tests for `/api/v1/feeds`: preview, create, list,
// get, update, move, pause, resume, items, and delete with synthetic RSS and
// JSON Feed responses served in-process.

const rssFeed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Synthetic Dispatch</title>
    <link>https://blog.example/</link>
    <item>
      <guid>item-2</guid>
      <title>Second synthetic note</title>
      <link>https://blog.example/posts/second</link>
      <description>Summary of the second note.</description>
      <pubDate>Mon, 01 Dec 2026 10:00:00 GMT</pubDate>
    </item>
    <item>
      <guid>item-1</guid>
      <title>First synthetic note</title>
      <link>https://blog.example/posts/first</link>
      <description>Summary of the first note.</description>
      <pubDate>Sun, 30 Nov 2026 10:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

const jsonFeed = JSON.stringify({
  version: "https://jsonfeed.org/version/1.1",
  title: "Synthetic JSON Feed",
  home_page_url: "https://mirror.example/",
  items: [
    {
      id: "json-1",
      title: "JSON release note",
      url: "https://mirror.example/json-1",
      content_text: "Details from JSON Feed 1.1.",
      date_published: "2026-12-02T09:00:00Z",
    },
  ],
});

const respond = (body: string, contentType: string): TransportAnswer => ({
  status: 200,
  headers: { "content-type": contentType },
  body: new TextEncoder().encode(body),
  overflowed: false,
});

const fakeFeedHttp = Layer.fresh(PublicHttpOver).pipe(
  Layer.provide(
    outboundGuard({ allowedHosts: new Set(), ownOrigin: new URL("https://peal.test") }),
  ),
  Layer.provide(
    Layer.mergeAll(
      Dns.layerStatic({
        hosts: {
          "blog.example": ["93.184.215.14"],
          "mirror.example": ["93.184.215.15"],
        },
      }).pipe(Layer.orDie),
      Layer.succeed(
        Transport,
        Transport.of({
          exchange: (exchange) => {
            const key = `${exchange.destination.url.host}${exchange.destination.url.pathname}`;
            if (key === "blog.example/rss.xml") {
              return Effect.succeed(respond(rssFeed, "application/rss+xml"));
            }
            if (key === "mirror.example/feed.json") {
              return Effect.succeed(respond(jsonFeed, "application/feed+json"));
            }
            return Effect.succeed({
              status: 404,
              headers: {},
              body: new Uint8Array(),
              overflowed: false,
            });
          },
        }),
      ),
    ),
  ),
);

const served = () => {
  const outside = Layer.merge(outsideInMemory(), fakeFeedHttp);
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outside,
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          STRIPE_SECRET_KEY: "sk_test_synthetic_feeds",
          PEAL_TEST_ROUTES: "on",
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
          INDEX_DATABASE_URL: "postgres://unused",
        }),
      ),
    ),
  );
};

interface Answer {
  readonly status: number;
  readonly body: any;
}

const call = <T = undefined>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  headers: Record<string, string>,
  body?: T,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request = body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body);
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;

    return {
      status: response.status,
      body: text === "" ? undefined : JSON.parse(text),
    } satisfies Answer;
  }).pipe(Effect.orDie);

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 200 }),
    Effect.tap((final) =>
      done(final)
        ? Effect.void
        : Effect.die(new Error(`condition never met: ${JSON.stringify(final)}`)),
    ),
  );

describe("public API automated feeds", () => {
  it.live(
    "previews, creates, lists, updates, moves, pauses, resumes, lists items, and deletes a feed",
    () =>
      Effect.gen(function* () {
        const owner = yield* signUp("feeds-api");
        const workspaceId = WorkspaceId.make("ws-feeds-api");
        const access = yield* AccessApi.Client;
        yield* access
          .CreateWorkspace(
            { workspaceId, name: "Synthetic feeds", slug: slugOf("feeds-api") },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const apiKey = yield* secretOf(owner, workspaceId, [
          "social-accounts:read",
          "social-accounts:connect",
          "post:read",
          "post:create",
          "post:update",
          "post:schedule",
        ]);
        const auth = {
          authorization: `Bearer ${apiKey}`,
          "peal-workspace": workspaceId,
        };

        const connected = yield* call(
          "POST",
          "/test/connect",
          { ...auth, origin },
          {
            workspaceId,
            platform: "mastodon",
            platformAccountId: "synthetic-feed-acc",
            handle: "@synthetic_feed",
          },
        );
        assert.strictEqual(connected.status, 200);
        const socialAccountId: string = connected.body.socialAccountId;
        const socialAccounts = yield* SocialAccountsInternalApi.Client;
        yield* until(
          socialAccounts.Access.get(SocialAccountId.make(socialAccountId)),
          (state) => state?._tag === "Connected",
        );

        // 1. Preview RSS 2.0 feed with custom template.
        const preview = yield* call("POST", "/api/v1/feeds/preview", auth, {
          address: "https://blog.example/rss.xml",
          template: "New: {title} — {link}",
        });
        assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
        assert.strictEqual(preview.body.status, "read", JSON.stringify(preview.body));
        assert.strictEqual(preview.body.title, "Synthetic Dispatch");
        assert.strictEqual(preview.body.items.length, 2);
        assert.strictEqual(
          preview.body.items[0].text,
          "New: Second synthetic note — https://blog.example/posts/second",
        );

        // 2. Preview rejects non-HTTPS address and invalid template placeholders.
        const badAddress = yield* call("POST", "/api/v1/feeds/preview", auth, {
          address: "http://blog.example/rss.xml",
        });
        assert.strictEqual(badAddress.status, 422);
        assert.strictEqual(badAddress.body.code, "feed_address_refused");
        assert.strictEqual(badAddress.body.reason, "notHttps");

        const badTemplate = yield* call("POST", "/api/v1/feeds/preview", auth, {
          address: "https://blog.example/rss.xml",
          template: "{title} {nope}",
        });
        assert.strictEqual(badTemplate.status, 422);
        assert.strictEqual(badTemplate.body.code, "feed_template_invalid");
        assert.strictEqual(badTemplate.body.reason, "unknownPlaceholder");
        assert.strictEqual(badTemplate.body.placeholder, "nope");

        // 3. Create feed in draft mode.
        const created = yield* call(
          "POST",
          "/api/v1/feeds",
          { ...auth, "idempotency-key": "feed-create-1" },
          {
            address: "https://blog.example/rss.xml",
            mode: { type: "draft" },
            socialAccounts: [{ socialAccountId }],
            template: "{title}\n\n{link}",
          },
        );
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        const feedId: string = created.body.id;
        assert.strictEqual(created.body.address, "https://blog.example/rss.xml");
        assert.strictEqual(created.body.status, "active");
        assert.deepStrictEqual(created.body.mode, { type: "draft" });

        // Wait for initial baseline read to finish and record items as skipped ("existing").
        const itemsRes = yield* until(
          call("GET", `/api/v1/feeds/${feedId}/items`, auth),
          (res) => res.status === 200 && res.body?.items?.length === 2,
        );
        assert.strictEqual(itemsRes.body.items[0].outcome, "skipped");
        assert.strictEqual(itemsRes.body.items[0].reason, "existing");

        // 4. List & get feed.
        const listed = yield* call("GET", "/api/v1/feeds", auth);
        assert.strictEqual(listed.status, 200);
        assert.strictEqual(listed.body.items.length, 1);
        assert.strictEqual(listed.body.items[0].id, feedId);
        assert.strictEqual(listed.body.items[0].title, "Synthetic Dispatch");

        const fetched = yield* call("GET", `/api/v1/feeds/${feedId}`, auth);
        assert.strictEqual(fetched.status, 200);
        assert.strictEqual(fetched.body.baseline, false);

        // 5. Update feed to queue mode (default queue when queueId: null) and new template.
        const updated = yield* call("PUT", `/api/v1/feeds/${feedId}`, auth, {
          mode: { type: "queue", queueId: null },
          socialAccounts: [{ socialAccountId }],
          template: "{title} — {summary}\n{link}",
        });
        assert.strictEqual(updated.status, 200, JSON.stringify(updated.body));
        assert.deepStrictEqual(updated.body.mode, { type: "queue", queueId: null });
        assert.strictEqual(updated.body.template, "{title} — {summary}\n{link}");

        // 6. Move feed to JSON Feed 1.1 address.
        const moved = yield* call("POST", `/api/v1/feeds/${feedId}/move`, auth, {
          address: "https://mirror.example/feed.json",
        });
        assert.strictEqual(moved.status, 200, JSON.stringify(moved.body));
        assert.strictEqual(moved.body.address, "https://mirror.example/feed.json");

        // 7. Pause and resume feed.
        const paused = yield* call("POST", `/api/v1/feeds/${feedId}/pause`, auth);
        assert.strictEqual(paused.status, 200, JSON.stringify(paused.body));
        assert.strictEqual(paused.body.status, "paused");
        assert.isNotNull(paused.body.pausedAt);

        const resumed = yield* call("POST", `/api/v1/feeds/${feedId}/resume`, auth);
        assert.strictEqual(resumed.status, 200, JSON.stringify(resumed.body));
        assert.strictEqual(resumed.body.status, "active");

        // 8. Delete feed -> 204 and GET returns 404 feed_not_found.
        const deleted = yield* call("DELETE", `/api/v1/feeds/${feedId}`, auth);
        assert.strictEqual(deleted.status, 204);

        const gone = yield* call("GET", `/api/v1/feeds/${feedId}`, auth);
        assert.strictEqual(gone.status, 404);
        assert.strictEqual(gone.body.code, "feed_not_found");
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
