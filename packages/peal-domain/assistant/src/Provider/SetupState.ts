import * as Schema from "effect/Schema";
import { ModelName, ProviderId, Use } from "./Catalogue.ts";

/**
 * One provider a workspace connected: the address it is reached at, and
 * the generation of its key in the key store. The key itself is never
 * here: the store holds it, sealed for the workspace, the provider and
 * this exact address.
 */
export const Connection = Schema.Struct({ address: Schema.String, keyGeneration: Schema.Int });
export type Connection = typeof Connection.Type;

/** The provider and the model a workspace chose for one use. */
export const Choice = Schema.Struct({ provider: ProviderId, model: ModelName });
export type Choice = typeof Choice.Type;

/** A workspace's own providers and what it chose for each use. */
export const SetupState = Schema.Struct({
  connections: Schema.Record(Schema.String, Connection),
  choices: Schema.Record(Schema.String, Choice),
});
export type SetupState = typeof SetupState.Type;

export const emptySetup: SetupState = { connections: {}, choices: {} };

/** The connection of a provider, if the workspace connected it. */
export const connectionOf = (setup: SetupState, provider: ProviderId): Connection | undefined =>
  setup.connections[provider];

/** The workspace's own choice for a use, if it made one. */
export const choiceOf = (setup: SetupState, use: Use): Choice | undefined => setup.choices[use];
