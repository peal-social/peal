import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { CalendarMonth } from "peal-domain-billing/Period/Period.id";
import { Allowance } from "peal-domain-publishing/Allowance/Allowance.external";
import {
  claimIdOf,
  monthClaimed,
  stillClaims,
} from "peal-domain-publishing/Allowance/Allowance.external";
import { AllowanceClaim } from "peal-domain-publishing/Allowance/Claim.context";
import { MonthlyAllowance } from "peal-domain-publishing/Allowance/MonthlyAllowance.middleware";
import { nextSlotOf } from "peal-domain-publishing/Queue/Queue.aggregate";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { type Month, monthOf, When } from "peal-domain-publishing/Schedule/Schedule";
import { PostId } from "peal-domain-shared/Post.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { WorkspaceId as WorkspaceIdSchema } from "peal-domain-shared/Workspace.id";
import { type PayerClients, payerOf } from "../Billing/Payers.ts";
import { ClaimLedger } from "./ClaimLedger.ts";
import { OutgoingReader } from "./OutgoingReader.ts";

/**
 * The month's posts a post holds, over billing's `posts` meter: a post
 * holds one unit of the month it goes out in, claimed with `ClaimUsage` and
 * given back with `ReturnUsage`, each named after the claim and its round
 * (`posts:<postId>@<month>#<round>`), so a retry counts once. The
 * {@link ClaimLedger} says which claims are held: a claim held already is
 * granted again and spends nothing (`fresh: false`). A full month is
 * `monthFull`. A server that does not bill grants everything, and counts
 * nothing.
 *
 * `overPlan` (more social accounts or members than the plan pays for) is never
 * answered: billing does not compare what a customer holds with its plan
 * yet.
 */
export class PostClaims extends Context.Service<
  PostClaims,
  {
    readonly claim: (args: ClaimArgs) => Effect.Effect<
      | { readonly _tag: "Granted"; readonly month: Month; readonly fresh: boolean }
      | {
          readonly _tag: "Refused";
          readonly month: Month;
          readonly reason: "monthFull" | "overPlan";
        }
    >;
    readonly release: (args: ClaimArgs) => Effect.Effect<void>;
  }
>()("Peal/Publishing/PostClaims") {}

interface ClaimArgs {
  readonly claimId: string;
  readonly workspaceId: WorkspaceId;
  readonly month: Month;
}

export const PostClaimsLive = Layer.effect(
  PostClaims,
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const ledger = yield* ClaimLedger;
    const context = yield* Effect.context<PayerClients>();
    const book = (workspaceId: WorkspaceId, month: string) =>
      Effect.map(payerOf(workspaceId), (customerId) => ({
        workspaceId,
        customerId,
        month: CalendarMonth.make(month),
        meter: "posts" as const,
        units: 1,
      }));
    return {
      claim: ({ claimId, workspaceId, month }) =>
        Effect.gen(function* () {
          const row = yield* ledger.get(claimId);
          if (Option.isSome(row) && row.value.held)
            return { _tag: "Granted" as const, month, fresh: false };
          const round = Option.match(row, { onNone: () => 1, onSome: (held) => held.round + 1 });
          const claimed = yield* billing
            .ClaimUsage(yield* book(workspaceId, month), { commandId: `posts:${claimId}#${round}` })
            .pipe(
              Effect.as(true),
              Effect.catchTag("LimitReached", () => Effect.succeed(false)),
              Effect.orDie,
            );
          if (!claimed) return { _tag: "Refused" as const, month, reason: "monthFull" as const };
          yield* ledger.put({ claimId, round, held: true });
          return { _tag: "Granted" as const, month, fresh: true };
        }).pipe(Effect.provide(context)),
      release: ({ claimId, workspaceId, month }) =>
        Effect.gen(function* () {
          const row = yield* ledger.get(claimId);
          if (Option.isNone(row) || !row.value.held) return;
          yield* billing
            .ReturnUsage(yield* book(workspaceId, month), {
              commandId: `posts:${claimId}#${row.value.round}:return`,
            })
            .pipe(Effect.orDie);
          yield* ledger.put({ ...row.value, held: false });
        }).pipe(Effect.provide(context)),
    };
  }),
);

/** The publishing model's `Allowance` external system, over {@link PostClaims}. */
export const PublishingAllowanceLive = Allowance.toLayer(
  Effect.gen(function* () {
    const claims = yield* PostClaims;
    return { claim: claims.claim, release: claims.release };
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
 * answer, and give a fresh claim back when the command is refused.
 *
 * - A command with a time (`SchedulePost`, `SendPost`): the month of that
 *   time; for the queue's next free time (`NextSlot`), the time
 *   `nextSlotOf` gives on the queue as its `Timetable` reads it, with the
 *   caller's own headers.
 * - A command that names only the post (`ApprovePost`, a visitor's
 *   `DecideThroughLink`): the month the post holds while it waits for its
 *   approval, and its workspace, as its `Outgoing` view reads them. A post
 *   that waits for nothing claims nothing: the decision refuses it.
 * - A time with no month to claim (`monthClaimed`: past, or a queue with
 *   no room) and an approval whose month is over (`stillClaims`) claim
 *   nothing: billing takes no claim on a month gone, and the decision
 *   refuses the time (`ScheduleInPast`) or finds the approval late.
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
            return month === undefined ? Option.none() : Option.some({ workspaceId, month });
          }
          const post = yield* reader.read(postId);
          return post._tag === "Created" &&
            post.status._tag === "PendingApproval" &&
            stillClaims(post.status.month, now)
            ? Option.some({ workspaceId: post.workspaceId, month: post.status.month })
            : Option.none();
        });
        const asked = yield* asking;
        if (Option.isNone(asked)) {
          return yield* Effect.provideService(effect, AllowanceClaim, {
            _tag: "Granted",
            month: monthOf(now),
          });
        }
        const { month } = asked.value;
        const args = {
          claimId: claimIdOf(postId, month),
          workspaceId: asked.value.workspaceId,
          month,
        };
        const answer = yield* allowance.claim(args);
        const exit = yield* Effect.exit(
          Effect.provideService(
            effect,
            AllowanceClaim,
            answer._tag === "Granted"
              ? { _tag: "Granted", month }
              : { _tag: "Refused", month, reason: answer.reason },
          ),
        );
        if (Exit.isFailure(exit) && answer._tag === "Granted" && answer.fresh) {
          yield* allowance.release(args);
        }
        return yield* exit;
      });
  }),
);
