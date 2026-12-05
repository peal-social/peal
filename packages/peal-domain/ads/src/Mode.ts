import * as Schema from "effect/Schema";
import { Network, traits } from "./Network.ts";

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
export type Modes = Readonly<Record<Network, Mode>>;

const isModes = (record: Readonly<Record<string, Mode>>): record is Modes =>
  Network.literals.every((network) => record[network] !== undefined);

/**
 * Schema for {@link Modes}, backed by an index-signature record refined to
 * require every {@link Network} key so JSON serialization is identical while
 * formal proofs (`Prove`) treat `CurrentModes` as one symbolic map instead of
 * enumerating `3^|Network|` struct combinations.
 */
export const Modes = Schema.Record(Schema.String, Mode).pipe(Schema.refine(isModes));

/** A server that offers no ads: every network off. */
export const allOff: Modes = {
  meta: "off",
  google: "off",
  linkedin: "off",
  tiktok: "off",
  pinterest: "off",
  x: "off",
  reddit: "off",
  snapchat: "off",
  microsoft: "off",
};

/** Builds a complete `Modes` record, defaulting every unnamed network to `"off"`. */
export const modesOf = (overrides: Partial<Record<Network, Mode>>): Modes => ({
  ...allOff,
  ...overrides,
});

/** Whether the server reads the network's accounts. */
export const reads = (modes: Modes, network: Network): boolean => modes[network] !== "off";

/** Whether the network can spend AND the server's mode enables spending on it (single branch for Z3). */
export const spends = (modes: Modes, network: Network): boolean =>
  traits[network].spends && modes[network] === "spend";
