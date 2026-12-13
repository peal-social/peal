import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { AllowanceClaim, type ClaimAnswer } from "peal-domain-publishing/Allowance/Claim.context";
import { MonthlyAllowance } from "peal-domain-publishing/Allowance/MonthlyAllowance.middleware";
import { RequestId } from "peal-domain-publishing/Approval/Request.id";
import type { PostState, Status as PostStatus } from "peal-domain-publishing/Post/PostState";
import { Month, monthOf } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-shared/TimeZone";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NoPartners } from "../src/Billing/Partners.ts";
import {
  MonthlyAllowanceLive,
  PostClaims,
  PostClaimsLive,
} from "../src/Publishing/AllowanceLive.ts";
import { ClaimLedger, MemoryClaimLedger } from "../src/Publishing/ClaimLedger.ts";
import { OutgoingReader } from "../src/Publishing/OutgoingReader.ts";
import { rpcMiddlewareOptions } from "./stubs.ts";

// The `MonthlyAllowance` middleware over a billing that, as billing's
// `ClaimUsage` does, takes no claim on a month before the current one
// (`NotCurrentPeriod`, which the commands do not declare). A time in an
// earlier month must reach the decision, which refuses it as past, without
// a claim. Synthetic ids only.

const now = DateTime.makeUnsafe("2026-12-01T00:00:20Z");
type BillingClient = typeof BillingInternalApi.Client.Service;
const postId = "post-synthetic";
const workspaceId = WorkspaceId.make("ws-synthetic");

const createdPost = (status: PostStatus): PostState => ({
  _tag: "Created",
  workspaceId,
  authorId: null,
  content: { parts: [] },
  targets: [],
  revision: 1,
  requests: 0,
  approvedSubject: null,
  status,
});

const defaultSchedule = { at: now, timeZone: TimeZone.make("Europe/Paris") } as const;

const pendingApprovalStatus = (month: Month): PostStatus => ({
  _tag: "PendingApproval",
  schedule: defaultSchedule,
  slot: null,
  month,
  requestId: RequestId.make("req-synthetic"),
  subjectHash: "hash-synthetic",
  requestedBy: UserId.make("user-synthetic"),
  asker: "person",
});

const scheduledStatus = (month: Month): PostStatus => ({
  _tag: "Scheduled",
  schedule: defaultSchedule,
  slot: null,
  month,
});

/** The middleware over a billing that records each month claimed, and a post that waits for approval in `pending`. */
const world = (pending?: Month) => {
  const claimed: Array<string> = [];
  const claim = ({ month }: { readonly month: Month }) =>
    Effect.gen(function* () {
      const current = yield* DateTime.now;
      if (month < monthOf(current)) return yield* Effect.die(new Error("NotCurrentPeriod"));

      claimed.push(month);
      return { _tag: "Granted" as const, month, fresh: true, round: 1 };
    });
  const claims = Layer.succeed(PostClaims, {
    claim,
    release: () => Effect.void,
    withClaim: (args, run) => Effect.flatMap(claim(args), run),
  });
  const post = createdPost(
    pending === undefined ? { _tag: "Draft" } : pendingApprovalStatus(pending),
  );
  const reader = Layer.succeed(OutgoingReader, {
    read: () => Effect.succeed(post),
    current: () => Effect.succeed(post),
    rule: () => Effect.die(new Error("not read here")),
    timetable: () => Effect.die(new Error("not read here")),
    dispatch: () => Effect.die(new Error("not dispatched here")),
    fill: () => Effect.void,
  });
  return { claimed, layer: MonthlyAllowanceLive.pipe(Layer.provide(Layer.merge(claims, reader))) };
};

/** Runs a command's input through the middleware, and gives what its decision would read. */
const decide = (input: {
  readonly postId: string;
  readonly workspaceId?: WorkspaceId;
  readonly when?: ReturnType<typeof instant>;
}) =>
  Effect.gen(function* () {
    const middleware = yield* MonthlyAllowance;
    let read: ClaimAnswer | undefined;
    const decision = Effect.gen(function* () {
      read = yield* AllowanceClaim;
    });
    const options = rpcMiddlewareOptions({ input });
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

  it.effect(
    "concurrent SchedulePost rollback never steals the winning request's committed billing unit",
    () =>
      Effect.gen(function* () {
        yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
        let billingUsed = 0;
        const receipts = new Set<string>();
        const claimEntered = yield* Deferred.make<void>();
        const releaseClaim = yield* Deferred.make<void>();
        let claimCalls = 0;

        const billing = Layer.succeed(BillingInternalApi.Client, {
          Payer: {
            get: () => Effect.succeed({ customerId: workspaceId }),
          },
          ClaimUsage: (
            _input: Parameters<BillingClient["ClaimUsage"]>[0],
            options?: { readonly commandId?: string },
          ) =>
            Effect.gen(function* () {
              claimCalls += 1;
              if (claimCalls === 1) {
                yield* Deferred.succeed(claimEntered, undefined);
                yield* Deferred.await(releaseClaim);
              }

              const key = options?.commandId ?? `anon-${claimCalls}`;
              if (!receipts.has(key)) {
                receipts.add(key);
                billingUsed += 1;
              }
              return { reply: { metered: true, used: billingUsed } };
            }),
          ReturnUsage: (
            _input: Parameters<BillingClient["ReturnUsage"]>[0],
            options?: { readonly commandId?: string },
          ) =>
            Effect.sync(() => {
              const key = options?.commandId ?? "ret";
              if (!receipts.has(key)) {
                receipts.add(key);
                billingUsed = Math.max(0, billingUsed - 1);
              }
              return { reply: {} };
            }),
          Room: () => Effect.succeed({ paused: null }),
        } as never);

        const reader = Layer.succeed(OutgoingReader, {
          read: () => Effect.succeed({ _tag: "Absent" } as PostState),
          current: () => Effect.succeed({ _tag: "Absent" } as PostState),
          rule: () => Effect.die(new Error("not read here")),
          timetable: () => Effect.die(new Error("not read here")),
          dispatch: () => Effect.die(new Error("not dispatched here")),
          fill: () => Effect.void,
        });

        const base = Layer.mergeAll(MemoryClaimLedger, billing, NoPartners, reader);
        const claims = PostClaimsLive.pipe(Layer.provide(base));
        const layer = Layer.mergeAll(
          MonthlyAllowanceLive.pipe(Layer.provide(Layer.merge(claims, reader))),
          base,
        );

        const program = Effect.gen(function* () {
          const middleware = yield* MonthlyAllowance;
          const ledger = yield* ClaimLedger;
          const options = rpcMiddlewareOptions({
            input: { postId, workspaceId, when: instant("2026-12-15T10:00:00Z") },
          });

          let postScheduled = false;
          const decision = Effect.gen(function* () {
            yield* AllowanceClaim;
            if (postScheduled) return yield* Effect.fail("InvalidTransition" as const);

            postScheduled = true;
            return "scheduled" as const;
          });

          const f1 = yield* middleware(decision as never, options).pipe(
            Effect.scoped,
            Effect.forkChild,
          );
          yield* Deferred.await(claimEntered);
          const f2 = yield* middleware(decision as never, options).pipe(
            Effect.scoped,
            Effect.forkChild,
          );
          // Give f2 a chance to race into claim before f1 resumes.
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
          yield* Deferred.succeed(releaseClaim, undefined);

          const [r1, r2] = yield* Effect.all([Fiber.await(f1), Fiber.await(f2)], {
            concurrency: 1,
          });
          const successes = [r1, r2].filter((exit) => exit._tag === "Success").length;
          assert.strictEqual(successes, 1);
          assert.strictEqual(billingUsed, 1);
          const row = yield* ledger.get(`${postId}@2026-12`);
          assert.isTrue(Option.isSome(row) && row.value.held);
        });

        yield* program.pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "concurrent SchedulePost where the first claimant fails and the second commits preserves the committed unit",
    () =>
      Effect.gen(function* () {
        yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
        let billingUsed = 0;
        const receipts = new Set<string>();
        const firstInDecision = yield* Deferred.make<void>();
        const allowFirstFail = yield* Deferred.make<void>();

        const billing = Layer.succeed(BillingInternalApi.Client, {
          Payer: { get: () => Effect.succeed({ customerId: workspaceId }) },
          ClaimUsage: (
            _input: Parameters<BillingClient["ClaimUsage"]>[0],
            options?: { readonly commandId?: string },
          ) =>
            Effect.sync(() => {
              const key = options?.commandId ?? "claim";
              if (!receipts.has(key)) {
                receipts.add(key);
                billingUsed += 1;
              }
              return { reply: { metered: true, used: billingUsed } };
            }),
          ReturnUsage: (
            _input: Parameters<BillingClient["ReturnUsage"]>[0],
            options?: { readonly commandId?: string },
          ) =>
            Effect.sync(() => {
              const key = options?.commandId ?? "ret";
              if (!receipts.has(key)) {
                receipts.add(key);
                billingUsed = Math.max(0, billingUsed - 1);
              }
              return { reply: {} };
            }),
          Room: () => Effect.succeed({ paused: null }),
        } as never);

        const reader = Layer.succeed(OutgoingReader, {
          read: () => Effect.succeed({ _tag: "Absent" } as PostState),
          current: () => Effect.succeed({ _tag: "Absent" } as PostState),
          rule: () => Effect.die(new Error("not read here")),
          timetable: () => Effect.die(new Error("not read here")),
          dispatch: () => Effect.die(new Error("not dispatched here")),
          fill: () => Effect.void,
        });

        const base = Layer.mergeAll(MemoryClaimLedger, billing, NoPartners, reader);
        const claims = PostClaimsLive.pipe(Layer.provide(base));
        const layer = Layer.mergeAll(
          MonthlyAllowanceLive.pipe(Layer.provide(Layer.merge(claims, reader))),
          base,
        );

        const program = Effect.gen(function* () {
          const middleware = yield* MonthlyAllowance;
          const ledger = yield* ClaimLedger;
          const options = rpcMiddlewareOptions({
            input: { postId, workspaceId, when: instant("2026-12-15T10:00:00Z") },
          });

          const failingDecision = Effect.gen(function* () {
            yield* AllowanceClaim;
            yield* Deferred.succeed(firstInDecision, undefined);
            yield* Deferred.await(allowFirstFail);
            return yield* Effect.fail("SlotTaken" as const);
          });
          const succeedingDecision = Effect.gen(function* () {
            yield* AllowanceClaim;

            return "scheduled" as const;
          });

          const f1 = yield* middleware(failingDecision as never, options).pipe(
            Effect.scoped,
            Effect.forkChild,
          );
          yield* Deferred.await(firstInDecision);
          const f2 = yield* middleware(succeedingDecision as never, options).pipe(
            Effect.scoped,
            Effect.forkChild,
          );
          yield* Effect.yieldNow;
          yield* Deferred.succeed(allowFirstFail, undefined);

          const [r1, r2] = yield* Effect.all([Fiber.await(f1), Fiber.await(f2)], {
            concurrency: 1,
          });
          assert.strictEqual(r1._tag, "Failure");
          assert.strictEqual(r2._tag, "Success");
          assert.strictEqual(billingUsed, 1);
          const row = yield* ledger.get(`${postId}@2026-12`);
          assert.deepStrictEqual(
            row,
            Option.some({ claimId: `${postId}@2026-12`, round: 2, held: true }),
          );
        });

        yield* program.pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "PostClaimsLive.release skips releasing when live PostSnapshot shows the post holds that month",
    () =>
      Effect.gen(function* () {
        yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
        let billingUsed = 0;
        const billing = Layer.succeed(BillingInternalApi.Client, {
          Payer: { get: () => Effect.succeed({ customerId: workspaceId }) },
          ClaimUsage: () =>
            Effect.sync(() => {
              billingUsed += 1;
              return { reply: { metered: true, used: billingUsed } };
            }),
          ReturnUsage: () =>
            Effect.sync(() => {
              billingUsed = Math.max(0, billingUsed - 1);
              return { reply: {} };
            }),
          Room: () => Effect.succeed({ paused: null }),
        } as never);

        let livePost: PostState = createdPost(scheduledStatus(Month.make("2026-12")));

        const reader = Layer.succeed(OutgoingReader, {
          read: () => Effect.succeed({ _tag: "Absent" } as PostState),
          current: () => Effect.sync(() => livePost),
          rule: () => Effect.die(new Error("not read here")),
          timetable: () => Effect.die(new Error("not read here")),
          dispatch: () => Effect.die(new Error("not dispatched here")),
          fill: () => Effect.void,
        });

        const base = Layer.mergeAll(MemoryClaimLedger, billing, NoPartners, reader);
        const layer = Layer.mergeAll(PostClaimsLive.pipe(Layer.provide(base)), base);

        yield* Effect.gen(function* () {
          const claims = yield* PostClaims;
          const ledger = yield* ClaimLedger;
          const args = {
            claimId: `${postId}@2026-12`,
            workspaceId: workspaceId as never,
            month: "2026-12" as Month,
          };
          const granted = yield* claims.claim(args);
          assert.strictEqual(granted._tag, "Granted");
          assert.strictEqual(billingUsed, 1);

          // Delayed Release.policy invokes release after immediate reschedule into 2026-12:
          yield* claims.release(args);
          assert.strictEqual(billingUsed, 1);
          const kept = yield* ledger.get(args.claimId);
          assert.isTrue(Option.isSome(kept));
          assert.strictEqual(Option.getOrThrow(kept).held, true);

          // Once the post is truly Draft or Deleted, release returns the unit:
          livePost = { _tag: "Deleted", workspaceId };
          yield* claims.release(args);
          assert.strictEqual(billingUsed, 0);
          const released = yield* ledger.get(args.claimId);
          assert.strictEqual(Option.getOrThrow(released).held, false);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "ApprovePost reads live PostSnapshot despite lagging Outgoing view, and re-checks standing on held claims",
    () =>
      Effect.gen(function* () {
        yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
        let paused: { readonly allowed: number; readonly used: number } | null = null;
        const billing = Layer.succeed(BillingInternalApi.Client, {
          Payer: { get: () => Effect.succeed({ customerId: workspaceId }) },
          ClaimUsage: () => Effect.succeed({ reply: { metered: true, used: 1 } }),
          ReturnUsage: () => Effect.succeed({ reply: {} }),
          Room: () =>
            Effect.sync(() => ({
              paused:
                paused === null
                  ? null
                  : {
                      reason: "paymentMethodRequired",
                      allowed: paused.allowed,
                      used: paused.used,
                      resetsAt: now,
                    },
            })),
        } as never);

        let livePost: PostState = createdPost(pendingApprovalStatus(Month.make("2026-12")));

        const reader = Layer.succeed(OutgoingReader, {
          // Lagging Outgoing view still reports Draft!
          read: () => Effect.succeed(createdPost({ _tag: "Draft" })),
          // Strong PostSnapshot reports actual live state:
          current: () => Effect.sync(() => livePost),
          rule: () => Effect.die(new Error("not read here")),
          timetable: () => Effect.die(new Error("not read here")),
          dispatch: () => Effect.die(new Error("not dispatched here")),
          fill: () => Effect.void,
        });

        const base = Layer.mergeAll(MemoryClaimLedger, billing, NoPartners, reader);
        const claims = PostClaimsLive.pipe(Layer.provide(base));
        const layer = Layer.mergeAll(
          MonthlyAllowanceLive.pipe(Layer.provide(Layer.merge(claims, reader))),
          base,
        );

        yield* Effect.gen(function* () {
          const ledger = yield* ClaimLedger;
          // Seed an already-held claim (from when the post entered PendingApproval).
          yield* ledger.put({ claimId: `${postId}@2026-12`, round: 1, held: true });

          // 1. At exact limit (10/10): this post already holds 1 of the 10, so approval is granted.
          paused = { allowed: 10, used: 10 };
          const atLimit = yield* decide({ postId });
          assert.deepStrictEqual(atLimit, { _tag: "Granted", month: Month.make("2026-12") });

          // 2. Customer closed (allowed: 0): stale held: true is refused overPlan.
          paused = { allowed: 0, used: 1 };
          const closed = yield* decide({ postId });
          assert.deepStrictEqual(closed, {
            _tag: "Refused",
            month: Month.make("2026-12"),
            reason: "overPlan",
          });

          // 3. Workspace downgraded below current usage (used > allowed): refused overPlan.
          paused = { allowed: 5, used: 10 };
          const overLimit = yield* decide({ postId });
          assert.deepStrictEqual(overLimit, {
            _tag: "Refused",
            month: Month.make("2026-12"),
            reason: "overPlan",
          });

          // 4. Non-PendingApproval post receives Refused (never bypasses allowance with Granted).
          paused = null;
          livePost = createdPost({ _tag: "Draft" });
          const notWaiting = yield* decide({ postId });
          assert.strictEqual(notWaiting?._tag, "Refused");
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect(
    "PostClaimsLive.withClaim keeps the billing claim on post-commit ConsistencyTimeout when live PostSnapshot holds the month, and releases on pre-commit failure",
    () =>
      Effect.gen(function* () {
        yield* now.pipe(DateTime.toEpochMillis, TestClock.setTime);
        let billingUsed = 0;
        const receipts = new Set<string>();
        const billing = Layer.succeed(BillingInternalApi.Client, {
          Payer: { get: () => Effect.succeed({ customerId: workspaceId }) },
          ClaimUsage: (
            _input: Parameters<BillingClient["ClaimUsage"]>[0],
            options?: { readonly commandId?: string },
          ) =>
            Effect.sync(() => {
              const key = options?.commandId ?? "claim";
              if (!receipts.has(key)) {
                receipts.add(key);
                billingUsed += 1;
              }
              return { reply: { metered: true, used: billingUsed } };
            }),
          ReturnUsage: (
            _input: Parameters<BillingClient["ReturnUsage"]>[0],
            options?: { readonly commandId?: string },
          ) =>
            Effect.sync(() => {
              const key = options?.commandId ?? "ret";
              if (!receipts.has(key)) {
                receipts.add(key);
                billingUsed = Math.max(0, billingUsed - 1);
              }
              return { reply: {} };
            }),
          Room: () => Effect.succeed({ paused: null }),
        } as never);

        const posts = new Map<string, PostState>([
          ["post-post-commit-timeout", createdPost({ _tag: "Draft" })],
          ["post-pre-commit-fail", createdPost({ _tag: "Draft" })],
        ]);

        const reader = Layer.succeed(OutgoingReader, {
          read: (id) => Effect.sync(() => posts.get(id) ?? { _tag: "Absent" }),
          current: (id) => Effect.sync(() => posts.get(id) ?? { _tag: "Absent" }),
          rule: () => Effect.die(new Error("not read here")),
          timetable: () => Effect.die(new Error("not read here")),
          dispatch: () => Effect.die(new Error("not dispatched here")),
          fill: () => Effect.void,
        });

        const base = Layer.mergeAll(MemoryClaimLedger, billing, NoPartners, reader);
        const layer = Layer.mergeAll(PostClaimsLive.pipe(Layer.provide(base)), base);

        yield* Effect.gen(function* () {
          const claims = yield* PostClaims;
          const ledger = yield* ClaimLedger;
          const month = Month.make("2026-12");

          // 1. Command commits SchedulePost (live PostSnapshot holds 2026-12), then fails post-commit with ConsistencyTimeout.
          const committedArgs = {
            claimId: `post-post-commit-timeout@${month}`,
            workspaceId: workspaceId as never,
            month,
          };
          const timeoutErr = yield* claims
            .withClaim(committedArgs, () =>
              Effect.gen(function* () {
                posts.set("post-post-commit-timeout", createdPost(scheduledStatus(month)));
                return yield* Domain.ConsistencyTimeout.make({
                  view: "Outgoing",
                  key: "post-post-commit-timeout",
                  stream: "Post:post-post-commit-timeout",
                  version: 1,
                });
              }),
            )
            .pipe(Effect.flip);
          assert.strictEqual(timeoutErr._tag, "ConsistencyTimeout");
          assert.strictEqual(billingUsed, 1);
          const committedRow = yield* ledger.get(committedArgs.claimId);
          assert.deepStrictEqual(
            committedRow,
            Option.some({ claimId: committedArgs.claimId, round: 1, held: true }),
          );

          // 2. Command fails pre-commit (live PostSnapshot remains Draft) -> fresh claim IS released.
          const rejectedArgs = {
            claimId: `post-pre-commit-fail@${month}`,
            workspaceId: workspaceId as never,
            month,
          };
          const rejected = yield* claims
            .withClaim(rejectedArgs, () => Effect.fail("SlotTaken" as const))
            .pipe(Effect.flip);
          assert.strictEqual(rejected, "SlotTaken");
          assert.strictEqual(billingUsed, 1);
          const rejectedRow = yield* ledger.get(rejectedArgs.claimId);
          assert.deepStrictEqual(
            rejectedRow,
            Option.some({ claimId: rejectedArgs.claimId, round: 1, held: false }),
          );
        }).pipe(Effect.provide(layer));
      }),
  );
});
