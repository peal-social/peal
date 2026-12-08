import * as Alchemy from "alchemy";
import type * as Redacted from "effect/Redacted";
import type { Signal, TelemetryStage } from "./Settings.ts";

/**
 * What a Telemetry stage gives the App stack's stage of the same kind:
 * where to send (the edge's address, each signal's dataset) and its own
 * ingest token, which may only write to its three datasets. The token
 * stays `Redacted`, in the stack's encrypted state.
 */
export interface TelemetryOutputs {
  readonly edgeUrl: string;
  readonly datasets: Readonly<Record<Signal, string>>;
  readonly ingestToken: Redacted.Redacted<string>;
}

/** The typed handle of the Telemetry stack (`yield* Telemetry.stage.sandbox`). */
export class Telemetry extends Alchemy.Stack<Telemetry, TelemetryOutputs, TelemetryStage>()(
  "Telemetry",
) {}
