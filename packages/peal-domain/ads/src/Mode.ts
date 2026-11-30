import * as Schema from "effect/Schema";
import type { Network } from "./Network.ts";

/**
 * What a server offers of one network, as its operator set it:
 *
 * - `off`: nothing. The default, until the operator's app at the network
 *   has the access ads take.
 * - `read`: ad accounts connect, and their campaigns and numbers are read.
 *   Nothing spends.
 * - `spend`: boosting too, on the accounts an owner allowed to spend.
 */
export const Mode = Schema.Literals(["off", "read", "spend"]);
export type Mode = typeof Mode.Type;

/** The mode of each network on this server. */
export const Modes = Schema.Struct({ meta: Mode, google: Mode });
export type Modes = typeof Modes.Type;

/** A server that offers no ads: every network off. */
export const allOff: Modes = { meta: "off", google: "off" };

/** Whether the server reads the network's accounts. */
export const reads = (modes: Modes, network: Network): boolean => modes[network] !== "off";

/** Whether the server spends on the network. */
export const spends = (modes: Modes, network: Network): boolean => modes[network] === "spend";
