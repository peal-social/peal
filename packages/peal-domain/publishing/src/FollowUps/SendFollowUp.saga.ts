import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import { Settings } from "../Approval/Settings.aggregate.ts";
import { Members } from "../Post/Members.external.ts";
import { Outcome } from "../Post/Target.ts";
import { CancelFollowUp } from "./CancelFollowUp.command.ts";
import { EndFollowUpCall } from "./EndFollowUpCall.command.ts";
import { FollowUp } from "./FollowUp.aggregate.ts";
import { socialAccountDayIdOf, AttemptId, FollowUpId } from "./FollowUp.id.ts";
import { FollowUpRule } from "./FollowUpRule.aggregate.ts";
import type { FollowUpState, Hold, Kept } from "./FollowUpState.ts";
import { Likes } from "./Likes.external.ts";
import { PutOffFollowUp } from "./PutOffFollowUp.command.ts";
import { Responder } from "./Responder.external.ts";
import { StartFollowUpCall } from "./StartFollowUpCall.command.ts";
import { StartingFollowUpCall } from "./StartingFollowUpCall.decision.ts";
import { EndFollowUpRule } from "./StopFollowUpRule.command.ts";
import { isHeld } from "./Terms.ts";

/** Whether the follow-up goes on to its call, or this run stops (put off, given up, or not due). */
const Checked = Schema.Union([Schema.TaggedStruct("Go", {}), Schema.TaggedStruct("Stopped", {})]);
type Checked = typeof Checked.Type;

/** How the call step ended: a call made or resumed and its outcome, one an earlier run ended, or nothing to call. */
const Called = Schema.Union([
  Schema.TaggedStruct("Called", { outcome: Outcome }),
  Schema.TaggedStruct("Ended", {}),
  Schema.TaggedStruct("Stopped", {}),
]);
type Called = typeof Called.Type;

const due = (s: FollowUpState, attempt: number): s is Kept =>
  s._tag === "Kept" && s.status._tag === "Due" && s.status.attempt === attempt;

/**
 * Runs one follow-up that fell due, once for that attempt:
 *
 * 1. `check`, just before the call: the rule still acts (not ended, not
 *    paused), its starter is still a member (`Members.now`: gone ends the
 *    rule `starterGone`), what it sends is approved or its starter's posts
 *    need no approval now, and for a threshold the likes analytics last
 *    counted reach it (`Likes`, never a platform call). Otherwise the
 *    follow-up is put off, on a backoff, or given up.
 * 2. `call/<attempt>` reads the follow-up: a call already ended answers
 *    so; one begun and never ended is resumed through `Responder.resume`,
 *    never sent again; otherwise `StartFollowUpCall` records the call and
 *    counts it on the social account's day, committed, and only then is
 *    `Responder.send` called. The day is the one the call is made on: a
 *    run that comes after a UTC midnight is told it, and asks again on it.
 *    A full day puts it off to the next.
 * 3. `record/<attempt>` records how it ended (`EndFollowUpCall`).
 */
export class SendFollowUp extends Domain.Saga(
  "SendFollowUp",
  { key: AttemptId, input: { followUpId: FollowUpId, attempt: Schema.Int } },
  { description: "Sends one follow-up that fell due, once, after checking its rule still acts." },
) {}

export const SendFollowUpLive = SendFollowUp.toLayer(
  Effect.gen(function* () {
    const followUps = yield* FollowUp;
    const rules = yield* FollowUpRule;
    const settings = yield* Settings;
    const members = yield* Members;
    const likes = yield* Likes;
    const responder = yield* Responder;
    const starting = yield* StartingFollowUpCall;

    return Effect.fn(function* ({ followUpId, attempt }) {
      const ref = FollowUp.ref(followUpId);
      const putOff = (hold: Hold) =>
        followUps
          .send(PutOffFollowUp.make({ followUpId, attempt, hold }))
          .pipe(Effect.as<Checked>({ _tag: "Stopped" }));

      const check = Effect.gen(function* () {
        const followUp = yield* followUps.get(ref);
        // A call an earlier run started goes on to be resumed: it was checked then.
        if (
          followUp._tag === "Kept" &&
          followUp.status._tag === "Calling" &&
          followUp.status.attempt === attempt
        ) {
          return { _tag: "Go" } as Checked;
        }
        if (!due(followUp, attempt)) return { _tag: "Stopped" } as Checked;
        const rule = yield* rules.get(FollowUpRule.ref(followUp.ruleId));
        if (rule._tag !== "Kept" || rule.status._tag === "Ended") {
          yield* followUps.send(CancelFollowUp.make({ followUpId, attempt, reason: "ruleEnded" }));
          return { _tag: "Stopped" } as Checked;
        }
        if (rule.status._tag === "Paused") return yield* putOff("paused");
        const member = yield* members.now({
          workspaceId: rule.workspaceId,
          userId: rule.starter.userId,
        });
        if (member._tag === "Gone") {
          yield* rules.send(
            EndFollowUpRule.make({ ruleId: followUp.ruleId, reason: "starterGone" }),
          );
          yield* followUps.send(CancelFollowUp.make({ followUpId, attempt, reason: "ruleEnded" }));
          return { _tag: "Stopped" } as Checked;
        }
        const workspace = yield* settings.get(Settings.ref(rule.workspaceId));
        const held = isHeld(workspace.approvals, member.permissions, rule.starter.via);
        if (rule.approval._tag !== "Approved" && held) return yield* putOff("notApproved");
        if (rule.trigger._tag === "Likes") {
          const counted = yield* likes.count({
            socialAccountId: followUp.socialAccountId,
            platformPostId: followUp.platformPostId,
          });
          if (counted._tag === "NotCounted" || counted.likes < rule.trigger.likes)
            return yield* putOff("belowThreshold");
        }

        return { _tag: "Go" } as Checked;
      });

      const checked = yield* Activity.make({ name: "check", success: Checked, execute: check });
      if (checked._tag === "Stopped") return;

      const ask = (
        followUp: Kept,
        startedAt: DateTime.Utc,
        idempotencyKey: string,
        resume: boolean,
      ) => {
        const args = {
          socialAccountId: followUp.socialAccountId,
          followUpId,
          ruleId: followUp.ruleId,
          kind: followUp.kind,
          postId: followUp.postId,
          targetId: followUp.targetId,
          platformPostId: followUp.platformPostId,
          idempotencyKey,
          startedAt,
        };
        return (resume ? responder.resume(args) : responder.send(args)).pipe(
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

      // What an earlier run left: a call begun at this attempt and never ended is resumed.
      const found = (followUp: Kept) =>
        followUp.status._tag === "Calling" && followUp.status.attempt === attempt
          ? ask(followUp, followUp.status.startedAt, followUp.status.idempotencyKey, true)
          : undefined;

      const call = Effect.gen(function* () {
        const before = yield* followUps.get(ref);
        if (before._tag !== "Kept") return { _tag: "Stopped" } as Called;
        const resumed = found(before);
        if (resumed !== undefined) return yield* resumed;
        if (before.status._tag !== "Due" || before.status.attempt !== attempt)
          return { _tag: "Ended" } as Called;
        const start = (day: string) =>
          starting.send(
            StartFollowUpCall.make({
              followUpId,
              attempt,
              socialAccountDay: socialAccountDayIdOf(before.socialAccountId, day),
            }),
          );
        // Asked on the day it fell due; past a UTC midnight since, asked again on the day it is made.
        const first = yield* start(before.status.day);
        const { reply } =
          first.reply.call._tag === "OtherDay" ? yield* start(first.reply.call.day) : first;
        if (reply.call._tag === "Go")
          return yield* ask(before, reply.call.startedAt, reply.call.idempotencyKey, false);
        if (reply.call._tag === "Full") {
          yield* putOff("dailyLimit");
          return { _tag: "Stopped" } as Called;
        }
        // Refused to start: unless a run started this very call meanwhile, nothing goes.
        const after = yield* followUps.get(ref);

        const again = after._tag === "Kept" ? found(after) : undefined;
        return again === undefined ? ({ _tag: "Stopped" } as Called) : yield* again;
      });

      const called = yield* Activity.make({
        name: `call/${attempt}`,
        success: Called,
        execute: call,
      });
      if (called._tag !== "Called") return;
      yield* Activity.make({
        name: `record/${attempt}`,
        success: Schema.Void,
        execute: followUps
          .send(EndFollowUpCall.make({ followUpId, attempt, outcome: called.outcome }))
          .pipe(Effect.asVoid),
      });
    });
  }),
);
