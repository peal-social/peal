import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { Amount } from "../Money.ts";
import { BoostId } from "./Boost.id.ts";
import { BoostNotFound } from "./BoostNotFound.rejection.ts";
import { StatusName } from "./BoostState.ts";

/** A request to the network is under way for the boost: whether it landed is not known yet. Ask again in a moment. */
export class CallInFlight extends Domain.Rejection(
  "CallInFlight",
  {},
  {
    httpApiStatus: 409,
    description: "A request to the ad network is under way for this boost. Ask again in a moment.",
  },
) {}

/**
 * A member asked to stop a boost that runs, or may: its campaign is told
 * to stay paused next, and the boost is stopped once the network confirms.
 */
export class StopAsked extends Domain.Event("StopAsked", {}) {}

/**
 * The boost is stopped for good, the network having confirmed nothing of
 * it runs (or nothing of it ever ran). `committed` is what it can have
 * cost: none if it never ran; a lifetime budget whole; a daily budget, the
 * days it ran with what the network may add on each.
 */
export class BoostStopped extends Domain.Event("BoostStopped", { committed: Amount }) {}

/**
 * The network did not confirm the campaign was paused: the boost stands as
 * it was, still counted, and the member asks again; a pause or a resume
 * asked before the stop is dropped with it, to be asked again too. One
 * still being placed is unconfirmed with it (`BoostUnconfirmed`).
 */
export class StopNotConfirmed extends Domain.Event("StopNotConfirmed", {}) {}

/**
 * Stop a boost for good. One being placed, with no request under way,
 * stops at once: nothing of it runs. One that runs, is paused or is
 * unconfirmed is stopped once the network confirms its campaign is paused.
 * Asked twice, done once: a boost stopping, stopped, completed or failed
 * records nothing.
 */
export class StopBoost extends Domain.Command(
  "StopBoost",
  {
    middleware: [Session, Audited],
    input: { boostId: BoostId },
    events: [StopAsked, BoostStopped],
    rejects: [MissingPermission, BoostNotFound, CallInFlight],
    reply: { status: StatusName, stopping: Schema.Boolean },
  },
  {
    description:
      "Stops a boost for good: at once when nothing of it runs yet, else once the network confirms its campaign is paused. Needs ads:spend or ads:manage.",
  },
) {}
