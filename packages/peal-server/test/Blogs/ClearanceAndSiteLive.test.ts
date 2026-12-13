import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import type { Content } from "peal-domain-blogs/Article/Content";
import type { ArticleState, Written as WrittenArticle } from "peal-domain-blogs/Article/State";
import {
  type ClearanceAnswer,
  CurrentClearance,
} from "peal-domain-blogs/Clearance/Clearance.context";
import { Clearance } from "peal-domain-blogs/Clearance/Clearance.middleware";
import { Site } from "peal-domain-blogs/Send/Site.external";
import { Key } from "peal-domain-media/Asset/Key";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { TimeZone } from "peal-domain-shared/TimeZone";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ArticleReader } from "../../src/Blogs/ArticleReader.ts";
import { ClearanceLive } from "../../src/Blogs/ClearanceLive.ts";
import { ArticleHoldsLive } from "../../src/Blogs/MediaLive.ts";
import { PlanStanding } from "../../src/Blogs/PlanLive.ts";
import type { Granted, SiteAdapter } from "../../src/Blogs/SiteAdapters.ts";
import { SiteGate, SiteLive } from "../../src/Blogs/SiteLive.ts";
import { WorkspaceApprovals } from "../../src/Blogs/WorkspaceApprovals.ts";
import { mockMediaClient, rpcMiddlewareOptions, stubReceipt } from "../stubs.ts";

// Regression tests for C-07 (Blogs):
// 1. `ClearanceLive` must mint a fresh per-attempt hold commandId so retrying
//    after a refused `ScheduleArticle` (which rolled back the Attempt 1 hold)
//    acquires a live hold in Media rather than replaying Attempt 1's cached
//    `HoldAsset` receipt as a no-op, and must read live `ArticleSnapshot`
//    (`ArticleReader.current`) even when `Outgoing` view lags.
// 2. `SiteLive` must read live `ArticleSnapshot` (`ArticleReader.current`) on
//    immediate sends and live updates instead of failing with spurious
//    `BadRequest` when the `Outgoing` view lags.
// Synthetic ids and text only.

const workspaceId = WorkspaceId.make("ws-blogs-synthetic");
const socialAccountId = SocialAccountId.make("sa-blogs-synthetic");
const articleId = ArticleId.make("article-blogs-synthetic");
const assetId = MediaAssetId.make("asset-blogs-synthetic");
const secondAssetId = MediaAssetId.make("asset-blogs-synthetic-2");
const scheduledAt = DateTime.makeUnsafe("2026-12-06T12:00:00Z");

const contentOf = (title: string, coverId: MediaAssetId | null = assetId): Content => ({
  title,
  body: {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "Synthetic body." }] }],
  },
  excerpt: null,
  tags: [],
  categories: [],
  coverId,
  siteStatus: "publish",
});

const stubImageDelivery = (input: { readonly assetId: MediaAssetId }) =>
  Effect.succeed({
    assetId: input.assetId,
    contentType: "image/png" as const,
    kind: "image" as const,
    byteSize: 1024,
    metadata: { width: 100, height: 100, durationMs: null, codec: null, pages: null },
    altText: null,
    fileName: `${input.assetId}.png`,
    key: Key.make(`${workspaceId}/${input.assetId}.png`),
    download: {
      method: "GET" as const,
      url: `https://storage.example.invalid/${input.assetId}.png`,
      headers: {},
      expiresAt: scheduledAt,
    },
  });

const makeArticle = (
  overrides: Partial<Omit<WrittenArticle, "_tag" | "workspaceId">>,
): WrittenArticle => ({
  _tag: "Created",
  workspaceId,
  socialAccountId,
  platform: "wordpress",
  authorId: null,
  content: contentOf("Synthetic title"),
  revision: 1,
  round: 0,
  status: { _tag: "Draft" },
  held: [],
  calls: [],
  toCheck: null,
  change: null,
  changes: 0,
  ...overrides,
});

const draftArticle: WrittenArticle = makeArticle({});

const publishingArticle: WrittenArticle = makeArticle({
  content: contentOf("Immediate publish title"),
  held: [assetId],
  status: {
    _tag: "Publishing",
    schedule: { at: scheduledAt, timeZone: TimeZone.make("Europe/Paris") },
    dueAt: scheduledAt,
    since: scheduledAt,
  },
});

const updatingArticle = (change: number, updatedTitle: string): WrittenArticle =>
  makeArticle({
    content: contentOf("Original published title"),
    change: {
      _tag: "Update",
      change,
      content: contentOf(updatedTitle, null),
      held: [],
    },
    status: {
      _tag: "Published",
      schedule: { at: scheduledAt, timeZone: TimeZone.make("Europe/Paris") },
      platformPostId: "site-post-1",
      permalink: null,
      publishedAt: scheduledAt,
      updatedAt: null,
      unpublishedAt: null,
    },
  });

describe("Blogs ClearanceLive per-attempt hold isolation (C-07)", () => {
  it.effect(
    "retrying with the same commandId after ScheduleArticle rejects re-holds the media asset instead of hitting a cached HoldAsset receipt",
    () =>
      Effect.gen(function* () {
        // Models Media's Asset aggregate with DurableObjects commandId receipt deduplication:
        // a repeated commandId replays the cached receipt as a NO-OP without mutating `assetHeld`.
        let assetHeld = false;
        const receipts = new Set<string>();
        const holdCommandIds: Array<string> = [];
        const releaseCommandIds: Array<string> = [];

        const holds = ArticleHoldsLive.pipe(
          Layer.provide(
            mockMediaClient({
              HoldAsset: (_input, options) =>
                Effect.sync(() => {
                  const cid = options?.commandId ?? "";
                  holdCommandIds.push(cid);
                  if (!receipts.has(cid)) {
                    receipts.add(cid);
                    assetHeld = true;
                  }
                  return stubReceipt(`Asset:${assetId}`, undefined);
                }),
              ReleaseAsset: (_input, options) =>
                Effect.sync(() => {
                  const cid = options?.commandId ?? "";
                  releaseCommandIds.push(cid);
                  if (!receipts.has(cid)) {
                    receipts.add(cid);
                    assetHeld = false;
                  }
                  return stubReceipt(`Asset:${assetId}`, undefined);
                }),
              Delivery: stubImageDelivery,
            }),
          ),
        );
        // Outgoing view lags (`Absent`), while authoritative ArticleSnapshot returns `draftArticle`.
        const reader = Layer.succeed(ArticleReader, {
          read: () => Effect.succeed({ _tag: "Absent" } as const),
          current: () => Effect.succeed(draftArticle),
          fill: () => Effect.void,
        });
        const approvals = Layer.succeed(WorkspaceApprovals, {
          of: () => Effect.succeed("never" as const),
        });
        const plan = Layer.succeed(PlanStanding, {
          over: () => Effect.succeed(false),
        });

        const layer = ClearanceLive.pipe(
          Layer.provide(Layer.mergeAll(holds, reader, approvals, plan)),
        );

        const middleware = yield* Clearance.pipe(Effect.provide(layer));
        const sameCommandId = "cmd-schedule-retry-same-id";
        const options = rpcMiddlewareOptions({ commandId: sameCommandId, input: { articleId } });

        // Attempt 1: ClearanceLive holds asset A, then ScheduleArticle rejects -> rollback releases A
        const attempt1: unknown = yield* Effect.scoped(
          middleware(Effect.fail("ScheduleRejected" as const) as never, options),
        ).pipe(Effect.flip);
        assert.strictEqual(attempt1, "ScheduleRejected");
        assert.strictEqual(assetHeld, false);
        assert.strictEqual(holdCommandIds.length, 1);
        assert.strictEqual(releaseCommandIds.length, 1);

        // Attempt 2: Retry with the SAME commandId -> must acquire a live hold on A!
        let seenClearance: ClearanceAnswer | undefined;
        yield* Effect.scoped(
          middleware(
            Effect.gen(function* () {
              seenClearance = yield* CurrentClearance;
            }) as never,
            options,
          ),
        );

        assert.deepStrictEqual(seenClearance?.files, [{ assetId, answer: "image" }]);
        assert.strictEqual(holdCommandIds.length, 2);
        assert.notStrictEqual(holdCommandIds[0], holdCommandIds[1]);
        assert.strictEqual(assetHeld, true);
      }),
  );

  it.effect(
    "concurrent UpdateArticle failure never strips Media holds committed by the winning request while still releasing uncommitted assets",
    () =>
      Effect.gen(function* () {
        // Models Media's Asset.holders as a set per (assetId, articleId), not ref-counted.
        const heldAssets = new Set<MediaAssetId>();
        const releasedAssets: Array<MediaAssetId> = [];
        let liveArticle: WrittenArticle = makeArticle({
          content: contentOf("Original published title", null),
          status: {
            _tag: "Published",
            schedule: { at: scheduledAt, timeZone: TimeZone.make("Europe/Paris") },
            platformPostId: "site-post-1",
            permalink: null,
            publishedAt: scheduledAt,
            updatedAt: null,
            unpublishedAt: null,
          },
        });

        const req1Entered = yield* Deferred.make<void>();
        const req2Entered = yield* Deferred.make<void>();
        const allowReq1Commit = yield* Deferred.make<void>();
        const req1Committed = yield* Deferred.make<void>();

        const holds = ArticleHoldsLive.pipe(
          Layer.provide(
            mockMediaClient({
              HoldAsset: (input) =>
                Effect.sync(() => {
                  heldAssets.add(input.assetId);
                  return stubReceipt(`Asset:${input.assetId}`, undefined);
                }),
              ReleaseAsset: (input) =>
                Effect.sync(() => {
                  heldAssets.delete(input.assetId);
                  releasedAssets.push(input.assetId);
                  return stubReceipt(`Asset:${input.assetId}`, undefined);
                }),
              Delivery: stubImageDelivery,
            }),
          ),
        );
        const reader = Layer.succeed(ArticleReader, {
          read: () => Effect.succeed({ _tag: "Absent" } as const),
          current: () => Effect.sync(() => liveArticle),
          fill: () => Effect.void,
        });
        const approvals = Layer.succeed(WorkspaceApprovals, {
          of: () => Effect.succeed("never" as const),
        });
        const plan = Layer.succeed(PlanStanding, {
          over: () => Effect.succeed(false),
        });

        const layer = ClearanceLive.pipe(
          Layer.provide(Layer.mergeAll(holds, reader, approvals, plan)),
        );
        const middleware = yield* Clearance.pipe(Effect.provide(layer));

        const req1Content = contentOf("Update 1", assetId);
        const req2Content: Content = {
          ...contentOf("Update 2", assetId),
          body: {
            type: "doc",
            content: [{ type: "image", attrs: { alt: "synthetic", assetId: secondAssetId } }],
          },
        };

        const opts1 = rpcMiddlewareOptions({
          commandId: "cmd-upd-1",
          input: { articleId, content: req1Content },
        });
        const opts2 = rpcMiddlewareOptions({
          commandId: "cmd-upd-2",
          input: { articleId, content: req2Content },
        });

        // Both requests read `before = []` concurrently and hold `assetId` (+ `secondAssetId` on req2).
        const f1 = yield* middleware(
          Effect.gen(function* () {
            yield* Deferred.succeed(req1Entered, undefined);
            yield* Deferred.await(allowReq1Commit);
            liveArticle = {
              ...liveArticle,
              change: { _tag: "Update", change: 1, content: req1Content, held: [assetId] },
            };
            yield* Deferred.succeed(req1Committed, undefined);

            return "committed" as const;
          }) as never,
          opts1,
        ).pipe(Effect.scoped, Effect.forkChild);

        const f2 = yield* middleware(
          Effect.gen(function* () {
            yield* Deferred.succeed(req2Entered, undefined);
            yield* Deferred.await(req1Committed);
            return yield* Effect.fail("InvalidTransition" as const);
          }) as never,
          opts2,
        ).pipe(Effect.scoped, Effect.forkChild);

        yield* Deferred.await(req1Entered);
        yield* Deferred.await(req2Entered);
        yield* Deferred.succeed(allowReq1Commit, undefined);

        const [r1, r2] = yield* Effect.all([Fiber.await(f1), Fiber.await(f2)], { concurrency: 1 });
        assert.strictEqual(r1._tag, "Success");
        assert.strictEqual(r2._tag, "Failure");
        // Req 1's committed hold on `assetId` MUST survive Req 2's rollback!
        assert.isTrue(heldAssets.has(assetId));
        // Req 2's uncommitted `secondAssetId` IS cleanly released.
        assert.isFalse(heldAssets.has(secondAssetId));
        assert.deepStrictEqual(releasedAssets, [secondAssetId]);
      }),
  );

  it.effect(
    "post-commit ConsistencyTimeout preserves Media holds committed on live ArticleSnapshot",
    () =>
      Effect.gen(function* () {
        let assetHeld = false;
        const releaseCommandIds: Array<string> = [];
        let liveArticle: ArticleState = draftArticle;

        const holds = ArticleHoldsLive.pipe(
          Layer.provide(
            mockMediaClient({
              HoldAsset: () =>
                Effect.sync(() => {
                  assetHeld = true;
                  return stubReceipt(`Asset:${assetId}`, undefined);
                }),
              ReleaseAsset: (_input, options) =>
                Effect.sync(() => {
                  releaseCommandIds.push(options?.commandId ?? "");
                  assetHeld = false;
                  return stubReceipt(`Asset:${assetId}`, undefined);
                }),
              Delivery: stubImageDelivery,
            }),
          ),
        );
        const reader = Layer.succeed(ArticleReader, {
          read: () => Effect.succeed({ _tag: "Absent" } as const),
          current: () => Effect.sync(() => liveArticle),
          fill: () => Effect.void,
        });
        const approvals = Layer.succeed(WorkspaceApprovals, {
          of: () => Effect.succeed("never" as const),
        });
        const plan = Layer.succeed(PlanStanding, {
          over: () => Effect.succeed(false),
        });

        const layer = ClearanceLive.pipe(
          Layer.provide(Layer.mergeAll(holds, reader, approvals, plan)),
        );
        const middleware = yield* Clearance.pipe(Effect.provide(layer));
        const options = rpcMiddlewareOptions({
          commandId: "cmd-schedule-timeout",
          input: { articleId },
        });

        // Command commits ScheduleArticle (article.held = [assetId]), then fails post-commit ConsistencyTimeout.
        const err = yield* Effect.scoped(
          middleware(
            Effect.gen(function* () {
              liveArticle = publishingArticle;
              return yield* Domain.ConsistencyTimeout.make({
                view: "Outgoing",
                key: articleId,
                stream: `Article:${articleId}`,
                version: 1,
              });
            }) as never,
            options,
          ),
        ).pipe(Effect.flip);

        assert.strictEqual((err as { readonly _tag?: string })._tag, "ConsistencyTimeout");
        assert.strictEqual(assetHeld, true);
        assert.deepStrictEqual(releaseCommandIds, []);
      }),
  );
});

describe("Blogs SiteLive authoritative ArticleSnapshot reads (C-07)", () => {
  const siteHarness = (opts: {
    readonly viewState: ArticleState;
    readonly aggregateState: ArticleState;
  }) => {
    let publishedTitle: string | null = null;
    let publishedScheduledAt: DateTime.Utc | null = null;
    let updatedTitle: string | null = null;

    const granted: Granted = {
      socialAccountId,
      workspaceId,
      platform: "wordpress",
      secret: { accessToken: "synthetic-token", refreshToken: null },
      files: {
        get: () => Effect.succeedNone,
        put: () => Effect.void,
      },
    };

    const adapter: SiteAdapter = {
      publish: (call) =>
        Effect.sync(() => {
          publishedTitle = call.content.title;
          publishedScheduledAt = call.scheduledAt;
          return {
            _tag: "Live" as const,
            platformPostId: "site-post-1",
            permalink: null,
            found: false,
          };
        }),
      resume: () => Effect.succeed({ _tag: "Unknown" as const, reason: "noResponse" as const }),
      find: () => Effect.succeed({ _tag: "Absent" as const }),
      update: (call) =>
        Effect.sync(() => {
          updatedTitle = call.content?.title ?? null;
        }),
      unpublish: () => Effect.void,
    };

    const gate = Layer.succeed(SiteGate, {
      through: (_id, run) => run(granted, adapter),
    });

    const reader = Layer.succeed(ArticleReader, {
      read: () => Effect.succeed(opts.viewState),
      current: () => Effect.succeed(opts.aggregateState),
      fill: () => Effect.void,
    });

    return {
      layer: SiteLive.pipe(Layer.provide(Layer.mergeAll(gate, reader, RuntimeContext.phantom))),
      seen: () => ({ publishedTitle, publishedScheduledAt, updatedTitle }),
    };
  };

  it.effect(
    "immediate publish reads authoritative Article aggregate when Outgoing view lags as Absent",
    () =>
      Effect.gen(function* () {
        const { layer, seen } = siteHarness({
          viewState: { _tag: "Absent" },
          aggregateState: publishingArticle,
        });
        const site = yield* Site.pipe(Effect.provide(layer));
        const outcome = yield* site.publish({
          socialAccountId,
          articleId,
          idempotencyKey: "article-idem-1",
          startedAt: scheduledAt,
          since: scheduledAt,
        });
        assert.strictEqual(outcome._tag, "Live");
        assert.strictEqual(seen().publishedTitle, "Immediate publish title");
        assert.deepStrictEqual(seen().publishedScheduledAt, scheduledAt);
      }).pipe(Effect.provide(RuntimeContext.phantom)),
  );

  it.effect(
    "live update reads authoritative Article aggregate when Outgoing view has not projected UpdateRequested",
    () =>
      Effect.gen(function* () {
        const { layer, seen } = siteHarness({
          viewState: draftArticle,
          aggregateState: updatingArticle(1, "Updated synthetic title"),
        });
        const site = yield* Site.pipe(Effect.provide(layer));
        yield* site.update({
          socialAccountId,
          articleId,
          platformPostId: "site-post-1",
          change: 1,
        });
        assert.strictEqual(seen().updatedTitle, "Updated synthetic title");
      }).pipe(Effect.provide(RuntimeContext.phantom)),
  );
});
