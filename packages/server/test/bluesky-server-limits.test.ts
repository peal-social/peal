import { describe, expect, it } from "@effect/vitest";
import { PostMetricKey, RecordOrganicPostMetrics, RecordTargetOutcome } from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { maxPlatformPostIdLength } from "@peal/shared/Platforms";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import type { PublishPostInput } from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { BlueskySessionResponseSchema } from "../src/http/oauth/descriptors.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { jsonReply } from "./connection-harness.ts";

const DID = "did:plc:ownserver";
const OWN_POST = `at://${DID}/app.bsky.feed.post/`;

const credentials = {
  accessToken: Redacted.make("jwt"),
  externalAccountId: DID,
  handle: "@own.example",
  serviceUrl: "https://pds.own.example",
};

const textPost: PublishPostInput = {
  credentials,
  media: [],
  targetOptions: { platform: "bluesky" },
  text: "Harbour at dawn",
};

const videoPost: PublishPostInput = {
  ...textPost,
  media: [{ byteSize: 4, mimeType: "video/mp4", url: "https://media.example/a.mp4" }],
};

const withBluesky = (onOutbound: Parameters<typeof PublicHttpFake>[0]) =>
  Effect.map(SocialAdapterRegistry, (registry) => registry.get("bluesky")).pipe(
    Effect.provide(SocialAdapterRegistryLive.pipe(Layer.provide(PublicHttpFake(onOutbound)))),
  );

const refusedReplies = {
  "a collection that is not posts": { cid: "cid1", uri: `at://${DID}/app.bsky.feed.like/1` },
  "a content ID of 1 MB": { cid: "c".repeat(1_000_000), uri: `${OWN_POST}1` },
  "a record key of 1.9 MB": { cid: "cid1", uri: `${OWN_POST}${"k".repeat(1_900_000)}` },
  "a record key of 513 characters": { cid: "cid1", uri: `${OWN_POST}${"k".repeat(513)}` },
  "another account's post": { cid: "cid1", uri: "at://did:plc:other/app.bsky.feed.post/1" },
  "more path after the record key": { cid: "cid1", uri: `${OWN_POST}1/2` },
  "no address": { cid: "cid1", uri: "" },
};

describe("addresses a Bluesky server returns", () => {
  for (const [name, reply] of Object.entries(refusedReplies)) {
    it.live(`does not keep ${name}`, () =>
      Effect.gen(function* () {
        const adapter = yield* withBluesky(() => jsonReply(reply));
        const failure = yield* adapter.publish(textPost).pipe(Effect.flip);

        // The post may exist, so it must not be sent again.
        expect(failure.kind).toBe("network_error");
        expect(failure.reason.length).toBeLessThan(200);
      }),
    );
  }

  it.live("keeps the longest record key the protocol allows", () =>
    Effect.gen(function* () {
      const recordKey = "k".repeat(512);
      const adapter = yield* withBluesky(() =>
        jsonReply({ cid: "cid1", uri: `${OWN_POST}${recordKey}` }),
      );
      const outcome = yield* adapter.publish(textPost);

      expect(outcome.externalPostId).toBe(`${OWN_POST}${recordKey}`);
      expect(outcome.permalink).toBe(`https://bsky.app/profile/own.example/post/${recordKey}`);
      expect(outcome.permalink.length).toBeLessThan(maxPlatformPostIdLength);
    }),
  );

  it.live("stops a thread at a reply whose address it cannot keep", () =>
    Effect.gen(function* () {
      let created = 0;
      const adapter = yield* withBluesky(() => {
        created += 1;

        return jsonReply({ cid: "cid1", uri: created === 2 ? "at://nowhere" : `${OWN_POST}1` });
      });
      const outcome = yield* adapter.publish({ ...textPost, threadParts: ["two", "three"] });

      expect(created).toBe(2);
      expect(outcome.threadIds).toEqual([`${OWN_POST}1`]);
      expect(outcome.warnings).toHaveLength(1);
    }),
  );

  it.live("leaves posts out of the stats when they are not the account's own", () =>
    Effect.gen(function* () {
      const item = (uri: string) => ({
        post: {
          author: { did: DID, handle: "own.example" },
          cid: "cid1",
          indexedAt: "2026-12-01T00:00:00.000Z",
          record: {},
          uri,
        },
      });
      const adapter = yield* withBluesky(() =>
        jsonReply({
          feed: [
            item(`${OWN_POST}${"k".repeat(1_000_000)}`),
            item("at://did:plc:other/app.bsky.feed.post/1"),
            item(`${OWN_POST}2`),
          ],
        }),
      );
      const rows = yield* adapter.fetchNativePosts(credentials, 25);

      expect(rows.map((row) => row.externalPostId)).toEqual([`${OWN_POST}2`]);
    }),
  );

  it("refuses session tokens no server needs", () => {
    const isSession = Schema.is(BlueskySessionResponseSchema);
    const session = { accessJwt: "a".repeat(4000), did: DID, handle: "own.example" };

    expect(isSession({ ...session, refreshJwt: "r".repeat(4000) })).toBe(true);
    expect(isSession({ ...session, accessJwt: "a".repeat(1_000_000) })).toBe(false);
    expect(isSession({ ...session, refreshJwt: "r".repeat(1_000_000) })).toBe(false);
  });
});

describe("post addresses in the domain", () => {
  const longest = "p".repeat(maxPlatformPostIdLength);
  const outcome = (fields: { readonly permalink?: string; readonly platformPostId?: string }) =>
    new RecordTargetOutcome({
      failureReason: null,
      liveVerification: "verifiedPublic",
      permalink: null,
      platformPostId: null,
      postId: PostId.make("post_1"),
      status: "published",
      targetId: PostTargetId.make("tgt_1"),
      workspaceId: WorkspaceId.make("ws_1"),
      ...fields,
    });
  const metrics = (externalPostId: string) =>
    new RecordOrganicPostMetrics({
      clicks: 0,
      comments: 0,
      externalPostId,
      impressions: 0,
      likes: 0,
      metricKey: PostMetricKey.make("metric_1"),
      platform: "bluesky",
      postId: null,
      publishedAt: DateTime.makeUnsafe(0),
      saves: 0,
      shares: 0,
      socialAccountId: SocialAccountId.make("soc_1"),
      source: "native",
      syncedAt: DateTime.makeUnsafe(0),
      views: 0,
      workspaceId: WorkspaceId.make("ws_1"),
    });

  it("are limited in length for every network", () => {
    expect(outcome({ permalink: longest, platformPostId: longest }).permalink).toBe(longest);
    expect(() => outcome({ permalink: `${longest}p` })).toThrow();
    expect(() => outcome({ platformPostId: `${longest}p` })).toThrow();
    expect(metrics(longest).externalPostId).toBe(longest);
    expect(() => metrics(`${longest}p`)).toThrow();
  });
});

/** Publishes to a server that takes 115 s for an upload and 14 s for anything else. */
const publishToSlowServer = (input: PublishPostInput) =>
  Effect.gen(function* () {
    let created = 0;
    const adapter = yield* withBluesky((request) => {
      const { hostname, pathname } = new URL(request.url);
      if (hostname === "media.example") {
        return { body: "xxxx", headers: { "content-type": "video/mp4" }, status: 200 };
      }
      if (pathname.endsWith("getServiceAuth")) {
        return Effect.sleep("14 seconds").pipe(Effect.as(jsonReply({ token: "svc_jwt_slow" })));
      }
      if (pathname.endsWith("uploadVideo")) {
        const job = { did: DID, jobId: "job_1", state: "JOB_STATE_RUNNING" };

        return Effect.sleep("115 seconds").pipe(Effect.as(jsonReply(job)));
      }
      if (pathname.endsWith("getJobStatus")) {
        const jobStatus = { did: DID, jobId: "job_1", state: "JOB_STATE_RUNNING" };

        return Effect.sleep("14 seconds").pipe(Effect.as(jsonReply({ jobStatus })));
      }

      return Effect.sleep("14 seconds").pipe(
        Effect.map(() => {
          created += 1;

          return jsonReply({ cid: "cid1", uri: `${OWN_POST}${String(created)}` });
        }),
      );
    });
    const startedAt = yield* Clock.currentTimeMillis;
    const fiber = yield* Effect.gen(function* () {
      const result = yield* adapter.publish(input).pipe(Effect.result);
      const endedAt = yield* Clock.currentTimeMillis;

      return { result, seconds: (endedAt - startedAt) / 1000 };
    }).pipe(Effect.forkChild);
    for (let second = 0; second < 1000 && fiber.pollUnsafe() === undefined; second += 1) {
      yield* TestClock.adjust("1 second");
    }

    const outcome = yield* Fiber.join(fiber);

    return { ...outcome, created };
  });

describe("a Bluesky server that answers just in time", () => {
  it.effect("gets a few minutes for a video, then the post is tried again later", () =>
    Effect.gen(function* () {
      const { created, result, seconds } = yield* publishToSlowServer(videoPost);

      expect(result).toMatchObject({ _tag: "Failure", failure: { kind: "pre_publish_error" } });
      expect(created).toBe(0);
      expect(seconds).toBeLessThanOrEqual(300);
    }),
  );

  it.effect("keeps the parts of a thread it published in time", () =>
    Effect.gen(function* () {
      const threadParts = Array.from({ length: 24 }, (_, index) => `part ${String(index + 2)}`);
      const { created, result, seconds } = yield* publishToSlowServer({ ...textPost, threadParts });

      expect(seconds).toBeLessThanOrEqual(150);
      expect(created).toBeGreaterThan(2);
      expect(created).toBeLessThan(25);
      expect(result).toMatchObject({
        _tag: "Success",
        success: { externalPostId: `${OWN_POST}1`, warnings: [expect.stringContaining("slow")] },
      });
      // A request that was sent is always waited for, so every created part is known.
      expect(result._tag === "Success" ? result.success.threadIds : []).toHaveLength(created);
    }),
  );
});
