import * as Alchemy from "alchemy";
import type * as Redacted from "effect/Redacted";
import type { ServerStage } from "./Settings.ts";

/** A server's CPU architecture, which Postgres's backups are bound to. */
export type Architecture = "amd64" | "arm64" | "x86" | "arm" | "unknown";

/**
 * What a Servers stage gives the stacks after it (the App stack): the
 * server's address for the Docker context while SSH reaches it directly,
 * kept `Redacted` in the stack's encrypted state, and its architecture,
 * which Postgres's backups are bound to.
 */
export interface ServersOutputs {
  readonly serverId: number;
  readonly hostname: string;
  readonly address: Redacted.Redacted<string>;
  readonly architecture: Architecture;
}

/** The typed handle of the Servers stack (`yield* Servers.stage.sandbox`). */
export class Servers extends Alchemy.Stack<Servers, ServersOutputs, ServerStage>()("Servers") {}
