import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import type { Content } from "peal-domain-blogs/Article/Content";
import type { ArticleState } from "peal-domain-blogs/Article/State";
import {
  type ClearanceAnswer,
  CurrentClearance,
} from "peal-domain-blogs/Clearance/Clearance.context";
import { Clearance } from "peal-domain-blogs/Clearance/Clearance.middleware";
import { Site } from "peal-domain-blogs/Send/Site.external";
import { InternalApi as MediaInternalApi } from "peal-domain-media/InternalApi.api";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ArticleReader } from "../../src/Blogs/ArticleReader.ts";
import { ClearanceLive } from "../../src/Blogs/ClearanceLive.ts";
import { ArticleHoldsLive } from "../../src/Blogs/MediaLive.ts";
import { PlanStanding } from "../../src/Blogs/PlanLive.ts";
import type { Granted, SiteAdapter } from "../../src/Blogs/SiteAdapters.ts";
import { SiteGate, SiteLive } from "../../src/Blogs/SiteLive.ts";
import { WorkspaceApprovals } from "../../src/Blogs/WorkspaceApprovals.ts";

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

const draftArticle = {
  _tag: "Created",
  workspaceId,
  content: contentOf("Synthetic title"),
  held: [],
  change: null,
  status: { _tag: "Draft" },
} as unknown as ArticleState;

const publishingArticle = {
  _tag: "Created",
  workspaceId,
  content: contentOf("Immediate publish title"),
  held: [assetId],
  change: null,
  status: {
    _tag: "Publishing",
    schedule: { at: scheduledAt, timeZone: "Europe/Paris" },
  },
} as unknown as ArticleState;

const updatingArticle = (change: number, updatedTitle: string) =>
  ({
    _tag: "Created",
    workspaceId,
    content: contentOf("Original published title"),
    held: [],
    change: {
      _tag: "Update",
      change,
      content: contentOf(updatedTitle, null),
      held: [],
    },
    status: { _tag: "Published", platformPostId: "site-post-1", unpublishedAt: null },
  }) as unknown as ArticleState;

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

        const fakeMedia = {
          HoldAsset: (_input: unknown, options?: { readonly commandId?: string }) =>
            Effect.sync(() => {
              const cid = options?.commandId ?? "";
              holdCommandIds.push(cid);
              if (!receipts.has(cid)) {
                receipts.add(cid);
                assetHeld = true;
              }
              return { events: [] };
            }),
          ReleaseAsset: (_input: unknown, options?: { readonly commandId?: string }) =>
            Effect.sync(() => {
              const cid = options?.commandId ?? "";
              releaseCommandIds.push(cid);
              if (!receipts.has(cid)) {
                receipts.add(cid);
                assetHeld = false;
              }
              return { events: [] };
            }),
          Delivery: () => Effect.succeed({ kind: "image" as const }),
        };

        const holds = ArticleHoldsLive.pipe(
          Layer.provide(
            Layer.succeed(
              MediaInternalApi.Client,
              fakeMedia as unknown as typeof MediaInternalApi.Client.Service,
            ),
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
        const options = {
          payload: { commandId: sameCommandId, input: { articleId } },
          headers: Headers.empty,
        } as unknown as Parameters<typeof middleware>[1];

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
