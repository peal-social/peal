import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostApproved } from "../src/Approval/ApprovePost.command.ts";
import { requestIdOf } from "../src/Approval/Request.id.ts";
import { PostCancelled } from "../src/Post/CancelPost.command.ts";
import type { Content } from "../src/Post/Content.ts";
import { PostDeleted } from "../src/Post/DeletePost.command.ts";
import { PostEdited } from "../src/Post/EditPost.command.ts";
import { Files } from "../src/Post/Files.external.ts";
import { Holding, HoldingLive } from "../src/Post/Holding.policy.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { applyAll, type PostState } from "../src/Post/PostState.ts";
import { ApprovalRequested, PostScheduled } from "../src/Post/SchedulePost.command.ts";
import { PostUnscheduled } from "../src/Post/UnschedulePost.command.ts";
import {
  at,
  author,
  created,
  hello,
  november,
  oneTarget,
  post,
  postId,
  scheduleAt,
  ws,
} from "./fixtures.ts";

// Delayed async deliveries of `Holding` policy: verifies that concurrent
// EditPost (removing an asset) or DeletePost before Holding processes
// PostUnscheduled/PostCancelled/PostApproved(late) never leaks a media hold,
// and that immediate reschedule keeps the live hold without spuriously holding
// newly added draft assets from stale events.
// Synthetic ids and text only.

const assetA = MediaAssetId.make("asset-a");
const assetB = MediaAssetId.make("asset-b");
const withAssetA: Content = {
  parts: [{ text: "With asset A", media: [assetA], delaySeconds: 0 }],
};
const withAssetB: Content = {
  parts: [{ text: "With asset B", media: [assetB], delaySeconds: 0 }],
};
const ten = "2026-11-30T10:00:00Z";

const scheduledEvent = PostScheduled.make({
  scheduledBy: author,
  schedule: scheduleAt(ten),
  revision: 1,
  slot: null,
  month: november,
  freed: { slot: null, month: null },
});

const runHolding = Effect.fn(function* (
  state: PostState,
  event: PostScheduled | PostUnscheduled | PostCancelled | PostApproved | PostDeleted,
) {
  const held: Array<{
    readonly assetId: string;
    readonly workspaceId: string;
    readonly postId: string;
  }> = [];
  const released: Array<{
    readonly assetId: string;
    readonly workspaceId: string;
    readonly postId: string;
  }> = [];

  const layer = HoldingLive.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(Post, {
          get: () => Effect.succeed(state),
        } as never),
        Layer.succeed(Files, {
          hold: (args: {
            readonly assetId: string;
            readonly workspaceId: string;
            readonly postId: string;
          }) =>
            Effect.sync(() => {
              held.push({
                assetId: args.assetId,
                workspaceId: args.workspaceId,
                postId: args.postId,
              });
            }),
          release: (args: {
            readonly assetId: string;
            readonly workspaceId: string;
            readonly postId: string;
          }) =>
            Effect.sync(() => {
              released.push({
                assetId: args.assetId,
                workspaceId: args.workspaceId,
                postId: args.postId,
              });
            }),
        } as never),
      ),
    ),
  );

  const handle = yield* Holding.pipe(Effect.provide(layer));
  type HoldingTrigger = {
    readonly source: typeof post;
    readonly event: Parameters<typeof handle>[0]["event"];
    readonly envelope: { readonly stream: string; readonly seq: number; readonly at: DateTime.Utc };
  };
  yield* (handle as (trigger: HoldingTrigger) => Effect.Effect<void>)({
    source: post,
    event,
    envelope: { stream: `Post/${postId}`, seq: 2, at: DateTime.makeUnsafe(ten) },
  });

  return { held, released };
});

describe("Holding policy under async lag and concurrent transitions", () => {
  it.effect(
    "releases Asset A when EditPost removes it before Holding processes PostUnscheduled",
    () =>
      Effect.gen(function* () {
        const unscheduled = PostUnscheduled.make({
          revision: 2,
          freed: { slot: null, month: november },
          released: [assetA],
        });
        const editedState = applyAll(
          { _tag: "Absent" },
          [
            created(withAssetA),
            scheduledEvent,
            unscheduled,
            PostEdited.make({ content: hello, targets: oneTarget }),
          ],
          at(ten),
        );

        const result = yield* runHolding(editedState, unscheduled);

        assert.deepStrictEqual(result.held, []);
        assert.deepStrictEqual(result.released, [{ assetId: assetA, workspaceId: ws, postId }]);
      }),
  );

  it.effect("releases Asset A when DeletePost lands before Holding processes PostUnscheduled", () =>
    Effect.gen(function* () {
      const unscheduled = PostUnscheduled.make({
        revision: 2,
        freed: { slot: null, month: november },
        released: [assetA],
      });
      const deletedState = applyAll(
        { _tag: "Absent" },
        [created(withAssetA), scheduledEvent, unscheduled, PostDeleted.make()],
        at(ten),
      );

      const result = yield* runHolding(deletedState, unscheduled);

      assert.deepStrictEqual(result.held, []);
      assert.deepStrictEqual(result.released, [{ assetId: assetA, workspaceId: ws, postId }]);
    }),
  );

  it.effect("releases Asset A when DeletePost lands before Holding processes PostCancelled", () =>
    Effect.gen(function* () {
      const cancelled = PostCancelled.make({
        freed: { slot: null, month: november },
        released: [assetA],
      });
      const deletedState = applyAll(
        { _tag: "Absent" },
        [created(withAssetA), scheduledEvent, cancelled, PostDeleted.make()],
        at(ten),
      );

      const result = yield* runHolding(deletedState, cancelled);

      assert.deepStrictEqual(result.held, []);
      assert.deepStrictEqual(result.released, [{ assetId: assetA, workspaceId: ws, postId }]);
    }),
  );

  it.effect(
    "releases Asset A when EditPost removes it before Holding processes a late PostApproved",
    () =>
      Effect.gen(function* () {
        const requestId = requestIdOf(postId, 1);
        const approvedLate = PostApproved.make({
          requestId,
          subjectHash: "subject-synthetic",
          by: author,
          late: true,
          revision: 2,
          freed: { slot: null, month: november },
          released: [assetA],
        });
        const editedState = applyAll(
          { _tag: "Absent" },
          [
            created(withAssetA),
            ApprovalRequested.make({
              requestId,
              subjectHash: "subject-synthetic",
              requestedBy: author,
              asker: "person",
              schedule: scheduleAt(ten),
              revision: 1,
              slot: null,
              month: november,
              freed: { slot: null, month: null },
            }),
            approvedLate,
            PostEdited.make({ content: hello, targets: oneTarget }),
          ],
          at(ten),
        );

        const result = yield* runHolding(editedState, approvedLate);

        assert.deepStrictEqual(result.held, []);
        assert.deepStrictEqual(result.released, [{ assetId: assetA, workspaceId: ws, postId }]);
      }),
  );

  it.effect(
    "does not release Asset A when unschedule is followed by immediate reschedule keeping Asset A",
    () =>
      Effect.gen(function* () {
        const unscheduled = PostUnscheduled.make({
          revision: 2,
          freed: { slot: null, month: november },
          released: [assetA],
        });
        const rescheduledState = applyAll(
          { _tag: "Absent" },
          [
            created(withAssetA),
            scheduledEvent,
            unscheduled,
            PostScheduled.make({
              scheduledBy: author,
              schedule: scheduleAt(ten),
              revision: 3,
              slot: null,
              month: november,
              freed: { slot: null, month: null },
            }),
          ],
          at(ten),
        );

        const result = yield* runHolding(rescheduledState, unscheduled);

        assert.deepStrictEqual(result.held, []);
        assert.deepStrictEqual(result.released, []);
      }),
  );

  it.effect(
    "does not hold newly added draft Asset B when a stale PostScheduled arrives after UnschedulePost and EditPost",
    () =>
      Effect.gen(function* () {
        const unscheduled = PostUnscheduled.make({
          revision: 2,
          freed: { slot: null, month: november },
          released: [assetA],
        });
        const draftWithB = applyAll(
          { _tag: "Absent" },
          [
            created(withAssetA),
            scheduledEvent,
            unscheduled,
            PostEdited.make({ content: withAssetB, targets: oneTarget }),
          ],
          at(ten),
        );

        const result = yield* runHolding(draftWithB, scheduledEvent);

        assert.deepStrictEqual(result.held, []);
        assert.deepStrictEqual(result.released, []);
      }),
  );
});
