import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Post } from "../Post/Post.aggregate.ts";
import type { PostState } from "../Post/PostState.ts";
import type { Target } from "../Post/Target.ts";
import { Platform } from "../Send/Platform.external.ts";
import {
  ChangeAfter,
  type ChangeCall,
  ChangeId,
  ChangeKind,
  ChangeOutcome,
  PartToChange,
  unansweredAfterSending,
} from "./Change.ts";
import { EndChangeCall } from "./EndChangeCall.command.ts";
import { StartChangeCall } from "./StartChangeCall.command.ts";

/** What a change does: the social account, its kind, and each part left, in order. */
const Plan = Schema.Struct({
  socialAccountId: Schema.NullOr(SocialAccountId),
  kind: ChangeKind,
  parts: Schema.Array(PartToChange),
});

const Called = Schema.Union([
  Schema.TaggedStruct("Called", { outcome: ChangeOutcome }),
  Schema.TaggedStruct("Ended", { after: ChangeAfter }),
  Schema.TaggedStruct("Stopped", {}),
]);
type Called = typeof Called.Type;

const targetOf = (s: PostState, targetId: PostTargetId): Target | undefined =>
  s._tag === "Created" ? s.targets.find((target) => target.targetId === targetId) : undefined;

const planOf = (s: PostState, targetId: PostTargetId, changeId: ChangeId): typeof Plan.Type => {
  const target = targetOf(s, targetId);
  const change = target?.change;
  if (
    target === undefined ||
    change === undefined ||
    change.changeId !== changeId ||
    change.status !== "pending"
  ) {
    return { socialAccountId: null, kind: "unpublish", parts: [] };
  }
  return { socialAccountId: target.socialAccountId, kind: change.kind, parts: change.partsLeft };
};

const callOf = (
  target: Target | undefined,
  changeId: ChangeId,
  part: number,
  attempt: number,
): ChangeCall | undefined =>
  target?.change?.changeId === changeId
    ? target.change.calls.find((call) => call.part === part && call.attempt === attempt)
    : undefined;

/**
 * Changes one target live on its social account, part by part, each call recorded
 * before it leaves, as `SendTarget` sends:
 *
 * 1. `call/<part>/<n>` reads the post. A call of this attempt already ended
 *    answers what followed; one begun and never ended is made again as a
 *    resumption (`resumed`: deleting and editing are safe to repeat, but a
 *    post found gone may be the one the first call deleted); otherwise
 *    `StartChangeCall` records the call, committed, and only then is the
 *    platform called. A defect of the adapter may have reached the
 *    platform: it counts as an outage that did, and is tried again.
 * 2. `record/<part>/<n>` records how it ended (`EndChangeCall`), which
 *    decides what follows: wait `retry/<part>/<n>` and try again, go on to
 *    the next part, or stop.
 */
export class ChangeTarget extends Domain.Saga(
  "ChangeTarget",
  {
    key: ChangeId,
    input: { postId: PostId, targetId: PostTargetId, changeId: ChangeId },
  },
  {
    description:
      "Deletes a live post from one social account's platform, or edits one of its parts, each call once.",
  },
) {}

export const ChangeTargetLive = ChangeTarget.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const platform = yield* Platform;

    return Effect.fn(function* ({ postId, targetId, changeId }) {
      const plan = yield* Activity.make({
        name: "plan",
        success: Plan,
        execute: posts.get(postId).pipe(Effect.map((s) => planOf(s, targetId, changeId))),
      });
      const socialAccountId = plan.socialAccountId;
      if (socialAccountId === null) return;

      const ask = (part: (typeof plan.parts)[number], attempt: number, resumed: boolean) => {
        const args = {
          socialAccountId,
          postId,
          targetId,
          changeId,
          part: part.index,
          platformPostId: part.platformPostId,
          attempt,
          resumed,
        };
        const call = (() => {
          switch (plan.kind) {
            case "unpublish":
              return platform.remove(args).pipe(
                Effect.map(({ alreadyGone }): ChangeOutcome => ({
                  _tag: "Removed",
                  alreadyGone,
                })),
              );
            case "edit":
              return platform
                .edit(args)
                .pipe(Effect.map((): ChangeOutcome => ({ _tag: "Edited" })));
            case "pin":
              return platform.pin(args).pipe(Effect.map((): ChangeOutcome => ({ _tag: "Pinned" })));
            case "unpin":
              return platform
                .unpin(args)
                .pipe(Effect.map((): ChangeOutcome => ({ _tag: "Unpinned" })));
            case "commentsEnabled":
              return platform.setCommentsEnabled(args).pipe(
                Effect.map(({ enabled }): ChangeOutcome => ({
                  _tag: "CommentsUpdated",
                  enabled,
                })),
              );
            case "metadata":
              return platform
                .updateMetadata(args)
                .pipe(Effect.map((): ChangeOutcome => ({ _tag: "MetadataUpdated" })));
          }
        })();
        return call.pipe(
          Effect.map((outcome): Called => ({ _tag: "Called", outcome })),
          Effect.catch((refusal) =>
            Effect.succeed<Called>({
              _tag: "Called",
              outcome: {
                _tag: "Refused",
                refusal: refusal._tag,
                code: "code" in refusal ? refusal.code : null,
                retryAfterMillis: refusal._tag === "RateLimited" ? refusal.retryAfterMillis : null,
              },
            }),
          ),
          Effect.catchDefect(() =>
            Effect.succeed<Called>({
              _tag: "Called",
              outcome: {
                _tag: "Refused",
                refusal: "PlatformUnavailable",
                code: unansweredAfterSending,
                retryAfterMillis: null,
              },
            }),
          ),
        );
      };

      const found = (existing: ChangeCall, part: (typeof plan.parts)[number], attempt: number) =>
        existing.outcome !== null && existing.after !== null
          ? Effect.succeed<Called>({ _tag: "Ended", after: existing.after })
          : ask(part, attempt, true);

      const call = (part: (typeof plan.parts)[number], attempt: number) =>
        Effect.gen(function* () {
          const before = targetOf(yield* posts.get(postId), targetId);
          const existing = callOf(before, changeId, part.index, attempt);
          if (existing !== undefined) return yield* found(existing, part, attempt);
          const { reply } = yield* posts.send(
            StartChangeCall.make({ postId, targetId, changeId, part: part.index, attempt }),
          );
          if (reply.call._tag === "Go") return yield* ask(part, attempt, false);
          const after = callOf(
            targetOf(yield* posts.get(postId), targetId),
            changeId,
            part.index,
            attempt,
          );

          return after === undefined
            ? ({ _tag: "Stopped" } as Called)
            : yield* found(after, part, attempt);
        });

      for (const part of plan.parts) {
        let attempt = 1;
        for (;;) {
          const called = yield* Activity.make({
            name: `call/${part.index}/${attempt}`,
            success: Called,
            execute: call(part, attempt),
          });
          if (called._tag === "Stopped") return;
          const after =
            called._tag === "Ended"
              ? called.after
              : yield* Activity.make({
                  name: `record/${part.index}/${attempt}`,
                  success: ChangeAfter,
                  execute: posts
                    .send(
                      EndChangeCall.make({
                        postId,
                        targetId,
                        changeId,
                        part: part.index,
                        attempt,
                        outcome: called.outcome,
                      }),
                    )
                    .pipe(Effect.map(({ reply }) => reply.after)),
                });
          if (after._tag === "Stop") return;
          if (after._tag === "Next") break;
          yield* DurableClock.sleep({
            name: `retry/${part.index}/${attempt}`,
            duration: Duration.millis(after.delayMillis),
            inMemoryThreshold: Duration.zero,
          });
          attempt += 1;
        }
      }
    });
  }),
);
