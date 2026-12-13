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
import { After, callOf, type Call, Outcome, type Target } from "../Post/Target.ts";
import { EndCall } from "./EndCall.command.ts";
import { Platform } from "./Platform.external.ts";
import { ownRefusalCodes } from "./RefusalCodes.ts";
import { RoundId } from "./Round.id.ts";
import { idempotencyKeyOf, StartCall } from "./StartCall.command.ts";

/** What a round sends: the social account, and each part left, from the one after the last live. */
const Plan = Schema.Struct({
  socialAccountId: Schema.NullOr(SocialAccountId),
  parts: Schema.Array(Schema.Struct({ index: Schema.Int, delaySeconds: Schema.Int })),
});

/**
 * How a call step ended: a call made or resumed and its outcome, a call an
 * earlier run already ended (with what followed), or nothing to call.
 */
const Called = Schema.Union([
  Schema.TaggedStruct("Called", { outcome: Outcome }),
  Schema.TaggedStruct("Ended", { after: After }),
  Schema.TaggedStruct("Stopped", {}),
]);
type Called = typeof Called.Type;

/** How a call that never took its turn ends: refused before anything left. */
const notSent: Outcome = {
  _tag: "Refused",
  refusal: "PlatformUnavailable",
  code: ownRefusalCodes.notSent,
  retryAfterMillis: null,
};

const targetOf = (s: PostState, targetId: PostTargetId): Target | undefined =>
  s._tag === "Created" ? s.targets.find((target) => target.targetId === targetId) : undefined;

const planOf = (s: PostState, targetId: PostTargetId, round: number): typeof Plan.Type => {
  const target = targetOf(s, targetId);
  if (
    s._tag !== "Created" ||
    target === undefined ||
    target.round !== round ||
    target.status._tag !== "Publishing"
  ) {
    return { socialAccountId: null, parts: [] };
  }
  return {
    socialAccountId: target.socialAccountId,
    parts: s.content.parts
      .map((part, index) => ({ index, delaySeconds: part.delaySeconds }))
      .slice(target.liveParts.length),
  };
};

/**
 * Sends one round of one target, part by part, each call exactly as the
 * old server's journal did:
 *
 * 1. `call/<part>/<n>` reads the post. A call of this attempt already
 *    ended answers what followed; one begun and never dispatched (the run
 *    stopped while it waited for its social account's turn) sent nothing,
 *    and ends refused `notSent`, to be tried again as a new attempt; one
 *    dispatched and never ended (the run stopped during it, or the
 *    platform's answer was lost) is resumed through `Platform.resume`,
 *    never sent again; otherwise `StartCall` records the call, committed,
 *    and only then is `Platform.publish` called, which records
 *    `DispatchCall` inside the turn just before the request leaves. A
 *    defect of the adapter is an unknown outcome: the request may have
 *    left.
 * 2. `record/<part>/<n>` records how it ended (`EndCall`), which decides
 *    what follows: wait `retry/<part>/<n>` and try again, wait
 *    `delay/<part>` and send the next part, or stop.
 *
 * A step that arrives late (a target cancelled, retried in a later round,
 * a post deleted) finds a state that refuses it: `StartCall` answers Stop.
 */
export class SendTarget extends Domain.Saga(
  "SendTarget",
  {
    key: RoundId,
    input: { postId: PostId, targetId: PostTargetId, round: Schema.Int },
  },
  {
    description:
      "Sends one round of a post's target on its social account, part by part, each call once.",
  },
) {}

export const SendTargetLive = SendTarget.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const platform = yield* Platform;

    return Effect.fn(function* ({ postId, targetId, round }) {
      const plan = yield* Activity.make({
        name: "plan",
        success: Plan,
        execute: posts.get(postId).pipe(Effect.map((s) => planOf(s, targetId, round))),
      });
      const socialAccountId = plan.socialAccountId;
      if (socialAccountId === null) return;

      const ask = (
        part: number,
        attempt: number,
        call: Pick<Call, "startedAt">,
        key: string,
        resume: boolean,
      ) => {
        const args = {
          socialAccountId,
          postId,
          targetId,
          round,
          attempt,
          part,
          idempotencyKey: key,
          startedAt: call.startedAt,
        };
        return (resume ? platform.resume(args) : platform.publish(args)).pipe(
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
          // The adapter broke during the call: the request may have left.
          Effect.catchDefect(() =>
            Effect.succeed<Called>({
              _tag: "Called",
              outcome: { _tag: "Unknown", reason: "adapterFailure" },
            }),
          ),
        );
      };

      // A call begun by an earlier run: its outcome if it ended; never
      // dispatched, it sent nothing and ends as such (tried again as a new
      // attempt, or cancelled); dispatched, look it up.
      const found = (target: Target, existing: Call, part: number, attempt: number) => {
        if (existing.outcome !== null && existing.after !== null) {
          return Effect.succeed<Called>({ _tag: "Ended", after: existing.after });
        }
        if (!existing.dispatched) {
          return Effect.succeed<Called>({ _tag: "Called", outcome: notSent });
        }
        if (target.status._tag === "Publishing" && target.status.cancelRequested) {
          // A resume may send the post: once cancelled, what went counts, nothing more.
          return Effect.succeed<Called>({
            _tag: "Called",
            outcome: { _tag: "Unknown", reason: "interrupted" },
          });
        }
        return ask(part, attempt, existing, idempotencyKeyOf(targetId, round, part, attempt), true);
      };

      const call = (part: number, attempt: number) =>
        Effect.gen(function* () {
          const beforePost = yield* posts.get(postId);
          const before = targetOf(beforePost, targetId);
          if (before === undefined) return { _tag: "Stopped" } as Called;
          const existing = callOf(before, round, part, attempt);
          if (existing !== undefined) return yield* found(before, existing, part, attempt);
          const { reply } = yield* posts.send(
            StartCall.make({ postId, targetId, round, part, attempt }),
          );
          if (reply.call._tag === "Go") {
            return yield* ask(part, attempt, reply.call, reply.call.idempotencyKey, false);
          }
          // Refused to start: unless a run started this very call meanwhile, nothing goes.
          const afterPost = yield* posts.get(postId);
          const after = targetOf(afterPost, targetId);

          const started = after === undefined ? undefined : callOf(after, round, part, attempt);
          return after !== undefined && started !== undefined
            ? yield* found(after, started, part, attempt)
            : ({ _tag: "Stopped" } as Called);
        });

      for (const [position, part] of plan.parts.entries()) {
        if (position > 0 && part.delaySeconds > 0) {
          yield* DurableClock.sleep({
            name: `delay/${part.index}`,
            duration: Duration.seconds(part.delaySeconds),
            inMemoryThreshold: Duration.zero,
          });
        }
        let attempt = 1;
        for (;;) {
          const called = yield* Activity.make({
            name: `call/${part.index}/${attempt}`,
            success: Called,
            execute: call(part.index, attempt),
          });
          if (called._tag === "Stopped") return;
          const after =
            called._tag === "Ended"
              ? called.after
              : yield* Activity.make({
                  name: `record/${part.index}/${attempt}`,
                  success: After,
                  execute: posts
                    .send(
                      EndCall.make({
                        postId,
                        targetId,
                        round,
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
