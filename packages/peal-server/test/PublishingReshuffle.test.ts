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
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, origin, secretOf, signUp } from "./accounts.ts";
import { ports } from "./support.ts";

// A queue's reshuffle through the server: two posts placed on a queue's
// next free times, the queue's week changed, then reshuffled: each post
// takes the new week's times, in the order of their times, as the member.
// Synthetic ids and text only.

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    PEAL_TEST_ROUTES: "on",
    AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
    INDEX_DATABASE_URL: "postgres://unused",
  }),
);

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

describe("a queue's reshuffle, through the server", () => {
  it.live(
    "moves the queue's waiting posts onto its new week, in the order of their times",
    () =>
      Effect.gen(function* () {
        const name = "reshuffle";
        const owner = yield* signUp(name);
        const workspaceId = WorkspaceId.make(`ws-${name}`);
        const access = yield* AccessApi.Client;
        yield* access
          .CreateWorkspace(
            { workspaceId, name: "Synthetic workspace", slug: Slug.make("reshuffle-workspace") },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const key = yield* secretOf(owner, workspaceId, [
          "social-accounts:read",
          "social-accounts:connect",
          "post:read",
          "post:create",
          "post:update",
          "post:schedule",
        ]);
        const headers = { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin };
        const connected = yield* post("/test/connect", headers, {
          workspaceId,
          platform: "mastodon",
          platformAccountId: "fake-reshuffle",
          handle: "@reshuffle@fake.invalid",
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
        const options = { headers, consistency: "strong" as const };
        const queueId = QueueId.make("queue-reshuffle");
        const timeZone = TimeZone.make("UTC");
        yield* publishing
          .CreateQueue(
            {
              queueId,
              workspaceId,
              isDefault: false,
              name: "Mornings",
              week: [
                { day: "monday", time: { hour: 9, minute: 0 } },
                { day: "tuesday", time: { hour: 9, minute: 0 } },
                { day: "wednesday", time: { hour: 9, minute: 0 } },
                { day: "thursday", time: { hour: 9, minute: 0 } },
                { day: "friday", time: { hour: 9, minute: 0 } },
              ],
              timeZone,
              socialAccountIds: [socialAccountId],
            },
            options,
          )
          .pipe(Effect.orDie);
        const posts = [PostId.make("post-reshuffle-1"), PostId.make("post-reshuffle-2")];
        for (const [index, postId] of posts.entries()) {
          yield* publishing
            .SendPost(
              {
                postId,
                workspaceId,
                content: {
                  parts: [
                    { text: `Synthetic queued post ${index + 1}`, media: [], delaySeconds: 0 },
                  ],
                },
                targets: [
                  { targetId: PostTargetId.make(`${postId}/${socialAccountId}`), socialAccountId },
                ],
                when: { _tag: "NextSlot" },
                queueId,
                allowDuplicate: false,
              },
              options,
            )
            .pipe(Effect.orDie);
        }

        // The week moves to Saturdays and Sundays at noon: the posts keep their times until reshuffled.
        yield* publishing
          .ChangeQueue(
            {
              queueId,
              workspaceId,
              isDefault: false,
              name: "Mornings",
              week: [
                { day: "saturday", time: { hour: 12, minute: 0 } },
                { day: "sunday", time: { hour: 12, minute: 0 } },
              ],
              timeZone,
              socialAccountIds: [socialAccountId],
            },
            options,
          )
          .pipe(Effect.orDie);
        const reshuffled = yield* publishing
          .ReshuffleQueue({ queueId }, options)
          .pipe(Effect.orDie);
        assert.deepStrictEqual(reshuffled.reply, { moved: 2 });

        const timeOf = (postId: PostId) =>
          waitFor(
            publishing.Details.get(postId, { headers }),
            (state) => state?._tag === "Created" && state.revision === 2,
          ).pipe(
            Effect.map((state) =>
              state?._tag === "Created" && state.status._tag === "Scheduled"
                ? state.status.schedule.at
                : null,
            ),
          );
        const times = yield* Effect.forEach(posts, timeOf, { concurrency: 1 });
        for (const at of times) {
          assert.isNotNull(at);
          if (at === null) return;
          const date = DateTime.toDateUtc(at);
          assert.strictEqual(date.getUTCHours(), 12);
          assert.include([0, 6], date.getUTCDay());
        }
        const [one, two] = times;
        if (one !== null && one !== undefined && two !== null && two !== undefined)
          assert.isTrue(DateTime.isLessThan(one, two));

        // Made again, nothing moves.
        const again = yield* publishing.ReshuffleQueue({ queueId }, options).pipe(Effect.orDie);
        assert.deepStrictEqual(again.reply, { moved: 0 });
      }).pipe(Effect.provide(served())),
    30_000,
  );
});
