import { describe, expect, it } from "@effect/vitest";
import { CreatePost, PealApi } from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";
import { fetchMediaBytes, makeSharedMediaCache } from "../src/adapters/social/MediaFetch.ts";
import { SocialAdapterError } from "../src/adapters/social/SocialAdapter.ts";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeFairBudget } from "../src/shared/FairBudget.ts";
import type { FairBudget } from "../src/shared/FairBudget.ts";
import { runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { reservedMediaBytesOf, startPublishTurn } from "../src/workers/PublishTurn.ts";
import { makeConnectionHarness, seedConnectionWorkspace } from "./connection-harness.ts";

interface TrackedBudget {
  readonly activeBytes: () => number;
  readonly budget: FairBudget;
  readonly peakBytes: () => number;
  readonly reservationCount: () => number;
  readonly reservedAmounts: readonly number[];
}

const makeTrackedBudget = (
  perHolder: number,
  total: number,
  options?: { readonly onShareRequested?: (holder: string) => void },
): TrackedBudget => {
  const inner = makeFairBudget({ perHolder, total });
  let active = 0;
  let peak = 0;
  const reservedAmounts: number[] = [];

  const budget: FairBudget = {
    withShare: (holder, amount) => (use) => {
      const clamped = Math.min(Math.ceil(amount), perHolder);

      return Effect.suspend(() => {
        options?.onShareRequested?.(holder);

        return inner.withShare(
          holder,
          amount,
        )(
          Effect.acquireUseRelease(
            Effect.sync(() => {
              active += clamped;
              peak = Math.max(peak, active);
              reservedAmounts.push(clamped);
            }),
            () => use,
            () =>
              Effect.sync(() => {
                active -= clamped;
              }),
          ),
        );
      });
    },
  };

  return {
    activeBytes: () => active,
    budget,
    peakBytes: () => peak,
    reservationCount: () => reservedAmounts.length,
    reservedAmounts,
  };
};

const bytesEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  for (let index = 0; index < a.byteLength; index += 1) {
    if (a[index] !== b[index]) {
      return false;
    }
  }

  return true;
};

describe("shared media fanout during publish turns", () => {
  for (const targetCount of [1, 3, 10]) {
    it.live(
      `downloads one shared video once for ${String(targetCount)} target(s) and delivers byte-identical payloads`,
      () =>
        Effect.gen(function* () {
          const payload = new Uint8Array(64 * 1024);
          for (let index = 0; index < payload.byteLength; index += 1) {
            payload[index] = (index * 31 + 7) & 0xff;
          }

          let storageDownloads = 0;
          const uploadedBlobs: Uint8Array[] = [];
          let seq = 0;

          const { sharedLayer } = yield* makeConnectionHarness({
            config: { billingEnabled: false },
            onOutbound: (request) => {
              const url = new URL(request.url);
              if (url.hostname === "cdn.peal.example") {
                storageDownloads += 1;

                return Effect.sleep("5 millis").pipe(
                  Effect.as({
                    body: payload,
                    headers: {
                      "content-length": String(payload.byteLength),
                      "content-type": "video/mp4",
                    },
                    status: 200,
                  }),
                );
              }

              if (url.pathname.endsWith("uploadVideo")) {
                if (request.body._tag === "Uint8Array") {
                  uploadedBlobs.push(new Uint8Array(request.body.body));
                }

                return {
                  body: JSON.stringify({
                    blob: {
                      $type: "blob",
                      mimeType: "video/mp4",
                      ref: { $link: `bafy_${String(++seq)}` },
                      size: payload.byteLength,
                    },
                    did: "did:plc:fanout",
                    jobId: `job_${String(seq)}`,
                    state: "JOB_STATE_COMPLETED",
                  }),
                  headers: { "content-type": "application/json" },
                  status: 200,
                };
              }

              if (url.pathname.endsWith("createRecord") || url.pathname.endsWith("applyWrites")) {
                seq += 1;
                const bodyText =
                  request.body._tag === "Uint8Array"
                    ? new TextDecoder().decode(request.body.body)
                    : "";
                const repo = /"repo":"([^"]+)"/.exec(bodyText)?.[1] ?? "did:plc:fanout";

                return {
                  body: JSON.stringify({
                    cid: `bafycid_${String(seq)}`,
                    commit: { cid: "c", rev: "r" },
                    results: [
                      {
                        $type: "com.atproto.repo.applyWrites#createResult",
                        cid: `bafycid_${String(seq)}`,
                        uri: `at://${repo}/app.bsky.feed.post/${String(seq)}`,
                      },
                    ],
                    uri: `at://${repo}/app.bsky.feed.post/${String(seq)}`,
                  }),
                  headers: { "content-type": "application/json" },
                  status: 200,
                };
              }

              return { body: "{}", headers: { "content-type": "application/json" }, status: 200 };
            },
          });

          yield* Effect.gen(function* () {
            const store = yield* OperationalStore;
            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;
            const workspaceId = WorkspaceId.make(`ws_fan_${String(targetCount)}`);
            yield* seedConnectionWorkspace({
              prefix: `fan_${String(targetCount)}`,
              workspaceId,
            });

            for (let index = 0; index < targetCount; index += 1) {
              yield* vault.storeSocialCredential({
                accountRefId: `soc_${String(index)}`,
                credentials: {
                  accessToken: Redacted.make("synthetic_token"),
                  externalAccountId: `did:plc:fanout_${String(index)}`,
                  handle: `@acct${String(index)}.peal.example`,
                },
                expiresAtMs: null,
                platform: "bluesky",
                refreshToken: null,
                scopes: "",
                workspaceId,
                xAnalyticsOptIn: false,
              });
            }

            const postId = PostId.make(`post_fan_${String(targetCount)}`);
            yield* peal.CreatePost(
              new CreatePost({
                idempotencyKey: `ik_fan_${String(targetCount)}`,
                parts: [{ mediaIds: [], text: "Shared video test" }],
                postId,
                targets: Array.from({ length: targetCount }, (_, index) => ({
                  platform: "bluesky" as const,
                  socialAccountId: SocialAccountId.make(`soc_${String(index)}`),
                  targetId: PostTargetId.make(`tgt_${String(index)}`),
                })),
                workspaceId,
              }),
              {
                headers: Headers.fromInput({
                  authorization: `Bearer fan_${String(targetCount)}_owner`,
                }),
              },
            );

            yield* store.enqueueJob({
              fingerprint: null,
              id: `pub_fan_${String(targetCount)}`,
              kind: "publishPost",
              maxAttempts: 3,
              payloadJson: JSON.stringify({
                postId,
                targets: Array.from({ length: targetCount }, (_, index) => ({
                  media: [
                    {
                      byteSize: payload.byteLength,
                      mimeType: "video/mp4",
                      url: "https://cdn.peal.example/shared-clip.mp4",
                    },
                  ],
                  platform: "bluesky",
                  socialAccountId: `soc_${String(index)}`,
                  targetId: `tgt_${String(index)}`,
                  text: `Synthetic target ${String(index)}`,
                })),
                workspaceId,
              }),
              runAtMs: Date.now() - 1000,
              targetRef: postId,
              workspaceId,
            });

            const summary = yield* runPostDispatchOnce();
            expect(summary.publishedTargets).toBe(targetCount);
            expect(summary.failedTargets).toBe(0);
          }).pipe(Effect.provide(sharedLayer));

          expect(storageDownloads).toBe(1);
          expect(uploadedBlobs).toHaveLength(targetCount);
          for (const blob of uploadedBlobs) {
            expect(bytesEqual(blob, payload)).toBe(true);
          }
        }).pipe(Effect.scoped),
    );
  }

  it.live(
    "charges memory budget once for shared files and returns it to zero after completion, partial failure, and interruption",
    () =>
      Effect.gen(function* () {
        const tracked = makeTrackedBudget(1000, 4000);
        const videoBytes = new Uint8Array(600).fill(42);
        let downloads = 0;

        const fakeHttp = PublicHttpFake(() => {
          downloads += 1;

          return {
            body: videoBytes,
            headers: { "content-length": "600", "content-type": "video/mp4" },
            status: 200,
          };
        });

        const target = {
          media: [{ byteSize: 600, url: "https://cdn.peal.example/video.mp4" }],
          platform: "bluesky" as const,
        };
        const targets = Array.from({ length: 10 }, () => target);
        const reserved = reservedMediaBytesOf(target);

        // 1. Normal completion across 10 targets with concurrency 4 (3 waves)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { client } = yield* PublicHttp;
            const turn = yield* startPublishTurn({
              budget: tracked.budget,
              holder: "ws_budget",
              independentServerMs: 0,
              perHolderBytes: 1000,
              targets,
            });

            yield* Effect.forEach(
              targets,
              (item) =>
                turn.publish(
                  item,
                  reserved,
                  Effect.gen(function* () {
                    const bytes = yield* fetchMediaBytes(
                      client,
                      "bluesky",
                      "https://cdn.peal.example/video.mp4",
                    );
                    expect(bytesEqual(bytes, videoBytes)).toBe(true);
                  }),
                ),
              { concurrency: 4 },
            );
          }).pipe(Effect.provide(fakeHttp)),
        );

        expect(downloads).toBe(1);
        expect(tracked.reservationCount()).toBe(1);
        expect(tracked.peakBytes()).toBe(600);
        expect(tracked.activeBytes()).toBe(0);

        // 2. Partial target failure: failing target does not leak budget or break sibling targets
        let succeeded = 0;
        let failed = 0;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { client } = yield* PublicHttp;
            const turn = yield* startPublishTurn({
              budget: tracked.budget,
              holder: "ws_budget",
              independentServerMs: 0,
              perHolderBytes: 1000,
              targets: targets.slice(0, 4),
            });

            yield* Effect.forEach(
              targets.slice(0, 4),
              (item, index) =>
                turn
                  .publish(
                    item,
                    reserved,
                    Effect.gen(function* () {
                      const bytes = yield* fetchMediaBytes(
                        client,
                        "bluesky",
                        "https://cdn.peal.example/video.mp4",
                      );
                      expect(bytesEqual(bytes, videoBytes)).toBe(true);
                      if (index === 1) {
                        return yield* new SocialAdapterError({
                          kind: "content_rejected",
                          platform: "bluesky",
                          reason: "Synthetic target rejection",
                        });
                      }
                      succeeded += 1;
                    }),
                  )
                  .pipe(
                    Effect.catch(() =>
                      Effect.sync(() => {
                        failed += 1;
                      }),
                    ),
                  ),
              { concurrency: 4 },
            );
          }).pipe(Effect.provide(fakeHttp)),
        );

        expect(succeeded).toBe(3);
        expect(failed).toBe(1);
        expect(tracked.activeBytes()).toBe(0);

        // 3. Fiber interruption mid-flight: releases memory budget immediately back to 0
        const entered = yield* Deferred.make<void>();
        const fiber = yield* Effect.scoped(
          Effect.gen(function* () {
            const turn = yield* startPublishTurn({
              budget: tracked.budget,
              holder: "ws_budget",
              independentServerMs: 0,
              perHolderBytes: 1000,
              targets: targets.slice(0, 2),
            });

            yield* Effect.forEach(
              targets.slice(0, 2),
              (item) =>
                turn.publish(
                  item,
                  reserved,
                  Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never)),
                ),
              { concurrency: 2 },
            );
          }),
        ).pipe(Effect.forkChild);

        yield* Deferred.await(entered);
        expect(tracked.activeBytes()).toBe(600);
        yield* Fiber.interrupt(fiber);
        expect(tracked.activeBytes()).toBe(0);
      }),
  );

  it.live(
    "downloads each distinct carousel file once and handles 100 MB video plus cover image without deadlock",
    () =>
      Effect.gen(function* () {
        const tracked = makeTrackedBudget(1000, 4000);
        const downloadsByUrl = new Map<string, number>();
        const payloads = new Map<string, Uint8Array<ArrayBuffer>>([
          ["https://cdn.peal.example/slide1.jpg", new Uint8Array(200).fill(1)],
          ["https://cdn.peal.example/slide2.jpg", new Uint8Array(250).fill(2)],
          ["https://cdn.peal.example/big.mp4", new Uint8Array(1000).fill(3)],
          ["https://cdn.peal.example/thumb.jpg", new Uint8Array(100).fill(4)],
        ]);

        const fakeHttp = PublicHttpFake((request) => {
          downloadsByUrl.set(request.url, (downloadsByUrl.get(request.url) ?? 0) + 1);
          const body = payloads.get(request.url) ?? new Uint8Array(0);

          return {
            body,
            headers: {
              "content-length": String(body.byteLength),
              "content-type": request.url.endsWith(".mp4") ? "video/mp4" : "image/jpeg",
            },
            status: 200,
          };
        });

        // Carousel: 2 files shared across 6 targets -> 1 download per file
        const carouselTarget = {
          media: [
            { byteSize: 200, url: "https://cdn.peal.example/slide1.jpg" },
            { byteSize: 250, url: "https://cdn.peal.example/slide2.jpg" },
          ],
          platform: "linkedin" as const,
        };
        const carouselTargets = Array.from({ length: 6 }, () => carouselTarget);

        yield* Effect.scoped(
          Effect.gen(function* () {
            const { client } = yield* PublicHttp;
            const turn = yield* startPublishTurn({
              budget: tracked.budget,
              holder: "ws_carousel",
              independentServerMs: 0,
              perHolderBytes: 1000,
              targets: carouselTargets,
            });
            const reserved = reservedMediaBytesOf(carouselTarget);

            yield* Effect.forEach(
              carouselTargets,
              (item) =>
                turn.publish(
                  item,
                  reserved,
                  Effect.gen(function* () {
                    const first = yield* fetchMediaBytes(
                      client,
                      "linkedin",
                      "https://cdn.peal.example/slide1.jpg",
                    );
                    const second = yield* fetchMediaBytes(
                      client,
                      "linkedin",
                      "https://cdn.peal.example/slide2.jpg",
                    );
                    expect(first.byteLength).toBe(200);
                    expect(second.byteLength).toBe(250);
                  }),
                ),
              { concurrency: 4 },
            );
          }).pipe(Effect.provide(fakeHttp)),
        );

        expect(downloadsByUrl.get("https://cdn.peal.example/slide1.jpg")).toBe(1);
        expect(downloadsByUrl.get("https://cdn.peal.example/slide2.jpg")).toBe(1);
        expect(tracked.activeBytes()).toBe(0);

        // Video (1000) + YouTube cover image (100) = 1100 > perHolder (1000): must not deadlock
        const blueskyTarget = {
          media: [{ byteSize: 1000, url: "https://cdn.peal.example/big.mp4" }],
          platform: "bluesky" as const,
        };
        const youtubeTarget = {
          coverMedia: { byteSize: 100, url: "https://cdn.peal.example/thumb.jpg" },
          media: [{ byteSize: 1000, url: "https://cdn.peal.example/big.mp4" }],
          platform: "youtube" as const,
        };
        const mixedTargets = [blueskyTarget, youtubeTarget, blueskyTarget, youtubeTarget];

        yield* Effect.scoped(
          Effect.gen(function* () {
            const { client } = yield* PublicHttp;
            const turn = yield* startPublishTurn({
              budget: tracked.budget,
              holder: "ws_yt",
              independentServerMs: 0,
              perHolderBytes: 1000,
              targets: mixedTargets,
            });

            yield* Effect.forEach(
              mixedTargets,
              (item) =>
                turn.publish(
                  item,
                  reservedMediaBytesOf(item),
                  Effect.gen(function* () {
                    const video = yield* fetchMediaBytes(
                      client,
                      item.platform,
                      "https://cdn.peal.example/big.mp4",
                    );
                    expect(video.byteLength).toBe(1000);
                    if (item.platform === "youtube") {
                      const thumb = yield* fetchMediaBytes(
                        client,
                        "youtube",
                        "https://cdn.peal.example/thumb.jpg",
                        { maxBytes: 500 },
                      );
                      expect(thumb.byteLength).toBe(100);
                    }
                  }),
                ),
              { concurrency: 4 },
            );
          }).pipe(Effect.provide(fakeHttp)),
        );

        expect(downloadsByUrl.get("https://cdn.peal.example/big.mp4")).toBe(1);
        expect(downloadsByUrl.get("https://cdn.peal.example/thumb.jpg")).toBe(1);
        expect(tracked.peakBytes()).toBeLessThanOrEqual(1000);
        expect(tracked.activeBytes()).toBe(0);
      }),
  );

  it.live(
    "evicts distinct large override files between groups so per-holder memory stays bounded",
    () =>
      Effect.gen(function* () {
        const tracked = makeTrackedBudget(1000, 4000);
        const downloadsByUrl = new Map<string, number>();

        const fakeHttp = PublicHttpFake((request) => {
          downloadsByUrl.set(request.url, (downloadsByUrl.get(request.url) ?? 0) + 1);

          return {
            body: new Uint8Array(1000).fill(9),
            headers: { "content-length": "1000", "content-type": "video/mp4" },
            status: 200,
          };
        });

        const targetA = {
          media: [{ byteSize: 1000, url: "https://cdn.peal.example/override-a.mp4" }],
          platform: "bluesky" as const,
        };
        const targetB = {
          media: [{ byteSize: 1000, url: "https://cdn.peal.example/override-b.mp4" }],
          platform: "linkedin" as const,
        };
        const targets = [targetA, targetA, targetB, targetB];

        yield* Effect.scoped(
          Effect.gen(function* () {
            const { client } = yield* PublicHttp;
            const turn = yield* startPublishTurn({
              budget: tracked.budget,
              holder: "ws_override",
              independentServerMs: 0,
              perHolderBytes: 1000,
              targets,
            });

            yield* Effect.forEach(
              targets,
              (item) =>
                turn.publish(
                  item,
                  reservedMediaBytesOf(item),
                  Effect.gen(function* () {
                    const url = item.media[0]?.url ?? "";
                    const bytes = yield* fetchMediaBytes(client, item.platform, url);
                    expect(bytes.byteLength).toBe(1000);
                    yield* Effect.sleep("5 millis");
                  }),
                ),
              { concurrency: 4 },
            );
          }).pipe(Effect.provide(fakeHttp)),
        );

        expect(tracked.peakBytes()).toBe(1000);
        expect(tracked.activeBytes()).toBe(0);
        expect(downloadsByUrl.get("https://cdn.peal.example/override-a.mp4")).toBe(1);
        expect(downloadsByUrl.get("https://cdn.peal.example/override-b.mp4")).toBe(1);
      }),
  );

  it.live(
    "does not cache transient download failures so retries re-download cleanly and preserves caller platform",
    () =>
      Effect.gen(function* () {
        const tracked = makeTrackedBudget(1000, 4000);
        let attempts = 0;
        const payload = new Uint8Array(512).fill(55);

        const fakeHttp = PublicHttpFake(() => {
          attempts += 1;
          if (attempts === 1) {
            return Effect.sleep("5 millis").pipe(
              Effect.as({
                body: "Service Unavailable",
                headers: { "content-type": "text/plain" },
                status: 503,
              }),
            );
          }

          return {
            body: payload,
            headers: { "content-length": "512", "content-type": "video/mp4" },
            status: 200,
          };
        });

        const blueskyTarget = {
          media: [{ byteSize: 512, url: "https://cdn.peal.example/flaky.mp4" }],
          platform: "bluesky" as const,
        };
        const linkedinTarget = {
          media: [{ byteSize: 512, url: "https://cdn.peal.example/flaky.mp4" }],
          platform: "linkedin" as const,
        };

        yield* Effect.scoped(
          Effect.gen(function* () {
            const { client } = yield* PublicHttp;
            const turn = yield* startPublishTurn({
              budget: tracked.budget,
              holder: "ws_retry",
              independentServerMs: 0,
              perHolderBytes: 1000,
              targets: [blueskyTarget, linkedinTarget],
            });

            // Concurrent first attempt fails once and reports each caller's own platform.
            const firstResults = yield* Effect.forEach(
              [blueskyTarget, linkedinTarget],
              (item) =>
                Effect.gen(function* () {
                  let captured: Result.Result<Uint8Array, SocialAdapterError> | undefined;
                  yield* turn.publish(
                    item,
                    reservedMediaBytesOf(item),
                    Effect.gen(function* () {
                      captured = yield* fetchMediaBytes(
                        client,
                        item.platform,
                        "https://cdn.peal.example/flaky.mp4",
                      ).pipe(Effect.result);
                    }),
                  );

                  return captured;
                }),
              { concurrency: 2 },
            );

            expect(attempts).toBe(1);
            expect(firstResults[0] !== undefined && Result.isFailure(firstResults[0])).toBe(true);
            expect(firstResults[1] !== undefined && Result.isFailure(firstResults[1])).toBe(true);
            if (firstResults[0] !== undefined && Result.isFailure(firstResults[0])) {
              expect(firstResults[0].failure.platform).toBe("bluesky");
            }
            if (firstResults[1] !== undefined && Result.isFailure(firstResults[1])) {
              expect(firstResults[1].failure.platform).toBe("linkedin");
            }

            // Retry inside the same turn re-downloads cleanly instead of returning a cached failure.
            let retryBytes: Uint8Array | undefined;
            yield* turn.publish(
              blueskyTarget,
              reservedMediaBytesOf(blueskyTarget),
              Effect.gen(function* () {
                retryBytes = yield* fetchMediaBytes(
                  client,
                  "bluesky",
                  "https://cdn.peal.example/flaky.mp4",
                );
              }),
            );
            expect(attempts).toBe(2);
            expect(retryBytes !== undefined && bytesEqual(retryBytes, payload)).toBe(true);
          }).pipe(Effect.provide(fakeHttp)),
        );

        expect(tracked.activeBytes()).toBe(0);
      }),
  );

  it.live("never shares cached media buffers across separate workspaces", () =>
    Effect.gen(function* () {
      const tracked = makeTrackedBudget(1000, 4000);
      let downloads = 0;

      const fakeHttp = PublicHttpFake(() => {
        downloads += 1;
        const fill = downloads;

        return {
          body: new Uint8Array(256).fill(fill),
          headers: { "content-length": "256", "content-type": "video/mp4" },
          status: 200,
        };
      });

      const sharedUrl = "https://cdn.peal.example/same-url.mp4";
      const target = {
        media: [{ byteSize: 256, url: sharedUrl }],
        platform: "bluesky" as const,
      };
      const reserved = reservedMediaBytesOf(target);

      const results = yield* Effect.forEach(
        ["ws_alpha", "ws_beta"],
        (workspaceId) =>
          Effect.scoped(
            Effect.gen(function* () {
              const { client } = yield* PublicHttp;
              const turn = yield* startPublishTurn({
                budget: tracked.budget,
                holder: workspaceId,
                independentServerMs: 0,
                perHolderBytes: 1000,
                targets: [target, target],
              });

              const seen: Uint8Array[] = [];
              yield* Effect.forEach(
                [target, target],
                (item) =>
                  turn.publish(
                    item,
                    reserved,
                    Effect.gen(function* () {
                      const bytes = yield* fetchMediaBytes(client, "bluesky", sharedUrl, {
                        expectedWorkspaceId: workspaceId,
                      });
                      seen.push(bytes);
                    }),
                  ),
                { concurrency: 2 },
              );

              return seen;
            }),
          ).pipe(Effect.provide(fakeHttp)),
        { concurrency: 1 },
      );

      // Each workspace downloads once for its own 2 targets (2 downloads total, never 1).
      expect(downloads).toBe(2);
      expect(results[0]?.[0]?.[0]).toBe(1);
      expect(results[0]?.[1]?.[0]).toBe(1);
      expect(results[1]?.[0]?.[0]).toBe(2);
      expect(results[1]?.[1]?.[0]).toBe(2);
      expect(tracked.activeBytes()).toBe(0);
    }),
  );

  it.effect("releases memory waiters cleanly when a turn times out waiting for budget", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_800_000_000_000);
      const tracked = makeTrackedBudget(1000, 1000);
      const blockerHeld = yield* Deferred.make<void>();
      const releaseBlocker = yield* Deferred.make<void>();

      // Another post holds the entire 1000-byte per-holder budget.
      const blocker = yield* tracked.budget
        .withShare(
          "publish:ws_timeout",
          1000,
        )(
          Deferred.succeed(blockerHeld, undefined).pipe(
            Effect.andThen(Deferred.await(releaseBlocker)),
          ),
        )
        .pipe(Effect.forkChild);
      yield* Deferred.await(blockerHeld);

      const target = {
        media: [{ byteSize: 1000, url: "https://cdn.peal.example/blocked.mp4" }],
        platform: "bluesky" as const,
      };
      const reserved = reservedMediaBytesOf(target);
      let ran = 0;

      const waiterFiber = yield* Effect.scoped(
        Effect.gen(function* () {
          const turn = yield* startPublishTurn({
            budget: tracked.budget,
            holder: "ws_timeout",
            independentServerMs: 0,
            perHolderBytes: 1000,
            targets: [target, target],
          });

          yield* Effect.forEach(
            [target, target],
            (item) =>
              turn.publish(
                item,
                reserved,
                Effect.sync(() => {
                  ran += 1;
                }),
              ),
            { concurrency: 2 },
          );

          return turn.isOver();
        }),
      ).pipe(Effect.forkChild);

      yield* TestClock.adjust("3 minutes");
      const isOver = yield* Fiber.join(waiterFiber);

      expect(isOver).toBe(true);
      expect(ran).toBe(0);

      // Once the blocker releases, budget must return to exactly 0 (no leaked waiter reservation).
      yield* Deferred.succeed(releaseBlocker, undefined);
      yield* Fiber.join(blocker);
      expect(tracked.activeBytes()).toBe(0);
    }),
  );

  it.live("groups distinct files fitting the default per-holder budget into one reservation", () =>
    Effect.gen(function* () {
      const mb = 1024 * 1024;
      const tracked = makeTrackedBudget(100 * mb, 400 * mb);
      const targetA = {
        media: [{ byteSize: 30 * mb, url: "https://cdn.peal.example/part-a.mp4" }],
        platform: "bluesky" as const,
      };
      const targetB = {
        media: [{ byteSize: 30 * mb, url: "https://cdn.peal.example/part-b.mp4" }],
        platform: "linkedin" as const,
      };

      yield* Effect.scoped(
        Effect.gen(function* () {
          // Omit `perHolderBytes` to verify the default 100 MiB limit groups both 30 MiB files.
          const turn = yield* startPublishTurn({
            budget: tracked.budget,
            holder: "ws_default_cap",
            independentServerMs: 0,
            targets: [targetA, targetB],
          });

          yield* Effect.forEach(
            [targetA, targetB],
            (item) => turn.publish(item, reservedMediaBytesOf(item), Effect.void),
            { concurrency: 2 },
          );
        }),
      );

      expect(tracked.reservationCount()).toBe(1);
      expect(tracked.peakBytes()).toBe(60 * mb);
      expect(tracked.activeBytes()).toBe(0);
    }),
  );

  it.live(
    "reuses a warm lease across sequential targets and switches leases cleanly once idle",
    () =>
      Effect.gen(function* () {
        const tracked = makeTrackedBudget(1000, 4000);
        const downloadsByUrl = new Map<string, number>();
        const fakeHttp = PublicHttpFake((request) => {
          downloadsByUrl.set(request.url, (downloadsByUrl.get(request.url) ?? 0) + 1);

          return {
            body: new Uint8Array(1000).fill(11),
            headers: { "content-length": "1000", "content-type": "video/mp4" },
            status: 200,
          };
        });

        const targetA = {
          media: [{ byteSize: 1000, url: "https://cdn.peal.example/seq-a.mp4" }],
          platform: "bluesky" as const,
        };
        const targetB = {
          media: [{ byteSize: 1000, url: "https://cdn.peal.example/seq-b.mp4" }],
          platform: "linkedin" as const,
        };

        // 1. Omitted `targets` and empty `targets` still reserve budget and keep the lease warm
        // across sequential targets sharing the same file (no teardown or re-download in between).
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { client } = yield* PublicHttp;
            const turnNoTargets = yield* startPublishTurn({
              budget: tracked.budget,
              holder: "ws_seq_none",
              independentServerMs: 0,
              perHolderBytes: 1000,
            });
            const reservedA = reservedMediaBytesOf(targetA);
            yield* turnNoTargets.publish(
              targetA,
              reservedA,
              fetchMediaBytes(client, "bluesky", "https://cdn.peal.example/seq-a.mp4").pipe(
                Effect.asVoid,
              ),
            );
            yield* turnNoTargets.publish(
              targetA,
              reservedA,
              fetchMediaBytes(client, "bluesky", "https://cdn.peal.example/seq-a.mp4").pipe(
                Effect.asVoid,
              ),
            );

            // Sequential switch to a distinct large file tears down the idle lease immediately.
            const switched = yield* turnNoTargets
              .publish(
                targetB,
                reservedMediaBytesOf(targetB),
                fetchMediaBytes(client, "linkedin", "https://cdn.peal.example/seq-b.mp4").pipe(
                  Effect.asVoid,
                ),
              )
              .pipe(Effect.timeoutOption("500 millis"));
            expect(switched._tag).toBe("Some");
          }).pipe(Effect.provide(fakeHttp)),
        );

        expect(downloadsByUrl.get("https://cdn.peal.example/seq-a.mp4")).toBe(1);
        expect(downloadsByUrl.get("https://cdn.peal.example/seq-b.mp4")).toBe(1);
        expect(tracked.reservationCount()).toBe(2);
        expect(tracked.activeBytes()).toBe(0);

        // 2. Empty `targets: []` does not produce an empty planned lease (still charges real bytes).
        const emptyTracked = makeTrackedBudget(1000, 4000);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const turnEmpty = yield* startPublishTurn({
              budget: emptyTracked.budget,
              holder: "ws_seq_empty",
              independentServerMs: 0,
              perHolderBytes: 1000,
              targets: [],
            });
            yield* turnEmpty.publish(targetA, reservedMediaBytesOf(targetA), Effect.void);
          }),
        );
        expect(emptyTracked.reservationCount()).toBe(1);
        expect(emptyTracked.peakBytes()).toBe(1000);
        expect(emptyTracked.activeBytes()).toBe(0);
      }),
  );

  it.live(
    "keeps a pending shared lease alive for sibling waiters when one queued waiter is interrupted",
    () =>
      Effect.gen(function* () {
        const shareQueued = yield* Deferred.make<void>();
        let siblingRequests = 0;
        const tracked = makeTrackedBudget(1000, 1000, {
          onShareRequested: (holder) => {
            if (holder === "publish:ws_sibling_wait") {
              siblingRequests += 1;
              if (siblingRequests === 2) {
                Deferred.doneUnsafe(shareQueued, Exit.void);
              }
            }
          },
        });
        const blockerHeld = yield* Deferred.make<void>();
        const releaseBlocker = yield* Deferred.make<void>();

        const blocker = yield* tracked.budget
          .withShare(
            "publish:ws_sibling_wait",
            1000,
          )(
            Deferred.succeed(blockerHeld, undefined).pipe(
              Effect.andThen(Deferred.await(releaseBlocker)),
            ),
          )
          .pipe(Effect.forkChild);
        yield* Deferred.await(blockerHeld);

        const target = {
          media: [{ byteSize: 1000, url: "https://cdn.peal.example/wait-shared.mp4" }],
          platform: "bluesky" as const,
        };
        const reserved = reservedMediaBytesOf(target);
        let completed = 0;

        yield* Effect.scoped(
          Effect.gen(function* () {
            const turn = yield* startPublishTurn({
              budget: tracked.budget,
              holder: "ws_sibling_wait",
              independentServerMs: 0,
              perHolderBytes: 1000,
              targets: [target, target],
            });

            // `startImmediately: true` runs each waiter synchronously until `Deferred.await(seat.ready)`.
            const waiter1 = yield* turn
              .publish(
                target,
                reserved,
                Effect.sync(() => {
                  completed += 1;
                }),
              )
              .pipe(Effect.forkChild({ startImmediately: true }));
            const waiter2 = yield* turn
              .publish(
                target,
                reserved,
                Effect.sync(() => {
                  completed += 1;
                }),
              )
              .pipe(Effect.forkChild({ startImmediately: true }));

            yield* Deferred.await(shareQueued);
            yield* Fiber.interrupt(waiter1);

            // Release the blocker: waiter2 must wake on the still-live lease and finish promptly.
            yield* Deferred.succeed(releaseBlocker, undefined);
            yield* Fiber.join(blocker);

            const joined = yield* Fiber.join(waiter2).pipe(Effect.timeoutOption("500 millis"));
            expect(joined._tag).toBe("Some");
          }),
        );

        expect(completed).toBe(1);
        expect(tracked.activeBytes()).toBe(0);

        // Interrupting the sole queued waiter cancels the pending budget share immediately, even
        // while the turn scope stays open.
        const soleQueued = yield* Deferred.make<void>();
        let soleRequests = 0;
        const soleTracked = makeTrackedBudget(1000, 1000, {
          onShareRequested: (holder) => {
            if (holder === "publish:ws_sole_wait") {
              soleRequests += 1;
              if (soleRequests === 2) {
                Deferred.doneUnsafe(soleQueued, Exit.void);
              }
            }
          },
        });
        const blockerHeld2 = yield* Deferred.make<void>();
        const releaseBlocker2 = yield* Deferred.make<void>();
        const blocker2 = yield* soleTracked.budget
          .withShare(
            "publish:ws_sole_wait",
            1000,
          )(
            Deferred.succeed(blockerHeld2, undefined).pipe(
              Effect.andThen(Deferred.await(releaseBlocker2)),
            ),
          )
          .pipe(Effect.forkChild);
        yield* Deferred.await(blockerHeld2);

        yield* Effect.scoped(
          Effect.gen(function* () {
            const turn = yield* startPublishTurn({
              budget: soleTracked.budget,
              holder: "ws_sole_wait",
              independentServerMs: 0,
              perHolderBytes: 1000,
              targets: [target],
            });
            const soleWaiter = yield* turn
              .publish(target, reserved, Effect.void)
              .pipe(Effect.forkChild({ startImmediately: true }));
            yield* Deferred.await(soleQueued);
            yield* Fiber.interrupt(soleWaiter);

            yield* Deferred.succeed(releaseBlocker2, undefined);
            yield* Fiber.join(blocker2);
            yield* Effect.yieldNow;
            // Still inside the open turn scope: budget must be 0, not acquired by a leaked waiter fiber.
            expect(soleTracked.activeBytes()).toBe(0);
          }),
        );
      }),
  );

  it.live(
    "releases the shared memory lease once the last file-upload target finishes even while a slow URL-only target is still running",
    () =>
      Effect.gen(function* () {
        const tracked = makeTrackedBudget(1000, 1000);
        const videoTarget = {
          media: [{ byteSize: 1000, url: "https://cdn.peal.example/mixed-clip.mp4" }],
          platform: "bluesky" as const,
        };
        const urlOnlyTarget = {
          media: [{ byteSize: 1000, url: "https://cdn.peal.example/mixed-clip.mp4" }],
          platform: "instagram" as const,
        };
        const instagramEntered = yield* Deferred.make<void>();
        const releaseInstagram = yield* Deferred.make<void>();
        const firstVideoDone = yield* Deferred.make<void>();
        const startSecondVideo = yield* Deferred.make<void>();
        const secondVideoDone = yield* Deferred.make<void>();

        yield* Effect.scoped(
          Effect.gen(function* () {
            const turn = yield* startPublishTurn({
              budget: tracked.budget,
              holder: "ws_mixed_url_only",
              independentServerMs: 0,
              perHolderBytes: 1000,
              targets: [videoTarget, videoTarget, urlOnlyTarget],
            });

            const instagramFiber = yield* turn
              .publish(
                urlOnlyTarget,
                reservedMediaBytesOf(urlOnlyTarget),
                Deferred.succeed(instagramEntered, undefined).pipe(
                  Effect.andThen(Deferred.await(releaseInstagram)),
                ),
              )
              .pipe(Effect.forkChild({ startImmediately: true }));
            yield* Deferred.await(instagramEntered);

            // First file-upload target completes while a second file-upload target still remains:
            // lease stays warm so the second target reuses it without re-acquiring.
            yield* turn.publish(
              videoTarget,
              reservedMediaBytesOf(videoTarget),
              Deferred.succeed(firstVideoDone, undefined).pipe(Effect.asVoid),
            );
            yield* Deferred.await(firstVideoDone);
            expect(tracked.activeBytes()).toBe(1000);
            expect(tracked.reservationCount()).toBe(1);

            // Second (last) file-upload target completes while Instagram is still running:
            // lease must tear down immediately so another post in the same workspace is not blocked.
            yield* Deferred.succeed(startSecondVideo, undefined);
            yield* turn.publish(
              videoTarget,
              reservedMediaBytesOf(videoTarget),
              Deferred.await(startSecondVideo).pipe(
                Effect.andThen(Deferred.succeed(secondVideoDone, undefined)),
                Effect.asVoid,
              ),
            );
            yield* Deferred.await(secondVideoDone);
            expect(tracked.activeBytes()).toBe(0);
            expect(tracked.reservationCount()).toBe(1);

            // Another concurrent post in the same workspace can immediately acquire the 1000-byte cap.
            const secondPostAcquired = yield* tracked.budget
              .withShare(
                "publish:ws_mixed_url_only",
                1000,
              )(Effect.succeed("acquired"))
              .pipe(Effect.timeoutOption("500 millis"));
            expect(secondPostAcquired._tag).toBe("Some");

            yield* Deferred.succeed(releaseInstagram, undefined);
            yield* Fiber.join(instagramFiber);
          }),
        );

        expect(tracked.activeBytes()).toBe(0);
      }),
  );

  it.live(
    "resolves in-flight waiters with interruption if evict or clear interrupts a download before it starts",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const cache = yield* makeSharedMediaCache;
          const waiter = yield* cache
            .getOrFetch({
              download: Effect.never,
              key: "k1",
              platform: "bluesky",
              url: "https://cdn.peal.example/unstarted.mp4",
            })
            .pipe(Effect.forkChild({ startImmediately: true }));

          // Immediately evict before the forked download fiber gets a turn to run.
          yield* cache.evict("https://cdn.peal.example/unstarted.mp4");

          const exit = yield* Fiber.await(waiter).pipe(Effect.timeoutOption("500 millis"));
          expect(exit._tag).toBe("Some");
          if (exit._tag === "Some") {
            expect(Exit.isFailure(exit.value)).toBe(true);
          }

          const waiter2 = yield* cache
            .getOrFetch({
              download: Effect.never,
              key: "k2",
              platform: "linkedin",
              url: "https://cdn.peal.example/unstarted-clear.mp4",
            })
            .pipe(Effect.forkChild({ startImmediately: true }));
          yield* cache.clear;

          const exit2 = yield* Fiber.await(waiter2).pipe(Effect.timeoutOption("500 millis"));
          expect(exit2._tag).toBe("Some");
          if (exit2._tag === "Some") {
            expect(Exit.isFailure(exit2.value)).toBe(true);
          }
        }),
      ),
  );
});
