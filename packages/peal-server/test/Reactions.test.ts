import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { Delivery } from "peal-domain-shared/WebhookEvents";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { DrizzleStores } from "../src/DrizzleStores.ts";
import { servePeal } from "../src/Http.ts";
import { FakeReceivers } from "../src/Outbound/FakeReceivers.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, origin, secretOf, signUp } from "./accounts.ts";
import { databaseMissing, databaseUrl } from "./stores/support.ts";
import { ports } from "./support.ts";

// What one model tells the others, through the server's ports: each
// reaction acts once, however often the model's policy runs. A workspace's
// endpoint hears its social account connected, a post scheduled and its
// social account disconnected, once each; the post's author is told once
// that it went live. Synthetic ids and text only.

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    PEAL_TEST_ROUTES: "on",
    AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
    INDEX_DATABASE_URL: databaseUrl === "" ? "postgres://unused" : databaseUrl,
  }),
);

const stores = { memory: MemoryStores, postgres: DrizzleStores } as const;

const served = (where: keyof typeof stores) => {
  const host = hostPeal(
    Domain.InMemory,
    stores[where],
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(settings),
  );
};

const post = <T>(path: string, headers: Record<string, string>, body: T) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyJsonUnsafe(body),
    ),
  ).pipe(Effect.orDie);

const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

const Connected = Schema.Struct({ socialAccountId: SocialAccountId });
const readDelivery = Schema.decodeUnknownSync(Schema.toCodecJson(Delivery));

for (const where of ["memory", "postgres"] as const) {
  const available = where === "memory" || databaseUrl !== "";
  describe.skipIf(!available)(
    `what the models tell each other: ${where}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      it.live(
        "a social account connected and disconnected, a post scheduled: each told to the endpoint once; its author told once it went live",
        () =>
          Effect.gen(function* () {
            const name = `told-${where}`;
            const owner = yield* signUp(name);
            const workspaceId = WorkspaceId.make(`ws-${name}`);
            const access = yield* AccessApi.Client;
            yield* access
              .CreateWorkspace(
                { workspaceId, name: "Synthetic workspace", slug: Slug.make(`told-${where}`) },
                { headers: browser(owner), consistency: "strong" },
              )
              .pipe(Effect.orDie);
            const key = yield* secretOf(owner, workspaceId, [
              "social-accounts:read",
              "social-accounts:connect",
              "post:read",
              "post:create",
              "post:schedule",
              "webhooks:read",
              "webhooks:manage",
            ]);
            const headers = {
              authorization: `Bearer ${key}`,
              "peal-workspace": workspaceId,
              origin,
            };

            const created = yield* post("/api/webhooks/endpoints", headers, {
              url: "https://receiver.fake.invalid/told",
              eventTypes: [
                "social_account.connected",
                "social_account.disconnected",
                "post.scheduled",
                "post.published",
              ],
            });
            assert.strictEqual(created.status, 201);

            const connected = yield* post("/test/connect", headers, {
              workspaceId,
              platform: "mastodon",
              platformAccountId: `fake-${name}`,
              handle: `@${name}@fake.invalid`,
            });
            const connectedBody = yield* connected.json;
            const { socialAccountId } = yield* Schema.decodeUnknownEffect(Connected)(
              connectedBody,
            ).pipe(Effect.orDie);
            const socialAccounts = yield* SocialAccountsInternalApi.Client;
            yield* waitFor(
              socialAccounts.Access.get(socialAccountId),
              (state) => state?._tag === "Connected",
            );

            const publishing = yield* PublishingApi.Client;
            const postId = PostId.make(`post-${name}`);
            const now = yield* DateTime.now;
            yield* publishing.SendPost(
              {
                postId,
                workspaceId,
                content: { parts: [{ text: "A synthetic post", media: [], delaySeconds: 0 }] },
                targets: [{ targetId: PostTargetId.make(`target-${name}`), socialAccountId }],
                when: {
                  _tag: "Instant",
                  at: DateTime.add(now, { seconds: 1 }),
                  timeZone: TimeZone.make("UTC"),
                },
                queueId: null,
                allowDuplicate: false,
              },
              { headers, consistency: "strong" },
            );
            yield* waitFor(
              publishing.Details.get(postId, { headers }),
              (state) => state?._tag === "Created" && state.status._tag === "Finished",
            );

            const members = yield* SocialAccountsApi.Client;
            yield* members.DisconnectAccount(
              { accountId: socialAccountId },
              { headers, consistency: "strong" },
            );

            // Each type reached the endpoint once, about this workspace's own ids.
            const receivers = yield* FakeReceivers;
            const mine = receivers.received.pipe(
              Effect.map((all) =>
                all.filter((each) => each.body.includes(workspaceId)).map((each) => each.body),
              ),
            );
            const types = [
              "social_account.connected",
              "post.scheduled",
              "post.published",
              "social_account.disconnected",
            ];
            yield* waitFor(mine, (bodies) =>
              types.every((type) => bodies.some((body) => body.includes(`"${type}"`))),
            );
            yield* Effect.sleep("1 second");
            const bodies = yield* mine;
            for (const type of types) {
              assert.strictEqual(
                bodies.filter((body) => body.includes(`"${type}"`)).length,
                1,
                type,
              );
            }
            assert.ok(
              bodies.every(
                (body) => !body.includes("A synthetic post") && !body.includes(`@${name}`),
              ),
            );
            // Each body, told by publishing's announcements and by its settled round,
            // is exactly the documented body of its type: no field more, none less.
            for (const body of bodies) {
              const told = readDelivery(JSON.parse(body), { onExcessProperty: "error" });
              assert.include(types, told.type);
              assert.strictEqual(told.data.workspaceId, workspaceId);
            }

            // The author hears it went live, once.
            const notifications = yield* NotificationsApi.Client;
            const live = notifications
              .List({ userId: UserId.make(owner.userId) }, { headers: browser(owner) })
              .pipe(
                Effect.map((page) =>
                  page.entries.filter((row) => row.kind._tag === "PostPublished"),
                ),
              );
            yield* waitFor(live, (rows) => rows.length >= 1);
            yield* Effect.sleep("500 millis");
            assert.strictEqual((yield* live).length, 1);
          }).pipe(Effect.provide(served(where))),
        120_000,
      );
    },
  );
}
