import * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Gate, Lost, NotTaken } from "peal-domain-social-accounts/Gate";
import { type GateClient, Hold, makeClusterGate, maxIdleTime } from "./ClusterGate.ts";

// The social accounts' gate on Effect Cluster: one instance per social
// account, taking one call at a time, in the order they arrive.

/**
 * The longest one call may hold its account's turn: past it the instance
 * ends the turn, the caller's call is stopped as lost, and the next call
 * goes. Above any platform call's own time limit (an upload's included).
 */
export const maxHold = Duration.minutes(15);

/** How many calls may wait for one account's turn before more are not taken. */
export const mailboxCapacity = 256;

export { type GateClient, Hold, maxIdleTime };

const clusterGate = makeClusterGate<"SocialAccountGate", SocialAccountId, NotTaken, Lost>({
  name: "SocialAccountGate",
  maxHold,
  mailboxCapacity,
  notTaken: () => NotTaken.make(),
  lost: () => Lost.make(),
});

/**
 * The entity, in the pool's own shard group as the runners register
 * their entities (`CLUSTER_SHARD_GROUPS`). Persisted contract by name: `SocialAccountGate`.
 */
export const SocialAccountGate = clusterGate.entity;

/** An instance's handlers: a turn is `held`, then held until let go or `maxHold`. */
export const holding = clusterGate.holding;

/** How the runner runs each instance: one call at a time, idle after ten minutes, a defect answered to its caller. */
export const gateOptions = clusterGate.gateOptions;

/** The entity's Layer on a cluster that has `Sharding` (a test's `TestRunner`, a runner). */
export const SocialAccountGateEntity = clusterGate.entityLayer;

/** The domain's `Gate` over the entity. */
export const gateOver = (clientOf: Effect.Effect<GateClient>): Gate["Service"] =>
  Gate.of(clusterGate.gateOver(clientOf));

/** The gate as a runner of the pool runs it. */
export const SocialAccountGateLive = clusterGate.live(Gate, (impl) => Gate.of(impl));
