import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { AllowanceClaim } from "./Claim.context.ts";

/**
 * Claims one unit of the month's posts from billing before a command that
 * gives a post its time reaches its decision, and provides the answer as
 * the `AllowanceClaim` the decision reads. List it after `Session` and
 * `Audited`.
 *
 * The server implements it with the `Allowance` external system:
 *
 * 1. Read `postId`, `workspaceId` and `when` from the command's input, and
 *    the month with `monthClaimed(when, now, next)`, the month of the time
 *    the decision will give the post; for the queue's next free time
 *    (`NextSlot`), `next` is the `at` that `nextSlotOf` gives on the queue
 *    as the `Timetable` view reads it. Should the time be taken meanwhile
 *    and the post land in another month, the decision refuses it
 *    (`PlanLimitReached`), and the caller asks again.
 *    For `ApprovePost`, which names only the post, the month the post
 *    holds while it waits (`PendingApproval.month`, as the `Outgoing` view
 *    reads it), and the workspace's.
 *    No month (a time past, a queue with no room), or a waiting post's
 *    month that is over (`stillClaims`): claim nothing and run the command
 *    with `Granted` for the current month. Billing takes no claim on a
 *    month gone, and the decision refuses the time or finds the approval
 *    late before it reads the claim.
 * 2. `Allowance.claim({ claimId: claimIdOf(postId, month), workspaceId, month })`.
 * 3. Run the command with the answer.
 * 4. If the command is refused and the claim was new (`fresh`), give it back
 *    with `Allowance.release`: a refused command holds nothing.
 *
 * A post that later stops going out in that month gives its unit back
 * through the `Release` policy.
 */
export class MonthlyAllowance extends RpcMiddleware.Service<
  MonthlyAllowance,
  { provides: AllowanceClaim }
>()("Peal/Publishing/MonthlyAllowance") {}
