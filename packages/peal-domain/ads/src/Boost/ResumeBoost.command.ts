import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { BoostId } from "./Boost.id.ts";
import { BoostNotFound } from "./BoostNotFound.rejection.ts";
import { FailureReason, StatusName } from "./BoostState.ts";
import { CallInFlight } from "./StopBoost.command.ts";

/**
 * A member asked to resume a paused boost: the ceiling decides once more,
 * then its campaign is told to run.
 */
export class ResumeAsked extends Domain.Event("ResumeAsked", {}) {}

/** The network confirmed the boost's campaign runs again: it spends from now. */
export class BoostResumed extends Domain.Event("BoostResumed", {}) {}

/**
 * The resume did not go: the network refused it, or said it did not run.
 * The boost stays paused, counted, and the member may ask again.
 */
export class ResumeNotConfirmed extends Domain.Event("ResumeNotConfirmed", {}) {}

/**
 * The resume was refused before anything was sent, on what the ceiling,
 * the owner's decision or the operator says now (`reason`, the words of a
 * failure): the boost stays paused, counted.
 */
export class ResumeRefused extends Domain.Event("ResumeRefused", { reason: FailureReason }) {}

/**
 * Resume a paused boost. It spends again, so the request that turns its
 * campaign back on is decided with the account's ceiling as it is then
 * (`Resumption`): the run must not be over, the operator must still spend
 * on the network, an owner must still allow the account to spend, and the
 * ceiling must still fit it in every month. A lost answer leaves it
 * unconfirmed, as when it started. Asked twice, done once. Needs ads:spend.
 */
export class ResumeBoost extends Domain.Command(
  "ResumeBoost",
  {
    middleware: [Session, Audited],
    input: { boostId: BoostId },
    events: [ResumeAsked],
    rejects: [MissingPermission, BoostNotFound, CallInFlight],
    reply: { status: StatusName, resuming: Schema.Boolean },
  },
  {
    description:
      "Resumes a paused boost, once the ceiling, the owner's decision and the operator still allow it, and the network confirms its campaign runs. Needs ads:spend.",
  },
) {}
