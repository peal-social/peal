import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { AllowanceClaim, type ClaimAnswer } from "peal-domain-publishing/Allowance/Claim.context";
import { MonthlyAllowance } from "peal-domain-publishing/Allowance/MonthlyAllowance.middleware";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { type Month, monthOf } from "peal-domain-publishing/Schedule/Schedule";
import { MonthlyAllowanceLive, PostClaims } from "../src/Publishing/AllowanceLive.ts";
import { OutgoingReader } from "../src/Publishing/OutgoingReader.ts";

// The `MonthlyAllowance` middleware over a billing that, as billing's
// `ClaimUsage` does, takes no claim on a month before the current one
// (`NotCurrentPeriod`, which the commands do not declare). A time in an
// earlier month must reach the decision, which refuses it as past, without
// a claim. Synthetic ids only.

const now = DateTime.makeUnsafe("2026-12-01T00:00:20Z");
const postId = "post-synthetic";
const workspaceId = "ws-synthetic";

/** The middleware over a billing that records each month claimed, and a post that waits for approval in `pending`. */
const world = (pending?: Month) => {
  const claimed: Array<string> = [];
  const claims = Layer.succeed(PostClaims, {
    claim: ({ month }) =>
      Effect.gen(function* () {
        if (month < monthOf(yield* DateTime.now))
          return yield* Effect.die(new Error("NotCurrentPeriod"));
        claimed.push(month);
        return { _tag: "Granted" as const, month, fresh: true };
      }),
    release: () => Effect.void,
  });
  const post = {
    _tag: "Created",
    workspaceId,
    status: { _tag: "PendingApproval", month: pending },
  };
  const reader = Layer.succeed(OutgoingReader, {
    read: () => Effect.succeed(post as unknown as PostState),
    rule: () => Effect.die(new Error("not read here")),
    timetable: () => Effect.die(new Error("not read here")),
    dispatch: () => Effect.die(new Error("not dispatched here")),
    fill: () => Effect.void,
  });
  return { claimed, layer: MonthlyAllowanceLive.pipe(Layer.provide(Layer.merge(claims, reader))) };
};

/** Runs a command's input through the middleware, and gives what its decision would read. */
const decide = (input: Record<string, unknown>) =>
  Effect.gen(function* () {
    const middleware = yield* MonthlyAllowance;
    let read: ClaimAnswer | undefined;
    const decision = Effect.gen(function* () {
      read = yield* AllowanceClaim;
    });
    const options = { payload: { input }, headers: Headers.empty } as unknown as Parameters<
      typeof middleware
    >[1];
    yield* Effect.scoped(middleware(decision as never, options));
    return read;
  });

const instant = (at: string) => ({
  _tag: "Instant",
  at: DateTime.makeUnsafe(at),
  timeZone: "Europe/Paris",
});

describe("the monthly allowance", () => {
  it.effect("claims nothing for a time in an earlier month: the decision refuses it as past", () =>
    Effect.gen(function* () {
      yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
      const { claimed, layer } = world();
      const read = yield* decide({
        postId,
        workspaceId,
        when: instant("2026-10-22T09:00:00Z"),
      }).pipe(Effect.provide(layer));
      assert.deepStrictEqual(claimed, []);
      assert.strictEqual(read?._tag, "Granted");
    }),
  );

  it.effect("claims the month of now for a time just passed, which the decision moves to now", () =>
    Effect.gen(function* () {
      yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
      const { claimed, layer } = world();
      const read = yield* decide({
        postId,
        workspaceId,
        when: instant("2026-11-30T23:59:50Z"),
      }).pipe(Effect.provide(layer));
      assert.deepStrictEqual(claimed, ["2026-12"]);
      assert.deepStrictEqual(read, { _tag: "Granted", month: monthOf(now) });
    }),
  );

  it.effect("claims the month a later time falls in", () =>
    Effect.gen(function* () {
      yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
      const { claimed, layer } = world();
      yield* decide({ postId, workspaceId, when: instant("2027-02-03T10:00:00Z") }).pipe(
        Effect.provide(layer),
      );
      assert.deepStrictEqual(claimed, ["2027-02"]);
    }),
  );

  it.effect(
    "claims nothing to approve a post whose month passed while it waited: the approval is late",
    () =>
      Effect.gen(function* () {
        yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
        const { claimed, layer } = DateTime.makeUnsafe("2026-11-12T09:00:00Z").pipe(monthOf, world);
        yield* decide({ postId }).pipe(Effect.provide(layer));
        assert.deepStrictEqual(claimed, []);
        const waiting = now.pipe(monthOf, world);
        yield* decide({ postId }).pipe(Effect.provide(waiting.layer));
        assert.deepStrictEqual(waiting.claimed, ["2026-12"]);
      }),
  );
});
