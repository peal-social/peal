import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import type { NetworkAccountId } from "../Network.ts";

/**
 * One call at a time per ad account at its network: two boosts of one
 * account are placed one call after the other, a pause never races a
 * placement's request, and a read waits for both. Networks hold an account
 * that is written to in bursts. It orders calls only; what each call may do
 * is decided by the boost and its ceiling.
 *
 * The server hosts it as a `Cluster.Entity` named `AdGate`, one per network
 * account, on the pool that runs the sagas: handlers one at a time,
 * `maxIdleTime` 10 minutes, `disableFatalDefects`, volatile messages
 * carrying ids only, and clients retrying a call not taken four times from
 * 100 ms. A call the entity did not take was not sent.
 */
export class Gate extends Context.Service<
  Gate,
  {
    readonly serial: <A, E, R>(account: NetworkAccountId, call: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  }
>()("Peal/Ads/Gate") {}

/** The gate in one process: a semaphore of one permit per account. For stories and a server of one process. */
export const MemoryGate = Layer.sync(Gate, () => {
  const locks = new Map<string, Semaphore.Semaphore>();
  const lockOf = (account: string) => {
    const existing = locks.get(account);
    if (existing !== undefined) return existing;
    const made = Semaphore.makeUnsafe(1);
    locks.set(account, made);
    return made;
  };
  return Gate.of({ serial: (account, call) => lockOf(account).withPermits(1)(call) });
});
