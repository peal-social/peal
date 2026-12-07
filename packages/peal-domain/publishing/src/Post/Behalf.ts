import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Credential } from "peal-domain-shared/Credential";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Allowance, claimIdOf, monthClaimed } from "../Allowance/Allowance.external.ts";
import { AllowanceClaim } from "../Allowance/Claim.context.ts";
import { keptIn, nextSlotOf, Queue } from "../Queue/Queue.aggregate.ts";
import { namedBy } from "../Rules/Check.ts";
import { Directory } from "../Rules/Directory.external.ts";
import { Known } from "../Rules/Known.context.ts";
import { monthOf } from "../Schedule/Schedule.ts";
import { Members } from "./Members.external.ts";
import { Sending } from "./Sending.decision.ts";
import type { SendPost } from "./SendPost.command.ts";

/**
 * Who started a rule that makes posts (a recycling rule, a feed): the
 * member, and the credential they came with, so each post the rule makes
 * is asked by them as they are now.
 */
export const Starter = Schema.Struct({
  userId: UserId,
  via: Schema.optionalKey(Credential),
});
export type Starter = typeof Starter.Type;

/**
 * Send a post as the request's own actor (`CurrentActor`, provided by the
 * caller) the way a request through the Api goes: the month's room claimed
 * of billing (`Allowance`, given back when the post is refused and the
 * claim was new), the social accounts and files looked up (`Directory`), then
 * `SendPost` under `commandId`, which the caller derives from what it
 * sends, so a second run answers the first post and makes no other. What
 * a batch, an import, a feed and a recycling rule send through.
 */
const claimAllowanceFor = Effect.fn(function* (
  workspaceId: WorkspaceId,
  command: SendPost,
  now: DateTime.Utc,
) {
  const allowance = yield* Allowance;
  const queues = yield* Queue;
  const queue =
    command.queueId === null
      ? undefined
      : keptIn(yield* queues.get(Queue.ref(command.queueId)), workspaceId);
  const next = queue === undefined ? undefined : nextSlotOf(queue, command.postId, now);
  const month = monthClaimed(command.when, now, next?._tag === "Free" ? next.at : undefined);
  // A time with no month to claim (past, or a queue with no room) is refused by the decision.
  if (month === undefined) {
    return {
      claim: undefined,
      answer: { _tag: "Granted" as const, month: monthOf(now), fresh: false },
    };
  }
  const claim = { claimId: claimIdOf(command.postId, month), workspaceId, month };
  const answer = yield* allowance.claim(claim);
  return { claim, answer };
});

const sendAsCaller = Effect.fn(function* (
  workspaceId: WorkspaceId,
  command: SendPost,
  commandId: string,
  // When the caller acts: a policy passes its event's time (`envelope.at`), else the clock's.
  at?: DateTime.Utc,
) {
  const allowance = yield* Allowance;
  const directory = yield* Directory;
  const sending = yield* Sending;
  const now = at ?? (yield* DateTime.now);
  const { claim, answer } = yield* claimAllowanceFor(workspaceId, command, now);
  const facts = yield* directory.lookUp({
    workspaceId,
    ...namedBy(command.content, command.targets),
  });
  const sent = yield* sending
    .send(command, { commandId })
    .pipe(
      Effect.provideService(
        AllowanceClaim,
        answer._tag === "Granted" ? { _tag: "Granted", month: answer.month } : answer,
      ),
      Effect.provideService(Known, facts),
      Effect.result,
    );
  if (Result.isFailure(sent)) {
    if (claim !== undefined && answer._tag === "Granted" && answer.fresh)
      yield* allowance.release(claim);
    return { _tag: "Refused" as const, rejection: sent.failure };
  }
  return { _tag: "Sent" as const, standing: sent.success.reply };
});

/**
 * Send a post for whoever started a rule, as they are now: what they may
 * do now (`Members`), then as `sendAsCaller` sends. `Gone` when the starter
 * is no longer a member.
 */
export const sendOnBehalf = Effect.fn(function* (
  workspaceId: WorkspaceId,
  starter: Starter,
  command: SendPost,
  commandId: string,
  at?: DateTime.Utc,
) {
  const members = yield* Members;
  const member = yield* members.now({ workspaceId, userId: starter.userId });
  if (member._tag === "Gone") return { _tag: "Gone" as const };
  const actor = {
    _tag: "Member" as const,
    userId: starter.userId,
    workspaceId,
    permissions: member.permissions,
    ...(starter.via === undefined ? {} : { via: starter.via }),
  };
  return yield* sendAsCaller(workspaceId, command, commandId, at).pipe(
    Effect.provideService(CurrentActor, actor),
  );
});
