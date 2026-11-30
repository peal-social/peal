import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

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
  }
>()("Peal/Publishing/ClaimLedger") {}

/** The ledger in memory, fresh each time the Layer is built. */
export const MemoryClaimLedger = Layer.sync(ClaimLedger, () => {
  const rows = new Map<string, ClaimRow>();
  return {
    get: (claimId) => Effect.sync(() => Option.fromUndefinedOr(rows.get(claimId))),
    put: (row) => Effect.sync(() => void rows.set(row.claimId, row)),
  };
});
