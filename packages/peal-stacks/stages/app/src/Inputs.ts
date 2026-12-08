import type * as Effect from "effect/Effect";
import type { Environment } from "peal-stacks-environment/Stack";

/** The Environment stack's outputs, as a stage reads them through its handle. */
type EnvironmentRead = Effect.Success<(typeof Environment.stage)["sandbox"]>;

/**
 * What the App stack takes from the stacks before it, on a server's stage:
 * the Environment stack's tunnel token. A local stage takes nothing: it has
 * no tunnel, and its storage is the development store.
 */
export type AppInputs = Pick<EnvironmentRead, "tunnelToken">;
