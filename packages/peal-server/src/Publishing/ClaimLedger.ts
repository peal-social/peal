import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

/** Where a post's claim on a month stands: held, and the round it was made in. */
export interface ClaimRow {
  readonly claimId: string;
  readonly round: number;
  readonly held: boolean;
}

/**
 * The claims posts hold on their months, outside billing: billing counts
 * units and knows no claim, so the server keeps which claims are held, to
 * answer a claim made again (`fresh: false`) and give back only what is
 * held. Each round of a claim (claimed, given back, claimed again) is its
 * own command to billing, named after the claim and the round, so a retry
 * counts once. Postgres in the server (`publishing.claims`), memory in
 * tests.
 */
export class ClaimLedger extends Context.Service<
  ClaimLedger,
  {
    readonly get: (claimId: string) => Effect.Effect<Option.Option<ClaimRow>>;
    readonly put: (row: ClaimRow) => Effect.Effect<void>;
    /**
     * Atomically records `claimId` as held in `round`, only if it is absent or
     * currently unheld at an earlier round. Returns `true` when this call won
     * ownership of the claim, `false` when already held.
     */
    readonly markHeld: (claimId: string, round: number) => Effect.Effect<boolean>;
    /**
     * Atomically marks `claimId` unheld, only if it is currently held at
     * `expectedRound`. Returns `true` when released, `false` when not held or
     * held by another round.
     */
    readonly markReleased: (claimId: string, expectedRound: number) => Effect.Effect<boolean>;
    /**
     * Runs `effect` while no other `exclusive` for the same `claimId` runs,
     * across every process sharing the ledger (a Postgres transaction advisory
     * lock in production, a per-claim semaphore in memory).
     */
    readonly exclusive: <A, E>(claimId: string, effect: Effect.Effect<A, E>) => Effect.Effect<A, E>;
  }
>()("Peal/Publishing/ClaimLedger") {}

/** The ledger in memory, fresh each time the Layer is built. */
export const MemoryClaimLedger = Layer.sync(ClaimLedger, () => {
  const rows = new Map<string, ClaimRow>();
  const locks = new Map<string, Semaphore.Semaphore>();
  const lockOf = (claimId: string) => {
    const found = locks.get(claimId) ?? Semaphore.makeUnsafe(1);
    locks.set(claimId, found);
    return found;
  };
  return {
    get: (claimId) => Effect.sync(() => Option.fromUndefinedOr(rows.get(claimId))),
    put: (row) => Effect.sync(() => void rows.set(row.claimId, row)),
    markHeld: (claimId, round) =>
      Effect.sync(() => {
        const existing = rows.get(claimId);
        if (existing !== undefined && (existing.held || existing.round >= round)) return false;
        rows.set(claimId, { claimId, round, held: true });
        return true;
      }),
    markReleased: (claimId, expectedRound) =>
      Effect.sync(() => {
        const existing = rows.get(claimId);
        if (existing === undefined || !existing.held || existing.round !== expectedRound)
          return false;
        rows.set(claimId, { ...existing, held: false });
        return true;
      }),
    exclusive: (claimId, effect) => Effect.suspend(() => lockOf(claimId).withPermit(effect)),
  };
});
