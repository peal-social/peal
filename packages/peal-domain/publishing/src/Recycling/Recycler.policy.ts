import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { sendOnBehalf } from "../Post/Behalf.ts";
import type { Members } from "../Post/Members.external.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { SendPost } from "../Post/SendPost.command.ts";
import { keptIn, nextSlotOf, Queue } from "../Queue/Queue.aggregate.ts";
import type { Schedule } from "../Schedule/Schedule.ts";
import { EndRecycling } from "./EndRecycling.command.ts";
import { isWithinEnding } from "./Interval.ts";
import { MakeOccurrence, OccurrenceDue } from "./MakeOccurrence.command.ts";
import { RecordOccurrence } from "./RecordOccurrence.command.ts";
import { RecyclingRule } from "./RecyclingRule.aggregate.ts";
import {
  deadlineOf,
  occurrenceCommandOf,
  occurrencePostOf,
  occurrenceTargetOf,
  type RecyclingRuleId,
} from "./RecyclingRule.id.ts";
import type { EndReason } from "./RuleState.ts";
import { saying, variantFor } from "./Variant.ts";

// What `sendOnBehalf` reaches: the members, billing, the directory, the sending decision and the queues.
/** The runtime's context, which every external system's call needs and the platform provides each run. */
type Runtime = Effect.Services<ReturnType<(typeof Members)["Service"]["now"]>>;

// Less the runtime's own context, which the platform gives each run.
type Reach = Exclude<
  ReturnType<typeof sendOnBehalf> extends Effect.Effect<infer _A, infer _E, infer R> ? R : never,
  Runtime
>;

/** How long a rule waits before it tries an occurrence again that could not be made yet. */
export const retryAfter = { minutes: 10 } as const;

/**
 * What a refusal of the occurrence's post does to the rule: the reason it
 * ends for, or `left` for what may pass (a time already gone, a file not
 * ready, a queue's time taken meanwhile), tried again later. The old
 * server's mapping.
 */
export const outcomeOf = (rejection: { readonly _tag: string }): EndReason | "left" => {
  switch (rejection._tag) {
    case "MissingPermission":
      return "starterGone";
    case "PlanLimitReached":
      return "planLimit";
    case "ContentRejected":
    case "EmptyPart":
      return "contentRejected";
    case "UnknownSocialAccounts":
      return "noSocialAccounts";
    case "QueueHasNoRoom":
      return "queueFull";
    case "QueueNotFound":
      return "queueGone";
    default:
      return "left";
  }
};

/**
 * Whenever a rule's occurrence is due, make its post: the source as it now
 * stands, with the variant whose turn it is, on the source's social accounts, at
 * the due time or the queue's first free time from it, sent with
 * `SendPost` as the starter is now (`sendOnBehalf`), under a command id and
 * a post id derived from the rule and the occurrence, so a second run
 * answers the first post and makes no other. Occurrences skip the
 * duplicate refusal and keep the fingerprint. A source gone or withdrawn,
 * a starter gone and a refusal that will not pass end the rule; a source
 * waiting for an approval, and a refusal that may pass, try again later.
 */
export class Recycler extends Domain.Policy(
  "Recycler",
  { from: RecyclingRule, on: [OccurrenceDue] },
  {
    description:
      "Makes a recycling rule's due occurrence: a new post, sent as the rule's starter is now.",
  },
) {}

export const RecyclerLive = Recycler.toLayer(
  Effect.gen(function* () {
    const rules = yield* RecyclingRule;
    const posts = yield* Post;
    const queues = yield* Queue;

    // What sending a post on the starter's behalf reaches, provided to each run.
    const reach = yield* Effect.context<Reach>();
    const end = (ruleId: RecyclingRuleId, occurrence: number, reason: EndReason) =>
      rules.send(EndRecycling.make({ ruleId, occurrence, reason })).pipe(Effect.asVoid);
    const later = Effect.fn(function* (ruleId: RecyclingRuleId, occurrence: number) {
      const now = yield* DateTime.now;
      yield* rules.schedule(MakeOccurrence.make({ ruleId, occurrence }), {
        at: DateTime.add(now, retryAfter),
        commandId: deadlineOf(ruleId),
      });
    });

    return Effect.fn(function* ({ source, event, envelope }) {
      const ruleId = source.id;
      const { occurrence } = event;
      const rule = yield* rules.get(source);
      if (
        rule._tag !== "Kept" ||
        rule.status._tag !== "Active" ||
        rule.due?.occurrence !== occurrence
      )
        return;
      const { dueAt } = rule.due;
      const post = yield* posts.get(Post.ref(rule.sourcePostId));
      if (post._tag !== "Created" || post.workspaceId !== rule.workspaceId)
        return yield* end(ruleId, occurrence, "sourceGone");
      // Made only while the source is scheduled, going out or went out.
      if (post.status._tag === "Draft" || post.status._tag === "Cancelled") {
        return yield* end(ruleId, occurrence, "sourceWithdrawn");
      }
      if (post.status._tag === "PendingApproval") return yield* later(ruleId, occurrence);
      const postId = occurrencePostOf(ruleId, occurrence);
      let schedule: Schedule = { at: dueAt, timeZone: rule.timeZone };
      if (rule.queueId !== null) {
        const queue = keptIn(yield* queues.get(Queue.ref(rule.queueId)), rule.workspaceId);
        if (queue === undefined) return yield* end(ruleId, occurrence, "queueGone");
        // The queue's first free time at or after the due time.
        const slot = nextSlotOf(queue, postId, DateTime.subtract(dueAt, { milliseconds: 1 }));
        if (slot._tag === "None") return yield* end(ruleId, occurrence, "queueFull");
        // A queue's time past the rule's last day: nothing more to make.
        if (!isWithinEnding(rule.ending, rule.timeZone, occurrence, slot.at))
          return yield* end(ruleId, occurrence, "completed");
        schedule = { at: slot.at, timeZone: queue.timeZone };
      }
      const command = SendPost.make({
        postId,
        workspaceId: rule.workspaceId,
        content: saying(post.content, variantFor(rule.variants, occurrence)),
        targets: post.targets
          .filter(
            (target) => !(target.status._tag === "Cancelled" && target.status.dropped === true),
          )
          .map((target, index) => ({
            targetId: occurrenceTargetOf(postId, index),
            socialAccountId: target.socialAccountId,
            ...(target.options === undefined ? {} : { options: target.options }),
          })),
        when: { _tag: "Instant", at: schedule.at, timeZone: schedule.timeZone },
        queueId: rule.queueId,
        allowDuplicate: true,
      });
      const sent = yield* sendOnBehalf(
        rule.workspaceId,
        rule.starter,
        command,
        occurrenceCommandOf(ruleId, occurrence),
        envelope.at,
      ).pipe(Effect.provideContext(reach));
      if (sent._tag === "Gone") return yield* end(ruleId, occurrence, "starterGone");
      if (sent._tag === "Refused") {
        const outcome = outcomeOf(sent.rejection);
        return yield* outcome === "left"
          ? later(ruleId, occurrence)
          : end(ruleId, occurrence, outcome);
      }
      yield* rules.send(RecordOccurrence.make({ ruleId, occurrence, postId, at: schedule.at }));
    });
  }),
);
