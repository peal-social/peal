import * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type { NetworkAccountId } from "peal-domain-ads/Network";
import { Gate, Lost, NotTaken } from "peal-domain-ads/Placement/Gate";
import {
  type GateClient,
  Hold,
  makeClusterGate,
  maxIdleTime,
} from "../Platforms/Gate/ClusterGate.ts";

// The ads' gate on Effect Cluster: one instance per ad account at its
// network (`meta:<id>`), taking one call at a time, in the order they
// arrive, whichever runner places, pauses or reads.

/** The longest one call may hold its account's turn: past it the turn ends and the call is lost. */
export const maxHold = Duration.minutes(5);

/** How many calls may wait for one account's turn before more are not taken. */
export const mailboxCapacity = 64;

export { type GateClient, Hold, maxIdleTime };

const clusterGate = makeClusterGate<"AdGate", NetworkAccountId, NotTaken, Lost>({
  name: "AdGate",
  maxHold,
  mailboxCapacity,
  notTaken: () => NotTaken.make(),
  lost: () => Lost.make(),
});

/** The entity, in the pool's own shard group. Persisted contract by name: `AdGate`. */
export const AdGate = clusterGate.entity;

/** An instance's handlers: a turn is `held`, then held until let go or `maxHold`. */
export const holding = clusterGate.holding;

/** One call at a time, idle after ten minutes, a defect answered to its caller. */
export const gateOptions = clusterGate.gateOptions;

/** The entity's Layer on a cluster that has `Sharding` (a test's `TestRunner`, a runner). */
export const AdGateEntity = clusterGate.entityLayer;

/** The ads model's `Gate` over the entity. */
export const adGateOver = (clientOf: Effect.Effect<GateClient>): Gate["Service"] =>
  Gate.of(clusterGate.gateOver(clientOf));

/** The gate as a runner of the pool runs it. */
export const AdGateLive = clusterGate.live(Gate, (impl) => Gate.of(impl));
