import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountDayId, FollowUpId } from "./FollowUp.id.ts";

/**
 * A follow-up's call is about to be made: recorded and committed before it
 * leaves, so a run that finds it without an end knows it may have gone
 * out, and never sends it again.
 */
export class FollowUpCallStarted extends Domain.Event("FollowUpCallStarted", {
  attempt: Schema.Int,
  idempotencyKey: Schema.String,
}) {}

/** The social account's day counts the follow-up, in the step that starts its call. */
export class FollowUpCounted extends Domain.Event("FollowUpCounted", { followUpId: FollowUpId }) {}

/** Make the call, started then, under this key. */
const Go = Schema.TaggedStruct("Go", { startedAt: Schema.DateTimeUtc, idempotencyKey: Schema.String });

/** The social account carried out its 10 follow-ups today: put it off to tomorrow. */
const Full = Schema.TaggedStruct("Full", {});

/** Make nothing: the follow-up is no longer due at this attempt. */
const Stop = Schema.TaggedStruct("Stop", {});

/**
 * Ask to make a follow-up's call. `StartingFollowUpCall` decides it with
 * the social account's day (`day` is the UTC day the run read): never refused,
 * it answers `Go`, `Full` or `Stop`.
 */
export class StartFollowUpCall extends Domain.Command(
  "StartFollowUpCall",
  {
    input: { followUpId: FollowUpId, attempt: Schema.Int, socialAccountDay: SocialAccountDayId },
    events: [FollowUpCallStarted, FollowUpCounted],
    reply: { call: Schema.Union([Go, Full, Stop]) },
  },
  { description: "Records that a follow-up's call is about to be made and counts it on the social account's day, or answers that none must be." },
) {}
