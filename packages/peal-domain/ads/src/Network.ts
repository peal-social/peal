import * as Schema from "effect/Schema";

/**
 * The ad networks Peal reaches.
 */
export const Network = Schema.Literals([
  "meta",
  "google",
  "linkedin",
  "tiktok",
  "pinterest",
  "x",
  "reddit",
  "snapchat",
  "microsoft",
]);
export type Network = typeof Network.Type;

/**
 * What a network allows, which rules ask instead of naming a network: a
 * network added does not compile until it is described here.
 */
export const traits = {
  meta: { spends: true },
  google: { spends: true },
  linkedin: { spends: true },
  tiktok: { spends: true },
  pinterest: { spends: true },
  x: { spends: true },
  reddit: { spends: true },
  snapchat: { spends: true },
  microsoft: { spends: true },
} as const satisfies Record<Network, { readonly spends: boolean }>;

/**
 * An ad account as its network knows it, whatever workspace connected it:
 * `<network>:<id at the network>` (`meta:1234567890`, without Meta's `act_`).
 * What an account spends is the network's money, so what boosts commit is
 * counted by it, and survives a disconnection, a reconnection and a second
 * workspace connecting the same account.
 */
export const NetworkAccountId = Schema.String.check(
  Schema.isPattern(
    /^(meta|google|linkedin|tiktok|pinterest|x|reddit|snapchat|microsoft):[A-Za-z0-9_-]+$/u,
  ),
).pipe(Schema.brand("NetworkAccountId"));
export type NetworkAccountId = typeof NetworkAccountId.Type;

/** The network a network account is on. */
export const networkOf = (account: NetworkAccountId): Network =>
  account.slice(0, account.indexOf(":")) as Network;
