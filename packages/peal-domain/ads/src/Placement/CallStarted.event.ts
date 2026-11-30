import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Step } from "../Boost/BoostState.ts";

/**
 * A request is about to leave for the network, recorded and committed
 * first: a run that finds it without an end knows the request may have
 * been carried out, and looks it up before anything else is sent. Ids and
 * steps only, never an amount or an audience.
 */
export class CallStarted extends Domain.Event("CallStarted", { seq: Schema.Int, step: Step }) {}

/** Send the request, recorded as call `seq`; or send nothing, as the boost no longer asks for it. */
export const Go = Schema.Union([
  Schema.TaggedStruct("Go", { seq: Schema.Int }),
  Schema.TaggedStruct("Stop", {}),
]);
export type Go = typeof Go.Type;
