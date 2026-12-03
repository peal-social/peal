import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { Contracts } from "peal-domain-billing/Contract/Contracts.external";
import type { ContractFacts } from "peal-domain-billing/Contract/Request";

/** A call the memory provider took: its operation and its key. */
export interface ContractCall {
  readonly operation: "cancelAt" | "credit" | "end";
  readonly key: string;
  readonly amount?: number;
}

/** A subscription as a server that does not reach a provider describes it: active, this calendar month, nothing paid. */
export const activeThisMonth = (now: DateTime.Utc): ContractFacts => {
  const start = DateTime.startOf(now, "month");
  return {
    status: "active",
    startedAt: start,
    currentPeriodStart: start,
    currentPeriodEnd: DateTime.add(start, { months: 1 }),
    cancelAtPeriodEnd: false,
    cancelAt: null,
    endedAt: null,
    business: false,
    currency: "usd",
    invoices: [],
  };
};

/**
 * The contract functions' provider in memory, for the tests and the local
 * entry: it describes each subscription as `describe` says (active this
 * month, nothing paid, by default), takes every change, and keeps each call
 * in `calls`, a credit once per key as the real adapter does.
 */
export const memoryContracts = (
  options: {
    readonly describe?: (subscriptionId: string, now: DateTime.Utc) => ContractFacts;
    readonly calls?: Array<ContractCall>;
  } = {},
) => {
  const calls = options.calls ?? [];
  const describe = options.describe ?? ((_: string, now: DateTime.Utc) => activeThisMonth(now));
  return Contracts.toLayer(
    Effect.succeed({
      describe: ({ subscriptionId }) =>
        Effect.map(DateTime.now, (now) => describe(subscriptionId, now)),
      cancelAt: ({ idempotencyKey }) =>
        Effect.sync(() => void calls.push({ operation: "cancelAt", key: idempotencyKey })).pipe(
          Effect.as({}),
        ),
      credit: ({ idempotencyKey, amount }) =>
        Effect.sync(() => {
          const made = calls.find(
            ({ operation, key }) => operation === "credit" && key === idempotencyKey,
          );
          if (made !== undefined) return { credited: made.amount ?? 0 };
          calls.push({ operation: "credit", key: idempotencyKey, amount });
          return { credited: amount };
        }),
      end: ({ idempotencyKey }) =>
        Effect.sync(() => void calls.push({ operation: "end", key: idempotencyKey })).pipe(
          Effect.as({}),
        ),
    }),
  );
};

/** The memory provider with its defaults. */
export const MemoryContracts = memoryContracts();
