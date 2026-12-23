import { describe, expect, it } from "@effect/vitest";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import type { NativePostMetricRow } from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";
import {
  jsonReply,
  makeConnectionHarness,
  seedConnectionWorkspace,
  seedXAccount,
} from "./connection-harness.ts";

const DID = "did:plc:feedowner";
const PDS = "https://pds.feedowner.example";
const EIGHT_MIB = 8 * 1024 * 1024;

const credentials = {
  accessToken: Redacted.make("jwt"),
  externalAccountId: DID,
  handle: "@feedowner.example",
  serviceUrl: PDS,
};

const feedItem = (index: number) => ({
  post: {
    author: { did: DID, handle: "feedowner.example" },
    cid: `cid${String(index)}`,
    indexedAt: "2026-12-01T00:00:00.000Z",
    record: {},
    uri: `at://${DID}/app.bsky.feed.post/${String(index)}`,
  },
});

const withRegistry = (onOutbound: Parameters<typeof PublicHttpFake>[0]) =>
  SocialAdapterRegistryLive.pipe(Layer.provide(PublicHttpFake(onOutbound)));

const bluesky = Effect.map(SocialAdapterRegistry, (registry) => registry.get("bluesky"));

const imagePost = {
  credentials,
  media: [{ byteSize: EIGHT_MIB, mimeType: "image/jpeg", url: "https://media.example/a.jpg" }],
  targetOptions: { platform: "bluesky" as const },
  text: "Harbour at dawn",
};

const publishReplies = (oversizedPath: string | null) => (request: { readonly url: string }) => {
  const { hostname, pathname } = new URL(request.url);
  if (hostname === "media.example") {
    return { body: "j".repeat(EIGHT_MIB), headers: { "content-type": "image/jpeg" }, status: 200 };
  }
  const padding = oversizedPath !== null && pathname.endsWith(oversizedPath);

  return jsonReply({
    ...(padding ? { padding: "p".repeat(EIGHT_MIB) } : {}),
    blob: {
      $type: "blob",
      mimeType: "image/jpeg",
      ref: { $link: "bafkreifeedowner" },
      size: EIGHT_MIB,
    },
    cid: "cid1",
    uri: `at://${DID}/app.bsky.feed.post/1`,
  });
};

describe("Bluesky replies", () => {
  it.live("returns no more posts than asked for", () =>
    Effect.gen(function* () {
      const adapter = yield* bluesky;
      const rows = yield* adapter.fetchNativePosts(credentials, 25);

      expect(rows).toHaveLength(25);
      expect(rows[24]?.externalPostId).toBe(`at://${DID}/app.bsky.feed.post/24`);
    }).pipe(
      Effect.provide(
        withRegistry(() =>
          jsonReply({ feed: Array.from({ length: 600 }, (_, index) => feedItem(index)) }),
        ),
      ),
    ),
  );

  it.live("refuses a feed larger than the reply limit", () =>
    Effect.gen(function* () {
      const adapter = yield* bluesky;
      const outcome = yield* adapter.fetchNativePosts(credentials, 25).pipe(Effect.result);

      expect(outcome._tag).toBe("Failure");
    }).pipe(
      Effect.provide(
        withRegistry(() => jsonReply({ feed: [feedItem(1)], padding: "p".repeat(EIGHT_MIB) })),
      ),
    ),
  );

  it.effect("gives up on a feed that never answers", () =>
    Effect.gen(function* () {
      const adapter = yield* bluesky;
      const fiber = yield* Effect.forkChild(
        adapter.fetchNativePosts(credentials, 25).pipe(Effect.result),
      );
      yield* TestClock.adjust("80 seconds");

      expect(fiber.pollUnsafe()).toBeDefined();
      yield* Fiber.interrupt(fiber);
    }).pipe(Effect.provide(withRegistry(() => Effect.never))),
  );

  it.live("still downloads and uploads large media", () =>
    Effect.gen(function* () {
      const adapter = yield* bluesky;
      const outcome = yield* adapter.publish(imagePost);

      expect(outcome.externalPostId).toBe(`at://${DID}/app.bsky.feed.post/1`);
    }).pipe(Effect.provide(withRegistry(publishReplies(null)))),
  );

  for (const path of ["uploadBlob", "createRecord", "getRecord"]) {
    it.live(`refuses an oversized ${path} reply`, () =>
      Effect.gen(function* () {
        const adapter = yield* bluesky;
        const refused = yield* path === "getRecord"
          ? adapter
              .verifyLive(credentials, `at://${DID}/app.bsky.feed.post/1`)
              .pipe(Effect.isFailure)
          : adapter.publish(imagePost).pipe(Effect.isFailure);

        expect(refused).toBe(true);
      }).pipe(Effect.provide(withRegistry(publishReplies(path)))),
    );
  }
});

describe("stats sweep", () => {
  const row = (index: number): NativePostMetricRow => ({
    clicks: null,
    comments: 0,
    externalPostId: `post_${String(index)}`,
    impressions: null,
    likes: 0,
    permalink: `https://x.com/feed/status/${String(index)}`,
    platform: "x",
    publishedAtIso: "2026-12-01T00:00:00.000Z",
    reach: null,
    saves: null,
    shares: 0,
    source: "native",
    views: null,
  });

  it.live("records a bounded number of posts per account", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_feed_rows");
        const { runtime, sharedLayer } = yield* makeConnectionHarness({
          config: { billingEnabled: false },
        });

        yield* Effect.gen(function* () {
          yield* seedConnectionWorkspace({ prefix: "feedrows", tier: "pro", workspaceId });
          yield* seedXAccount({
            accountId: "soc_x_feed_rows",
            oauthClientId: null,
            prefix: "feedrows",
            workspaceId,
            xAnalyticsOptIn: true,
          });
          yield* runtime.control.drain;
          const registry = yield* SocialAdapterRegistry;

          const summary = yield* syncWorkspaceMetricsOnce({ workspaceId }).pipe(
            Effect.provideService(SocialAdapterRegistry, {
              ...registry,
              get: (platform) => ({
                ...registry.get(platform),
                fetchNativePosts: () =>
                  Effect.succeed(Array.from({ length: 2000 }, (_, index) => row(index))),
              }),
            }),
          );

          expect(summary.organicPostsSynced).toBe(100);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );
});
