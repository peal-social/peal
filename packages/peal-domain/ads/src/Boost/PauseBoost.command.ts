import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { BoostId } from "./Boost.id.ts";
import { BoostNotFound } from "./BoostNotFound.rejection.ts";
import { StatusName } from "./BoostState.ts";
import { CallInFlight } from "./StopBoost.command.ts";

/**
 * A member asked to pause a running boost: its campaign is told to hold
 * next, and the boost is paused once the network confirms.
 */
export class PauseAsked extends Domain.Event("PauseAsked", {}) {}

/** The network confirmed the boost's campaign holds: it spends nothing until resumed, and stays counted whole. */
export class BoostPaused extends Domain.Event("BoostPaused", {}) {}

/** The network did not confirm the pause: the boost runs as it did, and the member asks again. */
export class PauseNotConfirmed extends Domain.Event("PauseNotConfirmed", {}) {}

/**
 * Pause a running boost: its campaign is told to hold, and the boost is
 * paused once the network confirms. What it commits stays counted whole,
 * so a resume always has its room. Asked twice, done once: a boost
 * pausing, or not running, records nothing. Needs ads:spend or ads:manage.
 */
export class PauseBoost extends Domain.Command(
  "PauseBoost",
  {
    middleware: [Session, Audited],
    input: { boostId: BoostId },
    events: [PauseAsked, BoostPaused, PauseNotConfirmed],
    rejects: [MissingPermission, BoostNotFound, CallInFlight],
    reply: { status: StatusName, pausing: Schema.Boolean },
  },
  {
    description:
      "Pauses a running boost once the network confirms its campaign holds; it stays counted against the ceiling. Needs ads:spend or ads:manage.",
  },
) {}
