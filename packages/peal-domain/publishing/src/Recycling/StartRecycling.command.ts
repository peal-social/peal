import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Starter } from "../Post/Behalf.ts";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { QueueNotFound } from "../Queue/QueueNotFound.rejection.ts";
import { QueueId } from "../Queue/Slot.id.ts";
import { LookUp } from "../Rules/LookUp.middleware.ts";
import { TimeZone } from "../Schedule/TimeZone.ts";
import { Ending, Interval } from "./Interval.ts";
import { PostNotRecyclable } from "./PostNotRecyclable.rejection.ts";
import { RecyclingEndsTooSoon } from "./RecyclingEndsTooSoon.rejection.ts";
import { RecyclingPlatformNotSupported } from "./RecyclingPlatformNotSupported.rejection.ts";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";
import { RecyclingRuleCounted } from "./RecyclingRules.aggregate.ts";
import { SourceTaken } from "./Repeated.aggregate.ts";
import { TooManyRecyclingRules } from "./TooManyRecyclingRules.rejection.ts";
import { Variants } from "./Variant.ts";

/** Another rule already has this id. */
export class RecyclingRuleExists extends Domain.Rejection(
  "RecyclingRuleExists",
  { ruleId: RecyclingRuleId },
  { httpApiStatus: 409, description: "A recycling rule already has this id." },
) {}

/**
 * A member started repeating a post: from its time in its zone, every
 * interval, until the ending, each occurrence saying the source's text or
 * the variant whose turn it is, acting as `starter` is when it is made.
 * The source counts as the first occurrence; the next is due at `nextDueAt`.
 */
export class RecyclingStarted extends Domain.Event("RecyclingStarted", {
  workspaceId: WorkspaceId,
  sourcePostId: PostId,
  anchorAt: Schema.DateTimeUtc,
  timeZone: TimeZone,
  interval: Interval,
  ending: Ending,
  variants: Variants,
  queueId: Schema.NullOr(QueueId),
  starter: Starter,
  nextDueAt: Schema.DateTimeUtc,
}) {}

/**
 * Repeat a post that went out or is on its way. `Starting` decides it
 * across the rule, the source post, the source's one rule and the
 * workspace's count of rules.
 */
export class StartRecycling extends Domain.Command(
  "StartRecycling",
  {
    middleware: [Session, LookUp, Audited],
    input: {
      ruleId: RecyclingRuleId,
      workspaceId: WorkspaceId,
      postId: PostId,
      interval: Interval,
      ending: Ending,
      variants: Variants,
      // A queue whose first free time from each due time the occurrences take; null for the due time itself.
      queueId: Schema.NullOr(QueueId),
    },
    events: [RecyclingStarted, SourceTaken, RecyclingRuleCounted],
    rejects: [
      MissingPermission,
      RecyclingRuleExists,
      PostNotFound,
      PostNotRecyclable,
      RecyclingPlatformNotSupported,
      QueueNotFound,
      RecyclingEndsTooSoon,
      TooManyRecyclingRules,
    ],
    reply: { nextDueAt: Schema.NullOr(Schema.DateTimeUtc) },
  },
  {
    description:
      "Repeats a post that is scheduled, going out or went out: a new post every interval of days, weeks or months, at the same time of day in the post's time zone, until a count of occurrences (the post counted), a last day, or 100. Occurrences take turns with the text variants given. Needs post:schedule, or post:create where posts wait.",
  },
) {}
