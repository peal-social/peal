import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

/** Where one billed read stands: whose, which UTC day and month, its round, whether it is held, and who counted it. */
export interface ReadRow {
  readonly claim: string;
  readonly workspaceId: string;
  /** The UTC day the claim names (`YYYY-MM-DD`). */
  readonly day: string;
  /** The month (`YYYY-MM`) billing counted it in. */
  readonly month: string;
  readonly round: number;
  readonly held: boolean;
  /** Counted by billing; otherwise by the operator's daily allowance. */
  readonly metered: boolean;
}

/**
 * The reads a platform bills (X), outside billing: billing counts units and
 * knows no claim, so the server keeps which claims are held, to answer a
 * claim made again that day (`fresh: false`), to give back only what is
 * held, and, where the server does not bill, to count a workspace's reads
 * of the day against the operator's allowance. Postgres in the server
 * (`analytics.reads`), memory in tests.
 */
export class ReadClaims extends Context.Service<
  ReadClaims,
  {
    readonly get: (claim: string) => Effect.Effect<Option.Option<ReadRow>>;
    readonly put: (row: ReadRow) => Effect.Effect<void>;
    /** How many reads the operator's allowance counted for a workspace on a day. */
    readonly allowanceUsed: (workspaceId: string, day: string) => Effect.Effect<number>;
    /** Deletes the claims of days before `day`; how many went. */
    readonly purgeBefore: (day: string) => Effect.Effect<number>;
  }
>()("Peal/Analytics/ReadClaims") {}

/** The claims in memory, fresh each time the Layer is built. */
export const MemoryReadClaims = Layer.sync(ReadClaims, () => {
  const rows = new Map<string, ReadRow>();
  return {
    get: (claim) => Effect.sync(() => Option.fromUndefinedOr(rows.get(claim))),
    put: (row) => Effect.sync(() => void rows.set(row.claim, row)),
    allowanceUsed: (workspaceId, day) =>
      Effect.sync(
        () =>
          [...rows.values()].filter(
            (row) => row.workspaceId === workspaceId && row.day === day && !row.metered,
          ).length,
      ),
    purgeBefore: (day) =>
      Effect.sync(() => {
        let removed = 0;
        for (const [claim, row] of rows) {
          if (row.day < day) {
            rows.delete(claim);
            removed++;
          }
        }
        return removed;
      }),
  };
});
