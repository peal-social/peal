import * as Effect from "effect/Effect";
import * as PartitionedSemaphore from "effect/PartitionedSemaphore";
import * as Semaphore from "effect/Semaphore";

export interface FairBudget {
  /** Runs `use` once `holder` has `amount` of the budget, and gives it back when `use` ends. */
  readonly withShare: (
    holder: string,
    amount: number,
  ) => <A, E, R>(use: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

/**
 * Shares a fixed amount of something in this process. No holder has more than `perHolder` of it,
 * and holders that wait take turns, so nobody can keep the others waiting.
 */
export const makeFairBudget = (limits: {
  readonly perHolder: number;
  readonly total: number;
}): FairBudget => {
  const shared = PartitionedSemaphore.makeUnsafe<string>({ permits: limits.total });
  const holders = new Map<string, { readonly own: Semaphore.Semaphore; users: number }>();

  return {
    withShare: (holder, amount) => (use) => {
      const permits = Math.min(Math.ceil(amount), limits.perHolder);
      if (permits <= 0) {
        return use;
      }

      return Effect.acquireUseRelease(
        Effect.sync(() => {
          const entry = holders.get(holder) ?? {
            own: Semaphore.makeUnsafe(limits.perHolder),
            users: 0,
          };
          entry.users += 1;
          holders.set(holder, entry);

          return entry;
        }),
        ({ own }) => own.withPermits(permits)(shared.withPermits(holder, permits)(use)),
        (entry) =>
          Effect.sync(() => {
            entry.users -= 1;
            if (entry.users === 0) {
              holders.delete(holder);
            }
          }),
      );
    },
  };
};
