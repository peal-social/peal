import * as Schema from "effect/Schema";
import { ModelName, ProviderId } from "../Provider/Catalogue.ts";

/**
 * Which of the three regimes counted a request: the workspace's own
 * provider (`own`, its own day, never Peal's quota), the pool's UTC day
 * (`daily`), or billing's monthly meter (`metered`). Persisted names.
 */
export const Regime = Schema.Literals(["own", "daily", "metered"]);
export type Regime = typeof Regime.Type;

/**
 * Who answers a request: the server's model, or the workspace's own
 * provider at its address, with the generation of the key the store holds
 * for it. Never the server's model once the workspace chose its own, not
 * even when its provider fails or its key no longer opens.
 */
export const Source = Schema.Union([
  Schema.TaggedStruct("Server", {}),
  Schema.TaggedStruct("Workspace", {
    provider: ProviderId,
    model: ModelName,
    address: Schema.String,
    keyGeneration: Schema.Int,
  }),
]);
export type Source = typeof Source.Type;

/**
 * How a request ended, as its caller saw it: the provider made something
 * (`produced`), the provider never ran it (`unreachable`: the request
 * never left, or was refused before the provider took it), or it failed
 * once the provider had it (`failed`: a timeout, a refusal, an unusable
 * answer, the caller gone). `expired` is a request nobody closed in time.
 */
export const Outcome = Schema.Literals(["produced", "unreachable", "failed", "expired"]);
export type Outcome = typeof Outcome.Type;

/** What becomes of what a request counted: kept, given back, or forgiven by billing. */
export const Settlement = Schema.Literals(["kept", "returned", "forgiven"]);
export type Settlement = typeof Settlement.Type;

/**
 * A request is given back only when the provider never ran it; one that
 * failed once the provider had it counts, but billing forgives it within
 * what is included. A workspace's own provider counts whatever happens.
 */
export const settlementOf = (regime: Regime, outcome: Outcome): Settlement => {
  if (regime === "own" || outcome === "produced") return "kept";
  if (outcome === "unreachable") return "returned";
  return regime === "metered" ? "forgiven" : "kept";
};
