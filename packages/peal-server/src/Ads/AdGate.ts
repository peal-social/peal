import * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import { Gate, Lost, NotTaken } from "peal-domain-ads/Placement/Gate";
import { type GateClient, makeClusterGate } from "../Platforms/Gate/SocialAccountGate.ts";

export type { GateClient };

// The ads' gate on Effect Cluster: one instance per ad account at its
// network (`meta:<id>`), taking one call at a time, in the order they
// arrive, whichever runner places, pauses or reads. As the social accounts'
// gate does, the call never travels: a caller asks the account's instance
// for a turn (`Hold`, a call id and nothing else), runs the call while the
// instance holds it, and lets go when it ends. No amount, audience or
// token lands in a message.

const adGate = makeClusterGate({
  name: "AdGate",
  maxHold: Duration.minutes(5),
  mailboxCapacity: 64,
  service: Gate,
  makeNotTaken: () => NotTaken.make(),
  makeLost: () => Lost.make(),
});

/** The entity, in the pool's own shard group. Persisted contract by name: `AdGate`. */
export const AdGate = adGate.entity;

/** The entity's Layer on a cluster that has `Sharding` (a test's `TestRunner`, a runner). */
export const AdGateEntity = adGate.entityLayer;

/**
 * The ads model's `Gate` over the entity: a turn never given is
 * `NotTaken` (nothing sent: a write is refused for now and tried again); a
 * turn that ends while the call runs stops it, `Lost` (it may have reached
 * the network: the call is looked up, never sent again as it was).
 */
export const adGateOver: (clientOf: Effect.Effect<GateClient>) => Gate["Service"] = adGate.over;

/**
 * The gate as a runner of the pool runs it: the entity hosted on the
 * runner beside the models, and each call reaching its account's instance
 * through Effect Cluster, wherever its shard is, so two runners never call
 * one ad account at once. Built anywhere else (the Api's container, which
 * places nothing, or a plan of the stack), every call is not taken.
 */
export const AdGateLive = adGate.liveLayer;
