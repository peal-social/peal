import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

// From packages/peal-server/src/channels/infrastructure/channel-gate.ts on main.

/**
 * The gate did not take the call: its account's mailbox was full, or no
 * runner held the account, after the client's retries. Nothing reached the
 * platform: a send is "not sent", a read "platform unavailable".
 */
export class NotTaken extends Schema.TaggedError<NotTaken, { readonly brand: unique symbol }>()(
  "NotTaken",
  {},
) {}

/**
 * The gate took the call and lost it before it answered (its runner
 * stopped, a defect in an adapter). The platform may have acted: a send is
 * unconfirmed, and is never sent again.
 */
export class Lost extends Schema.TaggedError<Lost, { readonly brand: unique symbol }>()(
  "Lost",
  {},
) {}

/**
 * One platform call at a time per account, in the order they arrive,
 * whichever model makes it: publishing's posts and their edits, analytics'
 * reads, the inbox's reads and replies, and this model's token renewals
 * (`Tokens.renew`). It orders calls; it counts nothing and limits no rate.
 *
 * What the server hosts it as: a `Cluster.Entity` on the models' pool,
 * named `SocialAccountGate` (the old `ChannelGate`), one instance per account
 * id, `concurrency: 1`, `maxIdleTime` 10 minutes (never shorter: the
 * runner's `maxResidentEntities` must exceed the accounts read in that
 * window), `disableFatalDefects: true`. Its RPCs are the other models'
 * platform calls, each with a schema that is persisted contract by name,
 * and its messages are volatile, never persisted: no post, reply or
 * message text lands in the cluster's tables. A client retries a call not
 * taken four times, from 100 ms doubling, then fails with `NotTaken`; a
 * call taken and not answered fails with `Lost`.
 *
 * The model's own code never calls it: `Tokens.renew` runs in it, so a
 * renewal and a call with the account's token never overlap, and a
 * rotating refresh token is used once. `serial` is the shape an
 * in-process host gives it; the cluster's client offers the same order
 * per RPC.
 */
export class Gate extends Context.Service<
  Gate,
  {
    readonly serial: <A, E, R>(
      accountId: SocialAccountId,
      call: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | NotTaken | Lost, R>;
  }
>()("Peal/SocialAccounts/Gate") {}

/**
 * The gate in one process: a one-permit semaphore per account, made on
 * the account's first call and kept while the process runs. For the local
 * entry and tests; the cluster's entity replaces it.
 */
export const MemoryGate = Layer.effect(
  Gate,
  Effect.sync(() => {
    const locks = new Map<string, Semaphore.Semaphore>();
    const lockOf = (accountId: SocialAccountId): Semaphore.Semaphore => {
      const existing = locks.get(accountId);
      if (existing !== undefined) return existing;
      const made = Semaphore.makeUnsafe(1);
      locks.set(accountId, made);
      return made;
    };
    return Gate.of({
      serial: (accountId, call) => Semaphore.withPermit(lockOf(accountId), call),
    });
  }),
);
