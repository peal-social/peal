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

/**
 * The run reached the follow-up's call on a later UTC day than the one it
 * fell due on: its call counts on `day`, the day it is made.
 */
export class FollowUpDayTurned extends Domain.Event("FollowUpDayTurned", {
  attempt: Schema.Int,
  day: Schema.String,
}) {}

/** The social account's day counts the follow-up, in the step that starts its call. */
export class FollowUpCounted extends Domain.Event("FollowUpCounted", { followUpId: FollowUpId }) {}

/** Make the call, started then, under this key. */
const Go = Schema.TaggedStruct("Go", {
  startedAt: Schema.DateTimeUtc,
  idempotencyKey: Schema.String,
});

/** The social account carried out its 10 follow-ups today: put it off to tomorrow. */
const Full = Schema.TaggedStruct("Full", {});

/** Make nothing: the follow-up is no longer due at this attempt. */
const Stop = Schema.TaggedStruct("Stop", {});

/** Make nothing yet: the call is made on another UTC day, `day`, than the one asked: ask again on it. */
const OtherDay = Schema.TaggedStruct("OtherDay", { day: Schema.String });

/**
 * Ask to make a follow-up's call. `StartingFollowUpCall` decides it with
 * the social account's day, which must be the UTC day of the decision's
 * clock, the day the call is made: never refused, it answers `Go`, `Full`,
 * `Stop`, or `OtherDay` with the day to ask on instead.
 */
export class StartFollowUpCall extends Domain.Command(
  "StartFollowUpCall",
  {
    input: { followUpId: FollowUpId, attempt: Schema.Int, socialAccountDay: SocialAccountDayId },
    events: [FollowUpCallStarted, FollowUpCounted, FollowUpDayTurned],
    reply: { call: Schema.Union([Go, Full, Stop, OtherDay]) },
  },
  {
    description:
      "Records that a follow-up's call is about to be made and counts it on the social account's day, or answers that none must be.",
  },
) {}
