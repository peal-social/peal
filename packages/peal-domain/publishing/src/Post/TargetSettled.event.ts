import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Settlement } from "./Target.ts";

/**
 * A target's round ended: published (every part live), failed and why,
 * unconfirmed (it may be live, a member checks), or cancelled.
 */
export class TargetSettled extends Domain.Event("TargetSettled", {
  targetId: PostTargetId,
  round: Schema.Int,
  settlement: Settlement,
}) {}
