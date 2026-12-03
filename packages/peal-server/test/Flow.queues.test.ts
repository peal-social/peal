import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import {
  connect,
  opened,
  publishOnce,
  registerThirdWaveTests,
  served,
  waitFor,
} from "./flow-support.ts";

/** A target's live change as the post's details show it. */
const changeOf = (state: unknown) =>
  (
    state as {
      readonly targets?: ReadonlyArray<{
        readonly change?: { readonly status: string; readonly calls: ReadonlyArray<unknown> };
        readonly removedAt?: unknown;
        readonly editedAt?: unknown;
      }>;
    }
  ).targets?.[0];

describe("queues and live changes", () => {
  it.live(
    "a post sent with NextSlot takes the queue's next free time, and the next post the time after",
    () =>
      Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("queue");
        const { socialAccountId } = yield* connect(workspaceId, headers, "queue-1");
        const publishing = yield* PublishingApi.Client;
        const queueId = QueueId.make("queue-daily");
        const every = [
          "monday",
          "tuesday",
          "wednesday",
          "thursday",
          "friday",
          "saturday",
          "sunday",
        ] as const;
        yield* publishing.CreateQueue(
          {
            queueId,
            workspaceId,
            isDefault: false,
            name: "Every day",
            week: every.map((day) => ({ day, time: { hour: 9, minute: 0 } })),
            timeZone: TimeZone.make("UTC"),
            socialAccountIds: [socialAccountId],
          },
          { headers, consistency: "strong" },
        );
        const send = (n: number) =>
          publishing.SendPost(
            {
              postId: PostId.make(`post-queued-${n}`),
              workspaceId,
              content: { parts: [{ text: `Queued ${n}`, media: [], delaySeconds: 0 }] },
              targets: [{ targetId: PostTargetId.make(`target-queued-${n}`), socialAccountId }],
              when: { _tag: "NextSlot" },
              queueId,
              allowDuplicate: false,
            },
            { headers, consistency: "strong" },
          );
        yield* send(1);
        yield* send(2);
        const timeOf = (n: number) =>
          publishing.Details.get(PostId.make(`post-queued-${n}`), { headers }).pipe(
            Effect.map((state) =>
              state?._tag === "Created" && state.status._tag === "Scheduled"
                ? state.status.schedule.at
                : undefined,
            ),
          );
        const first = yield* waitFor(timeOf(1), (at) => at !== undefined);
        const second = yield* waitFor(timeOf(2), (at) => at !== undefined);
        const now = yield* DateTime.now;
        assert.isTrue(first !== undefined && DateTime.isGreaterThan(first, now));
        assert.strictEqual(DateTime.getPartUtc(first!, "hour"), 9);
        assert.strictEqual(
          DateTime.toEpochMillis(second!) - DateTime.toEpochMillis(first!),
          24 * 60 * 60 * 1000,
        );
        const timetable = yield* waitFor(
          publishing.Timetable.get(queueId, { headers }),
          (queue) => queue?._tag === "Kept" && queue.held.length === 2,
        );
        assert.strictEqual(timetable?._tag === "Kept" ? timetable.held.length : 0, 2);
      }).pipe(Effect.provide(served("memory"))),
    60_000,
  );

  it.live(
    "a published post is edited, then unpublished, on the platform: once each",
    () =>
      Effect.gen(function* () {
        const { headers, postId, targetId, publishing, fake, workspaceId } = yield* publishOnce(
          "changes",
          { _tag: "answer" },
        );
        yield* publishing.EditTarget(
          { postId, workspaceId, targetId, part: 0, text: "Hello again, edited" },
          { headers, consistency: "strong" },
        );
        const edited = yield* waitFor(
          publishing.Details.get(postId, { headers }),
          (state) => changeOf(state)?.editedAt !== undefined,
        );
        assert.strictEqual(changeOf(edited)?.change?.status, "done");
        yield* publishing.UnpublishTarget({ postId, targetId }, { headers, consistency: "strong" });
        const removed = yield* waitFor(
          publishing.Details.get(postId, { headers }),
          (state) => changeOf(state)?.removedAt !== undefined,
        );
        assert.strictEqual(changeOf(removed)?.change?.status, "done");
        const post = (yield* fake.posts)[0];
        assert.deepInclude(post, { text: "Hello again, edited", edits: 1, removed: true });
        assert.deepStrictEqual(yield* fake.callsByKind, {
          publish: 1,
          remove: 1,
          edit: 1,
          reply: 0,
        });
      }).pipe(Effect.provide(served("memory"))),
    60_000,
  );

  it.live(
    "an edit whose answer is lost leaves the change unconfirmed, and nothing is sent twice",
    () =>
      Effect.gen(function* () {
        const { headers, postId, targetId, publishing, fake, workspaceId } = yield* publishOnce(
          "lost-edit",
          { _tag: "answer" },
        );
        yield* fake.set({ _tag: "lose" });
        yield* publishing.EditTarget(
          { postId, workspaceId, targetId, part: 0, text: "An edit whose answer is lost" },
          { headers, consistency: "strong" },
        );
        // The call ends unanswered: the change waits to try again, a minute on.
        const pending = yield* waitFor(publishing.Details.get(postId, { headers }), (state) => {
          const target = changeOf(state);
          return (
            target?.change?.status === "pending" &&
            target.change.calls.length === 1 &&
            JSON.stringify(target.change.calls[0]).includes("unansweredAfterSending")
          );
        });
        assert.strictEqual(changeOf(pending)?.editedAt, undefined);
        yield* Effect.sleep("1500 millis");
        assert.strictEqual((yield* fake.callsByKind).edit, 1);
        assert.strictEqual((yield* fake.posts)[0]?.edits, 1);
      }).pipe(Effect.provide(served("memory"))),
    60_000,
  );
});

registerThirdWaveTests("memory");
