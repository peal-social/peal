import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { CalendarMonth } from "peal-domain-billing/Period/Period.id";
import {
  Allowance,
  claimIdOf,
  monthClaimed,
  stillClaims,
} from "peal-domain-publishing/Allowance/Allowance.external";
import { AllowanceClaim } from "peal-domain-publishing/Allowance/Claim.context";
import { MonthlyAllowance } from "peal-domain-publishing/Allowance/MonthlyAllowance.middleware";
import { heldMonthOf } from "peal-domain-publishing/Post/PostState";
import { nextSlotOf } from "peal-domain-publishing/Queue/Queue.aggregate";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { type Month, monthOf, When } from "peal-domain-publishing/Schedule/Schedule";
import { PostId } from "peal-domain-shared/Post.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceId as WorkspaceIdSchema } from "peal-domain-shared/Workspace.id";
import { type PayerClients, payerOf } from "../Billing/Payers.ts";
import { ClaimLedger } from "./ClaimLedger.ts";
import { OutgoingReader } from "./OutgoingReader.ts";

export type ClaimResult =
  | {
      readonly _tag: "Granted";
      readonly month: Month;
      readonly fresh: boolean;
      readonly round: number;
    }
  | {
      readonly _tag: "Refused";
      readonly month: Month;
      readonly reason: "monthFull" | "overPlan";
    };

export interface ClaimArgs {
  readonly claimId: string;
  readonly workspaceId: WorkspaceId;
  readonly month: Month;
}

export interface ReleaseArgs extends ClaimArgs {
  readonly expectedRound?: number;
}

const postIdFromClaimId = (claimId: string, month: Month): PostId | undefined => {
  const suffix = `@${month}`;
  return claimId.endsWith(suffix) ? PostId.make(claimId.slice(0, -suffix.length)) : undefined;
};

/**
 * The month's posts a post holds, over billing's `posts` meter: a post
 * holds one unit of the month it goes out in, claimed with `ClaimUsage` and
 * given back with `ReturnUsage`, each named after the claim and its round
 * (`posts:<postId>@<month>#<round>`), so a retry counts once. The
 * {@link ClaimLedger} serializes claim acquisition, rollback, and fenced
 * release per `claimId` so concurrent requests cannot steal another
 * caller's committed billing unit, and already-held claims re-check customer
 * standing via billing's `Room` query. A full month is `monthFull`; a closed
 * customer or workspace over its plan's monthly post limit is `overPlan`. A
 * server that does not bill grants everything, and counts nothing.
 */
export class PostClaims extends Context.Service<
  PostClaims,
  {
    readonly claim: (args: ClaimArgs) => Effect.Effect<ClaimResult>;
    readonly release: (args: ReleaseArgs) => Effect.Effect<void>;
    readonly withClaim: <A, E>(
      args: ClaimArgs,
      run: (answer: ClaimResult) => Effect.Effect<A, E>,
    ) => Effect.Effect<A, E>;
  }
>()("Peal/Publishing/PostClaims") {}

export const PostClaimsLive = Layer.effect(
  PostClaims,
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const ledger = yield* ClaimLedger;
    const reader = yield* OutgoingReader;
    const context = yield* Effect.context<PayerClients>();
    const book = (workspaceId: WorkspaceId, month: string) =>
      Effect.map(payerOf(workspaceId), (customerId) => ({
        workspaceId,
        customerId,
        month: CalendarMonth.make(month),
        meter: "posts" as const,
        units: 1,
      }));

    const claimLocked = ({ claimId, workspaceId, month }: ClaimArgs): Effect.Effect<ClaimResult> =>
      Effect.gen(function* () {
        const row = yield* ledger.get(claimId);
        if (Option.isSome(row) && row.value.held) {
          // Re-check standing against billing: a closed customer or workspace
          // now over its plan's monthly post allowance cannot reuse a stale
          // `held: true` claim without standing. A workspace at its exact
          // bound (`used <= allowed`, `allowed > 0`) still holds this post's unit.
          const room = yield* billing
            .Room({ workspaceId, meter: "posts", month: CalendarMonth.make(month) })
            .pipe(Effect.orDie);
          if (
            room.paused !== null &&
            (room.paused.allowed === 0 || room.paused.used > room.paused.allowed)
          ) {
            return { _tag: "Refused" as const, month, reason: "overPlan" as const };
          }
          return { _tag: "Granted" as const, month, fresh: false, round: row.value.round };
        }
        const round = Option.match(row, { onNone: () => 1, onSome: (held) => held.round + 1 });
        const usage = yield* book(workspaceId, month);
        const claimed = yield* billing
          .ClaimUsage(usage, { commandId: `posts:${claimId}#${round}` })
          .pipe(
            Effect.as(true),
            Effect.catchTag("LimitReached", () => Effect.succeed(false)),
            Effect.orDie,
          );
        if (!claimed) return { _tag: "Refused" as const, month, reason: "monthFull" as const };
        const won = yield* ledger.markHeld(claimId, round);

        return { _tag: "Granted" as const, month, fresh: won, round };
      }).pipe(Effect.provide(context));

    const releaseLocked = ({ claimId, workspaceId, month, expectedRound }: ReleaseArgs) =>
      Effect.gen(function* () {
        const row = yield* ledger.get(claimId);
        if (Option.isNone(row) || !row.value.held) return;
        if (expectedRound !== undefined && row.value.round !== expectedRound) return;
        const usage = yield* book(workspaceId, month);
        yield* billing
          .ReturnUsage(usage, {
            commandId: `posts:${claimId}#${row.value.round}:return`,
          })
          .pipe(Effect.orDie);
        yield* ledger.markReleased(claimId, row.value.round);
      }).pipe(Effect.provide(context));

    return {
      claim: (args) => ledger.exclusive(args.claimId, claimLocked(args)),
      release: (args) =>
        ledger.exclusive(
          args.claimId,
          Effect.gen(function* () {
            // Re-check live Post aggregate state under the exclusive lock so an
            // async `Release` policy that read `Draft` before an immediate
            // reschedule into the same month never steals the live unit.
            const postId = postIdFromClaimId(args.claimId, args.month);
            if (postId !== undefined) {
              const post = yield* reader.current(postId);
              if (heldMonthOf(post) === args.month) return;
            }
            yield* releaseLocked(args);
          }),
        ),
      withClaim: (args, run) =>
        ledger.exclusive(
          args.claimId,
          Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              const answer = yield* claimLocked(args);
              const exit = yield* Effect.exit(restore(run(answer)));
              if (answer._tag === "Granted" && answer.fresh) {
                const postId = postIdFromClaimId(args.claimId, args.month);
                if (Exit.isFailure(exit)) {
                  // `run` can fail post-commit (e.g. `ConsistencyTimeout`
                  // while awaiting views under `consistency: "strong"` after
                  // `Post` already committed): re-check authoritative
                  // `PostSnapshot` before rolling back so a committed post
                  // never loses its billing unit.
                  if (postId === undefined) {
                    yield* releaseLocked({ ...args, expectedRound: answer.round });
                  } else {
                    const post = yield* reader.current(postId);
                    if (heldMonthOf(post) !== args.month) {
                      yield* releaseLocked({ ...args, expectedRound: answer.round });
                    }
                  }
                } else if (postId !== undefined) {
                  // If `run` succeeded via cached receipt replay after the post
                  // was unscheduled, cancelled, deleted, or moved to another
                  // month, release the fresh claim immediately so no unit leaks.
                  const post = yield* reader.current(postId);
                  if (post._tag !== "Absent" && heldMonthOf(post) !== args.month) {
                    yield* releaseLocked({ ...args, expectedRound: answer.round });
                  }
                }
              }
              return yield* exit;
            }),
          ),
        ),
    };
  }),
);

/** The publishing model's `Allowance` external system, over {@link PostClaims}. */
export const PublishingAllowanceLive = Allowance.toLayer(
  Effect.gen(function* () {
    const claims = yield* PostClaims;

    return {
      claim: (args) =>
        Effect.map(claims.claim(args), (answer) =>
          answer._tag === "Granted"
            ? { _tag: "Granted" as const, month: answer.month, fresh: answer.fresh }
            : answer,
        ),
      release: (args) => claims.release(args),
    };
  }),
);

const Asked = Schema.Struct({
  input: Schema.Struct({
    postId: PostId,
    workspaceId: Schema.optional(WorkspaceIdSchema),
    when: Schema.optional(When),
    queueId: QueueId.pipe(Schema.NullOr, Schema.optional),
  }),
});
const askedOf = Schema.decodeUnknownOption(Asked);

/**
 * The `MonthlyAllowance` middleware, as the model's documentation lays it
 * out: claim the month the post goes out in, run the command with the
 * answer, and give a fresh claim back when the command is refused, all
 * serialized per `claimId` via {@link PostClaims.withClaim}.
 *
 * - A command with a time (`SchedulePost`, `SendPost`): the month of that
 *   time; for the queue's next free time (`NextSlot`), the time
 *   `nextSlotOf` gives on the queue as its `Timetable` reads it, with the
 *   caller's own headers.
 * - A command that names only the post (`ApprovePost`, a visitor's
 *   `DecideThroughLink`): the month the post holds while it waits for its
 *   approval, and its workspace, read strongly from the `Post` aggregate
 *   (`PostSnapshot`, no `Outgoing` view lag). A post that is not waiting or
 *   whose month already passed claims nothing and receives `Refused` (late
 *   approvals and invalid transitions never accept a live send on it).
 * - A deterministic past time (`Instant`/`WallClock` where `monthClaimed` is
 *   undefined) claims nothing and runs with `Granted` for the current month:
 *   billing takes no claim on a month gone, and the decision refuses it as
 *   `ScheduleInPast` before reading the claim. A `NextSlot` with no free
 *   slot on `Timetable` runs with `Refused`, so a lagging `Timetable` cannot
 *   bypass the allowance check.
 */
export const MonthlyAllowanceLive = Layer.effect(
  MonthlyAllowance,
  Effect.gen(function* () {
    const allowance = yield* PostClaims;
    const reader = yield* OutgoingReader;

    return (effect, { payload, headers }) =>
      Effect.gen(function* () {
        const call = askedOf(payload);
        if (Option.isNone(call))
          return yield* Effect.die(new Error("MonthlyAllowance needs the post's id"));
        const { postId, workspaceId, when, queueId } = call.value.input;
        const now = yield* DateTime.now;
        const asking = Effect.gen(function* () {
          if (when !== undefined && workspaceId !== undefined) {
            let next: DateTime.Utc | undefined;
            if (when._tag === "NextSlot" && queueId !== undefined && queueId !== null) {
              const queue = yield* reader.timetable(queueId, headers);
              if (queue._tag === "Kept") {
                const slot = nextSlotOf(queue, postId, now);
                if (slot._tag === "Free") next = slot.at;
              }
            }
            const month = monthClaimed(when, now, next);
            if (month === undefined) {
              return {
                _tag: "Skip" as const,
                answer:
                  when._tag === "NextSlot"
                    ? {
                        _tag: "Refused" as const,
                        month: monthOf(now),
                        reason: "monthFull" as const,
                      }
                    : { _tag: "Granted" as const, month: monthOf(now) },
              };
            }
            return { _tag: "Claim" as const, workspaceId, month };
          }
          // Read the live Post aggregate directly (`PostSnapshot`) so `Outgoing`
          // view lag cannot bypass allowance checks on `ApprovePost` / `DecideThroughLink`.
          const post = yield* reader.current(postId);

          if (
            post._tag === "Created" &&
            post.status._tag === "PendingApproval" &&
            stillClaims(post.status.month, now)
          ) {
            return {
              _tag: "Claim" as const,
              workspaceId: post.workspaceId,
              month: post.status.month,
            };
          }
          return {
            _tag: "Skip" as const,
            answer: {
              _tag: "Refused" as const,
              month:
                post._tag === "Created" && post.status._tag === "PendingApproval"
                  ? post.status.month
                  : monthOf(now),
              reason: "monthFull" as const,
            },
          };
        });
        const asked = yield* asking;
        if (asked._tag === "Skip") {
          return yield* Effect.provideService(effect, AllowanceClaim, asked.answer);
        }
        const { month } = asked;
        const args = {
          claimId: claimIdOf(postId, month),
          workspaceId: asked.workspaceId,
          month,
        };
        return yield* allowance.withClaim(args, (answer) =>
          Effect.provideService(
            effect,
            AllowanceClaim,
            answer._tag === "Granted"
              ? { _tag: "Granted", month }
              : { _tag: "Refused", month, reason: answer.reason },
          ),
        );
      });
  }),
);
