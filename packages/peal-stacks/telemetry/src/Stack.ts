import * as Alchemy from "alchemy";
import type * as Redacted from "effect/Redacted";

import type { SendingStage, Signal, telemetryStage } from "./Settings.ts";

/**
 * What the Telemetry stack gives the App stack's server stages: where to
 * send (the edge's address, each signal's dataset) and each stage's own
 * ingest token, which may only write to the three datasets. The tokens
 * stay `Redacted`, in the stack's encrypted state.
 */
export interface TelemetryOutputs {
  readonly edgeUrl: string;
  readonly datasets: Readonly<Record<Signal, string>>;
  readonly ingestTokens: Readonly<Record<SendingStage, Redacted.Redacted<string>>>;
}

/** The typed handle of the Telemetry stack (`yield* Telemetry.stage.peal`). */
export class Telemetry extends Alchemy.Stack<Telemetry, TelemetryOutputs, typeof telemetryStage>()("Telemetry") {}
