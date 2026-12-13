import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { PostCancelled } from "../src/Post/CancelPost.command.ts";
import { PostDeleted } from "../src/Post/DeletePost.command.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { applyAll, type PostState } from "../src/Post/PostState.ts";
import { Release, ReleaseLive } from "../src/Post/Release.policy.ts";
import { PostScheduled } from "../src/Post/SchedulePost.command.ts";
import { PostUnscheduled } from "../src/Post/UnschedulePost.command.ts";
import { Queue } from "../src/Queue/Queue.aggregate.ts";
import { QueueId, slotIdOf } from "../src/Queue/Slot.id.ts";
import {
  at,
  author,
  created,
  mastodon,
  november,
  post,
  postId,
  scheduleAt,
  ws,
} from "./fixtures.ts";

// Delayed async deliveries of `Release` policy: verifies that unschedule ->
// immediate reschedule in the same month does not release the live month/slot,
// and that `DeletePost` landing before `Release` handles `PostUnscheduled` or
// `PostCancelled` still cleans up slot, month claim, and fingerprints.
// Synthetic ids and text only.

const queueId = QueueId.make("queue-synthetic");
const ten = "2026-11-30T10:00:00Z";
const slot = slotIdOf(queueId, at(ten));

const runRelease = (state: PostState, event: PostUnscheduled | PostCancelled) =>
  Effect.gen(function* () {
    const freedSlots: Array<{ readonly slotId: string; readonly postId: string }> = [];
    const releasedClaims: Array<{
      readonly claimId: string;
      readonly workspaceId: string;
      readonly month: string;
    }> = [];
    const fingerprintCommands: Array<{
      readonly _tag: string;
      readonly socialAccountId: string;
      readonly postId: string;
    }> = [];

    const layer = ReleaseLive.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(Post, {
            get: () => Effect.succeed(state),
          } as never),
          Layer.succeed(Queue, {
            send: (cmd: { readonly slotId: string; readonly postId: string }) =>
              Effect.sync(() => {
                freedSlots.push({ slotId: cmd.slotId, postId: cmd.postId });
              }),
          } as never),
          Layer.succeed(Fingerprints, {
            send: (cmd: {
              readonly _tag: string;
              readonly socialAccountId: string;
              readonly postId: string;
            }) =>
              Effect.sync(() => {
                fingerprintCommands.push({
                  _tag: cmd._tag,
                  socialAccountId: cmd.socialAccountId,
                  postId: cmd.postId,
                });
              }),
          } as never),
          Layer.succeed(Allowance, {
            claim: () => Effect.die(new Error("not called here")),
            release: (args: {
              readonly claimId: string;
              readonly workspaceId: string;
              readonly month: string;
            }) =>
              Effect.sync(() => {
                releasedClaims.push(args);
              }),
          } as never),
        ),
      ),
    );

    const handle = yield* Release.pipe(Effect.provide(layer));
    type ReleaseTrigger = {
      readonly source: typeof post;
      readonly event: Parameters<typeof handle>[0]["event"];
      readonly envelope: {
        readonly stream: string;
        readonly seq: number;
        readonly at: DateTime.Utc;
      };
    };
    yield* (handle as (trigger: ReleaseTrigger) => Effect.Effect<void>)({
      source: post,
      event,
      envelope: { stream: `Post/${postId}`, seq: 1, at: DateTime.makeUnsafe(ten) },
    });

    return { freedSlots, releasedClaims, fingerprintCommands };
  });

describe("Release policy under async lag and concurrent transitions", () => {
  it.effect(
    "does not release the month claim or slot when unschedule is followed by immediate reschedule in the same month",
    () =>
      Effect.gen(function* () {
        const unscheduled = PostUnscheduled.make({
          revision: 2,
          freed: { slot, month: november },
        });
        const rescheduled = PostScheduled.make({
          scheduledBy: author,
          schedule: scheduleAt(ten),
          revision: 3,
          slot,
          month: november,
          freed: { slot: null, month: null },
        });
        const liveState = applyAll(
          { _tag: "Absent" },
          [
            created(),
            PostScheduled.make({
              scheduledBy: author,
              schedule: scheduleAt(ten),
              revision: 1,
              slot,
              month: november,
              freed: { slot: null, month: null },
            }),
            unscheduled,
            rescheduled,
          ],
          at(ten),
        );

        const result = yield* runRelease(liveState, unscheduled);

        assert.deepStrictEqual(result.releasedClaims, []);
        assert.deepStrictEqual(result.freedSlots, []);
        assert.deepStrictEqual(
          result.fingerprintCommands.map((cmd) => ({
            _tag: cmd._tag,
            socialAccountId: cmd.socialAccountId,
          })),
          [{ _tag: "KeepFingerprint", socialAccountId: mastodon }],
        );
      }),
  );

  it.effect(
    "still releases slot, month claim, and fingerprints when DeletePost lands before Release processes PostUnscheduled",
    () =>
      Effect.gen(function* () {
        const unscheduled = PostUnscheduled.make({
          revision: 2,
          freed: { slot, month: november },
        });
        const deletedState = applyAll(
          { _tag: "Absent" },
          [
            created(),
            PostScheduled.make({
              scheduledBy: author,
              schedule: scheduleAt(ten),
              revision: 1,
              slot,
              month: november,
              freed: { slot: null, month: null },
            }),
            unscheduled,
            PostDeleted.make(),
          ],
          at(ten),
        );

        const result = yield* runRelease(deletedState, unscheduled);

        assert.deepStrictEqual(result.freedSlots, [{ slotId: slot, postId }]);
        assert.deepStrictEqual(result.releasedClaims, [
          { claimId: `${postId}@${november}`, workspaceId: ws, month: november },
        ]);
        assert.deepStrictEqual(result.fingerprintCommands, [
          { _tag: "DropFingerprint", socialAccountId: mastodon, postId },
        ]);
      }),
  );

  it.effect(
    "still releases slot, month claim, and fingerprints when DeletePost lands before Release processes PostCancelled",
    () =>
      Effect.gen(function* () {
        const cancelled = PostCancelled.make({
          freed: { slot, month: november },
        });
        const deletedState = applyAll(
          { _tag: "Absent" },
          [
            created(),
            PostScheduled.make({
              scheduledBy: author,
              schedule: scheduleAt(ten),
              revision: 1,
              slot,
              month: november,
              freed: { slot: null, month: null },
            }),
            cancelled,
            PostDeleted.make(),
          ],
          at(ten),
        );

        const result = yield* runRelease(deletedState, cancelled);

        assert.deepStrictEqual(result.freedSlots, [{ slotId: slot, postId }]);
        assert.deepStrictEqual(result.releasedClaims, [
          { claimId: `${postId}@${november}`, workspaceId: ws, month: november },
        ]);
        assert.deepStrictEqual(result.fingerprintCommands, [
          { _tag: "DropFingerprint", socialAccountId: mastodon, postId },
        ]);
      }),
  );
});
