import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreatePost,
  MarkMediaReady,
  PealApi,
  ReserveMediaUpload,
  SchedulePost,
} from "@peal/domain";
import type { WorkspaceId } from "@peal/shared/Ids";
import { MediaAssetId, PostId, PostTargetId, SocialAccountId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Headers from "effect/http/Headers";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { fetchMediaBytes } from "../src/adapters/social/MediaFetch.ts";
import type { PublishPostInput } from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterError } from "../src/adapters/social/SocialAdapter.ts";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { DEFAULT_JOB_LEASE_MS } from "../src/db/OperationalStoreTypes.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { publishJobId } from "../src/workers/JobIds.ts";
import { runInSlots } from "../src/workers/JobSlots.ts";
import { runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { makeFakeS3, makeMediaServer, seedWorkspaceWithKey, withS3 } from "./media-harness.ts";

const LARGE_FILE = 100 * 1024 * 1024;

/** Lets virtual time pass, and gives the work that uses real promises (encryption) time to run. */
const passSeconds = (seconds: number, afterEach: Effect.Effect<unknown> = Effect.void) =>
  Effect.gen(function* () {
    for (let second = 0; second < seconds; second += 5) {
      yield* TestClock.adjust("5 seconds");
      yield* Effect.promise(() => Bun.sleep(1));
      yield* afterEach;
    }
  });

const PresignReply = Schema.Struct({ mediaAssetId: Schema.String, objectKey: Schema.String });

interface Owner {
  readonly headers: Headers.Headers;
  readonly name: string;
  readonly workspaceId: WorkspaceId;
}

const connect = (owner: Owner, id: string, platform: "bluesky" | "linkedin", serviceUrl?: string) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;
    const socialAccountId = SocialAccountId.make(id);
    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: id,
        externalAccountId: `ext_${id}`,
        handle: `@${id}`,
        loginKind: null,
        platform,
        socialAccountId,
        tokenExpiresAt: null,
        vaultRef: `vault:${id}`,
        workspaceId: owner.workspaceId,
      }),
      { headers: owner.headers },
    );
    yield* vault.storeSocialCredential({
      accountRefId: id,
      credentials: {
        accessToken: Redacted.make("token"),
        externalAccountId: `ext_${id}`,
        handle: `@${id}`,
        ...(serviceUrl !== undefined ? { serviceUrl } : {}),
      },
      expiresAtMs: null,
      platform,
      refreshToken: null,
      scopes: "",
      workspaceId: owner.workspaceId,
      xAnalyticsOptIn: false,
    });

    return { platform, socialAccountId };
  });

const schedule = (input: {
  readonly dueInMs?: number;
  readonly mediaIds: readonly MediaAssetId[];
  readonly name: string;
  readonly owner: Owner;
  readonly targets: readonly Effect.Success<ReturnType<typeof connect>>[];
}) =>
  Effect.gen(function* () {
    const { mediaIds, name, owner, targets } = input;
    const peal = yield* PealApi.Client;
    const nowMs = yield* Clock.currentTimeMillis;
    const postId = PostId.make(name);
    yield* peal.CreatePost(
      new CreatePost({
        idempotencyKey: `ik_${name}`,
        parts: [{ mediaIds, text: name }],
        postId,
        targets: targets.map((target, index) => ({
          ...target,
          overrideParts: [{ mediaIds, text: `${name} ${String(index)}` }],
          targetId: PostTargetId.make(`tgt_${name}_${String(index)}`),
        })),
        workspaceId: owner.workspaceId,
      }),
      { headers: owner.headers },
    );
    yield* peal.SchedulePost(
      new SchedulePost({
        postId,
        scheduledAt: DateTime.makeUnsafe(nowMs + (input.dueInMs ?? -1000)),
        timeZone: TimeZone.make("UTC"),
        workspaceId: owner.workspaceId,
      }),
      { headers: owner.headers },
    );

    return postId;
  });

/** A server whose storage holds one 100 MB video per workspace, uploaded the way the app does. */
const makePublisher = (
  onPublish: (post: PublishPostInput) => Effect.Effect<void, SocialAdapterError>,
) =>
  Effect.gen(function* () {
    const s3 = makeFakeS3();
    const server = yield* makeMediaServer({
      config: { ...withS3, billingEnabled: false },
      onPublish,
      outbound: (request) => s3.handle(request) ?? { body: "{}", status: 200 },
    });

    const seedOwner = (name: string) =>
      Effect.gen(function* () {
        const { apiKey, ownerHeaders, wsId } = yield* seedWorkspaceWithKey({
          scopes: ["workspace:read", "workspace:write"],
          workspaceId: `ws_${name}`,
        });
        const owner: Owner = { headers: ownerHeaders, name, workspaceId: wsId };

        return { apiKey, owner };
      });

    /** `declaredBytes` is what the caller says about the file after it was uploaded. */
    const uploadVideo = (
      { apiKey, owner }: Effect.Success<ReturnType<typeof seedOwner>>,
      declaredBytes = LARGE_FILE,
    ) =>
      Effect.gen(function* () {
        const peal = yield* PealApi.Client;
        const { workspaceId } = owner;
        const reply = yield* server.request("POST", "/api/media/presign", apiKey, {
          byteSize: LARGE_FILE,
          filename: "clip.mp4",
          mimeType: "video/mp4",
          workspaceId,
        });
        const upload = yield* Effect.promise(() => reply.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(PresignReply)),
        );
        s3.objects.set(upload.objectKey, { contentType: "video/mp4", size: LARGE_FILE });
        const mediaId = MediaAssetId.make(upload.mediaAssetId);
        yield* peal.ReserveMediaUpload(
          new ReserveMediaUpload({
            byteSize: declaredBytes,
            contentType: "video/mp4",
            fileName: "clip.mp4",
            mediaId,
            storageKey: upload.objectKey,
            workspaceId,
          }),
          { headers: owner.headers },
        );
        yield* peal.MarkMediaReady(
          new MarkMediaReady({
            byteSize: declaredBytes,
            durationMs: 1000,
            height: 10,
            mediaId,
            sha256: "a".repeat(64),
            width: 10,
            workspaceId,
          }),
          { headers: owner.headers },
        );
        yield* server.runtime.control.drain;

        return mediaId;
      });

    const statusesOf = (owner: Owner, postId: PostId) =>
      Effect.gen(function* () {
        const peal = yield* PealApi.Client;
        yield* server.runtime.control.drain;
        const view = yield* peal.WorkspacePosts.get(owner.workspaceId, { headers: owner.headers });
        const post = view?.posts[postId];

        return { post: post?.status, targets: (post?.targets ?? []).map(({ status }) => status) };
      });

    /** Runs the publisher while `seconds` pass, or until it has nothing left to do. */
    const publishFor = (seconds: number) =>
      Effect.gen(function* () {
        const run = yield* Effect.forkChild(runPostDispatchOnce());
        yield* passSeconds(seconds, server.runtime.control.drain);
        const isDone = run.pollUnsafe() !== undefined;
        yield* Fiber.interrupt(run);

        return isDone;
      });

    return {
      publishFor,
      drain: server.runtime.control.drain,
      seedOwner,
      services: server.services,
      statusesOf,
      uploadVideo,
    };
  });

describe("a post that takes long", () => {
  it.effect(
    "gives its slot to others in between, and still reaches every account once",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(1_800_000_000_000);
        const startMs = yield* Clock.currentTimeMillis;
        const sentAt = new Map<string, number[]>();
        const publisher = yield* makePublisher((post) =>
          Effect.gen(function* () {
            yield* Effect.sleep(post.media.length > 0 ? "20 seconds" : "10 millis");
            const nowMs = yield* Clock.currentTimeMillis;
            sentAt.set(post.text, [...(sentAt.get(post.text) ?? []), (nowMs - startMs) / 1000]);
          }),
        );
        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const large = yield* Effect.forEach(
            ["busy1", "busy2"],
            (name) =>
              Effect.gen(function* () {
                const seeded = yield* publisher.seedOwner(name);
                const { owner } = seeded;
                const mediaIds = [yield* publisher.uploadVideo(seeded)];
                const account = yield* connect(owner, `soc_${name}`, "bluesky");
                const targets = Array.from({ length: 20 }, () => account);

                return yield* Effect.forEach(
                  [`${name}_a`, `${name}_b`],
                  (post) =>
                    Effect.map(schedule({ mediaIds, name: post, owner, targets }), (postId) => ({
                      owner,
                      postId,
                    })),
                  { concurrency: 1 },
                );
              }),
            { concurrency: 1 },
          );
          const { owner } = yield* publisher.seedOwner("customer");
          const account = yield* connect(owner, "soc_customer", "bluesky");
          yield* schedule({
            dueInMs: 30_000,
            mediaIds: [],
            name: "on_time",
            owner,
            targets: [account],
          });
          yield* publisher.drain;

          const isDone = yield* publisher.publishFor(1200);

          expect(isDone).toBe(true);
          expect(sentAt.get("on_time 0")).toHaveLength(1);
          expect(sentAt.get("on_time 0")?.[0]).toBeLessThan(180);
          expect([...sentAt.values()].filter((times) => times.length !== 1)).toEqual([]);
          expect(sentAt.size).toBe(81);
          for (const { owner: sender, postId } of large.flat()) {
            const { post, targets } = yield* publisher.statusesOf(sender, postId);
            expect(post).toBe("published");
            expect(new Set(targets)).toEqual(new Set(["published"]));
            const job = yield* store.getJob(publishJobId(sender.workspaceId, postId).id);
            expect(job?.status).toBe("completed");
          }
        }).pipe(Effect.provide(publisher.services));
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "reaches an account on a server of its own after many large files",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(1_800_000_000_000);
        const publisher = yield* makePublisher(() => Effect.sleep("60 seconds"));
        yield* Effect.gen(function* () {
          const seeded = yield* publisher.seedOwner("mixed");
          const { owner } = seeded;
          const mediaIds = [yield* publisher.uploadVideo(seeded)];
          const linkedin = yield* connect(owner, "soc_page", "linkedin");
          const ownServer = yield* connect(owner, "soc_own", "bluesky", "https://pds.example");
          const postId = yield* schedule({
            mediaIds,
            name: "mixed",
            owner,
            targets: [...Array.from({ length: 12 }, () => linkedin), ownServer],
          });
          yield* publisher.drain;

          yield* publisher.publishFor(1200);

          const outcome = yield* publisher.statusesOf(owner, postId);
          expect(outcome).toEqual({
            post: "published",
            targets: Array.from({ length: 13 }, () => "published" as const),
          });
        }).pipe(Effect.provide(publisher.services));
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "doesn't try an account again that refused it in an earlier turn",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(1_800_000_000_000);
        const tried: string[] = [];
        const publisher = yield* makePublisher((post) => {
          tried.push(post.text);

          return post.text === "refused 0"
            ? Effect.fail(
                new SocialAdapterError({
                  kind: "content_rejected",
                  platform: "bluesky",
                  reason: "Not allowed",
                }),
              )
            : Effect.sleep("60 seconds");
        });
        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const store = yield* OperationalStore;
          const { owner } = yield* publisher.seedOwner("refused");
          const account = yield* connect(owner, "soc_refused", "bluesky");
          const targets = Array.from({ length: 16 }, () => account);
          const postId = yield* schedule({ mediaIds: [], name: "refused", owner, targets });
          yield* publisher.drain;

          yield* publisher.publishFor(600);

          expect(tried.toSorted()).toEqual(
            targets.map((_, index) => `refused ${String(index)}`).toSorted(),
          );
          const { post, targets: statuses } = yield* publisher.statusesOf(owner, postId);
          expect(post).toBe("partialFailure");
          expect(statuses.filter((status) => status === "failed")).toHaveLength(1);
          const jobId = publishJobId(owner.workspaceId, postId).id;
          expect((yield* store.getJob(jobId))?.status).toBe("failed");

          const nowMs = yield* Clock.currentTimeMillis;
          // Scheduled again, it goes to the account that refused it, and to no other.
          yield* peal.SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe(nowMs),
              timeZone: TimeZone.make("UTC"),
              workspaceId: owner.workspaceId,
            }),
            { headers: owner.headers },
          );
          yield* publisher.drain;
          yield* publisher.publishFor(60);
          expect(tried.slice(16)).toEqual(["refused 0"]);
        }).pipe(Effect.provide(publisher.services));
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect("keeps its lease for as long as it runs", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_800_000_000_000);
      const publisher = yield* makePublisher(() => Effect.void);
      yield* Effect.gen(function* () {
        const store = yield* OperationalStore;
        yield* store.enqueueJob({
          fingerprint: null,
          id: "job_long",
          kind: "publishPost",
          maxAttempts: 3,
          payloadJson: "{}",
          runAtMs: 0,
          targetRef: "post",
          workspaceId: "ws_long",
        });
        const run = yield* runInSlots({
          claim: (limit) => Effect.orDie(store.claimDueJobs("publishPost", limit)),
          run: () => Effect.never,
          slots: 1,
          worker: "post-dispatch",
        }).pipe(Effect.forkChild);
        yield* passSeconds((3 * DEFAULT_JOB_LEASE_MS) / 1000);

        const claimedByAnother = yield* store.claimDueJobs("publishPost", 1);
        expect(claimedByAnother).toEqual([]);
        const job = yield* store.getJob("job_long");
        expect(job).toMatchObject({ attempts: 1, status: "running" });
        yield* Fiber.interrupt(run);
      }).pipe(Effect.provide(publisher.services));
    }).pipe(Effect.scoped),
  );
});

describe("the size of a file that goes out", () => {
  it.live("is the one it was uploaded with, whatever a caller says later", () =>
    Effect.gen(function* () {
      const held = { most: 0, now: 0 };
      const publisher = yield* makePublisher(() =>
        Effect.acquireUseRelease(
          Effect.sync(() => {
            held.now += 1;
            held.most = Math.max(held.most, held.now);
          }),
          () => Effect.sleep("10 millis"),
          () =>
            Effect.sync(() => {
              held.now -= 1;
            }),
        ),
      );
      yield* Effect.gen(function* () {
        const store = yield* OperationalStore;
        const seeded = yield* publisher.seedOwner("small");
        const { owner } = seeded;
        const mediaIdA = yield* publisher.uploadVideo(seeded, 1);
        const mediaIdB = yield* publisher.uploadVideo(seeded, 1);
        expect((yield* store.getMediaAsset(owner.workspaceId, mediaIdA))?.byteSize).toBe(
          LARGE_FILE,
        );
        expect((yield* store.getMediaAsset(owner.workspaceId, mediaIdB))?.byteSize).toBe(
          LARGE_FILE,
        );

        const account = yield* connect(owner, "soc_small", "bluesky");
        // Two separate posts in the same workspace still serialize against the 100 MB per-holder
        // memory budget, proving the real uploaded size (not `declaredBytes = 1`) is charged.
        yield* schedule({
          mediaIds: [mediaIdA],
          name: "small_a",
          owner,
          targets: [account],
        });
        yield* schedule({
          mediaIds: [mediaIdB],
          name: "small_b",
          owner,
          targets: [account],
        });
        yield* publisher.drain;
        yield* runPostDispatchOnce();

        expect(held.most).toBe(1);
      }).pipe(Effect.provide(publisher.services));
    }).pipe(Effect.scoped),
  );

  it.live("is a limit, so a larger file isn't read", () =>
    Effect.gen(function* () {
      const chunk = new Uint8Array(64);
      const files = PublicHttpFake((request) => ({
        body: chunk,
        headers: request.url.endsWith("/declared.mp4") ? { "content-length": "64" } : {},
        status: 200,
      }));
      const publisher = yield* makePublisher((post) =>
        Effect.gen(function* () {
          const { client } = yield* PublicHttp;
          yield* Effect.forEach(post.media, ({ url }) => fetchMediaBytes(client, "bluesky", url), {
            concurrency: 1,
          });
        }).pipe(Effect.provide(files)),
      );
      yield* Effect.gen(function* () {
        const store = yield* OperationalStore;
        const { owner } = yield* publisher.seedOwner("wrong");
        const account = yield* connect(owner, "soc_wrong", "bluesky");
        const outcomes = yield* Effect.forEach(
          [
            { byteSize: 63, file: "declared" },
            { byteSize: 63, file: "streamed" },
            { byteSize: 64, file: "exact" },
          ],
          ({ byteSize, file }) =>
            Effect.gen(function* () {
              const mediaAssetId = MediaAssetId.make(`med_${file}`);
              const objectKey = `workspaces/${owner.workspaceId}/media/${mediaAssetId}/${file}.mp4`;
              yield* store.saveMediaAsset({
                byteSize,
                contentType: "video/mp4",
                createdAtIso: "2026-12-24T00:00:00.000Z",
                fileName: `${file}.mp4`,
                mediaAssetId,
                objectKey,
                publicUrl: `https://cdn.peal.example/${objectKey}`,
                workspaceId: owner.workspaceId,
              });
              yield* store.enqueueJob({
                fingerprint: null,
                id: `job_${file}`,
                kind: "publishPost",
                maxAttempts: 1,
                payloadJson: JSON.stringify({
                  postId: `post_${file}`,
                  targets: [
                    {
                      media: [
                        {
                          byteSize,
                          mimeType: "video/mp4",
                          url: `https://cdn.peal.example/${objectKey}`,
                        },
                      ],
                      platform: "bluesky",
                      socialAccountId: account.socialAccountId,
                      targetId: "tgt",
                      text: file,
                    },
                  ],
                  workspaceId: owner.workspaceId,
                }),
                runAtMs: 0,
                targetRef: file,
                workspaceId: owner.workspaceId,
              });
              const { failedTargets, publishedTargets } = yield* runPostDispatchOnce();

              return { failedTargets, file, publishedTargets };
            }),
          { concurrency: 1 },
        );

        expect(outcomes).toEqual([
          { failedTargets: 1, file: "declared", publishedTargets: 0 },
          { failedTargets: 1, file: "streamed", publishedTargets: 0 },
          { failedTargets: 0, file: "exact", publishedTargets: 1 },
        ]);
      }).pipe(Effect.provide(publisher.services));
    }).pipe(Effect.scoped),
  );
});
