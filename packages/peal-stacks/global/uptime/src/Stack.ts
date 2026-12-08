import * as Alchemy from "alchemy";
import type * as Redacted from "effect/Redacted";

/**
 * What the Uptime stack gives the stacks after it: the heartbeat's address
 * and production's heartbeat token, for an alerting that sends one, kept
 * `Redacted` in the stack's encrypted state.
 */
export interface UptimeOutputs {
  readonly heartbeatUrl: string;
  readonly statusPage: string;
  readonly alerting: "telegram" | "off";
  readonly productionHeartbeatToken: Redacted.Redacted<string> | undefined;
  readonly monitor: string;
  readonly canary?: string;
}

/** The one stage the Uptime stack has. */
export const uptimeStage = "peal";

/** The typed handle of the Uptime stack (`yield* Uptime.stage.peal`). */
export class Uptime extends Alchemy.Stack<Uptime, UptimeOutputs, typeof uptimeStage>()("Uptime") {}
