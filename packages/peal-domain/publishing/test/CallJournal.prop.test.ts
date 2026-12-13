import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Post, quiet, stays, startsOnce } from "../src/Post/Post.aggregate.ts";
import { applyAll, type PostState } from "../src/Post/PostState.ts";
import { TargetRetried } from "../src/Post/RetryTarget.command.ts";
import { isRetryable, type Outcome } from "../src/Post/Target.ts";
import { EndCall } from "../src/Send/EndCall.command.ts";
import { CallStarted, StartCall } from "../src/Send/StartCall.command.ts";
import { created, postId, scheduled, started, t1, t2, thread, twoTargets } from "./fixtures.ts";

// The rule the old server's journal kept, stated as a property and run on
// the post's real `decide` and `evolve`: whatever the runs of the sending
// saga ask, in whatever order, as often as a crash makes them ask again, a
// call that started is never started again, and stays started with its
// time. Any sequence of starts, ends and retries of a two-part post on two
// social accounts keeps it. (`Verify` reads the model, with the opaque functions
// below, but did not finish in ten minutes on the whole `Post` aggregate:
// see the report.)

const Step = Schema.Union([
  Schema.TaggedStruct("Start", {
    target: Schema.Literals([0, 1]),
    round: Schema.Literals([1, 2]),
    part: Schema.Literals([0, 1]),
    attempt: Schema.Literals([1, 2, 3]),
  }),
  Schema.TaggedStruct("End", {
    target: Schema.Literals([0, 1]),
    round: Schema.Literals([1, 2]),
    part: Schema.Literals([0, 1]),
    attempt: Schema.Literals([1, 2, 3]),
    outcome: Schema.Literals(["live", "unknown", "unavailable", "badRequest"]),
  }),
  Schema.TaggedStruct("Retry", { target: Schema.Literals([0, 1]) }),
  Schema.TaggedStruct("Wait", { seconds: Schema.Literals([1, 60, 3600]) }),
]);
type Step = typeof Step.Type;

const outcomeOf = (kind: "live" | "unknown" | "unavailable" | "badRequest", n: number): Outcome =>
  kind === "live"
    ? {
        _tag: "Live",
        platformPostId: `status-${n}`,
        permalink: null,
        keptPrivate: false,
        thumbnailNotSet: false,
      }
    : kind === "unknown"
      ? { _tag: "Unknown", reason: "noResponse" }
      : {
          _tag: "Refused",
          refusal: kind === "unavailable" ? "PlatformUnavailable" : "BadRequest",
          code: null,
          retryAfterMillis: null,
        };

const decide = Post.definition.decide;

const eventsOf = <E>(
  decision: ReadonlyArray<E> | Effect.Effect<ReadonlyArray<E>>,
): ReadonlyArray<E> => (Array.isArray(decision) ? decision : []);

type StartCallDecide = (
  s: PostState,
  cmd: StartCall,
  ctx: Parameters<typeof decide.StartCall>[2],
) => ReturnType<typeof decide.StartCall>;

// Runs the steps on the post, and answers whether the rule held after each.
const holds = (
  steps: ReadonlyArray<Step>,
  startCall: StartCallDecide = decide.StartCall,
): boolean => {
  let now = DateTime.makeUnsafe("2026-11-30T12:00:00Z");
  let state = applyAll(
    { _tag: "Absent" },
    [created(thread, twoTargets), scheduled("2026-11-30T12:00:00Z"), started()],
    now,
  );
  for (const [n, step] of steps.entries()) {
    const before = state;
    if (step._tag === "Wait") {
      now = DateTime.add(now, { seconds: step.seconds });
      continue;
    }
    const targetId = step.target === 0 ? t1 : t2;
    if (step._tag === "Retry") {
      const target =
        state._tag === "Created"
          ? state.targets.find((each) => each.targetId === targetId)
          : undefined;
      if (target !== undefined && isRetryable(target)) {
        state = applyAll(state, [TargetRetried.make({ targetId, round: target.round + 1 })], now);
      }
    } else if (step._tag === "Start") {
      const command = StartCall.make({
        postId,
        targetId,
        round: step.round,
        part: step.part,
        attempt: step.attempt,
      });
      state = applyAll(
        state,
        eventsOf(
          startCall(state, command, {
            id: postId,
            commandId: `start:${n}`,
            stream: `Post:${postId}`,
            version: n,
            now,
          }),
        ),
        now,
      );
    } else {
      const command = EndCall.make({
        postId,
        targetId,
        round: step.round,
        part: step.part,
        attempt: step.attempt,
        outcome: outcomeOf(step.outcome, n),
      });
      state = applyAll(
        state,
        eventsOf(
          decide.EndCall(state, command, {
            id: postId,
            commandId: `end:${n}`,
            stream: `Post:${postId}`,
            version: n,
            now,
          }),
        ),
        now,
      );
    }
    if (state._tag === "Created" && !state.targets.every((target) => startsOnce(target.calls)))
      return false;
    if (!stays(before, state)) return false;
    if (!quiet(before, state)) return false;
  }
  return true;
};

describe("the call journal", () => {
  it.prop(
    "a call that started is never started again, stays started with its time, and an unconfirmed target starts none",
    { steps: Schema.Array(Step).check(Schema.isMaxLength(40)) },
    ({ steps }) => holds(steps),
    { timeout: 60_000, arbitrary: { runs: 1000 } },
  );

  it("the property catches a journal that would start a call again", () => {
    const again = { _tag: "Start", target: 0, round: 1, part: 0, attempt: 1 } as const;
    // A naive journal: every start is recorded, even of a call already started.
    const naive: StartCallDecide = (_, cmd) =>
      [
        CallStarted.make({
          targetId: cmd.targetId,
          round: cmd.round,
          part: cmd.part,
          attempt: cmd.attempt,
          idempotencyKey: "key",
        }),
      ] as never;
    expect(holds([again, again])).toBe(true);
    expect(holds([again, again], naive)).toBe(false);
  });
});
