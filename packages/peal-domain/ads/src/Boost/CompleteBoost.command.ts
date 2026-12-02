import * as Domain from "@alchemy.run/domain";
import { BoostId } from "./Boost.id.ts";
import { BoostFailed } from "./BoostFailed.event.ts";

/** The boost's end passed: the network runs it no longer. What it committed stays counted. */
export class BoostCompleted extends Domain.Event("BoostCompleted", {}) {}

/**
 * The boost's end came: scheduled at its end by `Ending` when it is asked,
 * in place of the old sweep. It reports a fact, so it never rejects. A
 * running, paused or unconfirmed boost completes; one still being placed
 * fails (`runOver`) unless a call is under way, which the placement settles:
 * the start that lands then completes the boost with it (`EndCall`); any
 * other records nothing. Nothing is sent to the network: the end date
 * is the network's too.
 */
export class CompleteBoost extends Domain.Command(
  "CompleteBoost",
  { input: { boostId: BoostId }, events: [BoostCompleted, BoostFailed] },
  { description: "Completes a boost whose end came." },
) {}
