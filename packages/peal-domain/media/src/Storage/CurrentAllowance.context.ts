import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * How much the workspace of the current request may store, as its billing
 * says, read when the request arrives: the `Allowance` middleware provides
 * it, and creating an upload reads it in `decide`.
 *
 * Storage is pooled: the workspaces of one billing account share one
 * allowance. The model counts each workspace's own bytes exactly, in its
 * `Storage`; `pooled` is what the pool's other workspaces count, read from
 * their `Usage` as the request arrives.
 */
export const Allowance = Schema.Struct({
  /** The bytes the pool may store; null when nothing is limited (a server that does not bill). */
  bytes: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  /** What the pool's other workspaces count now. */
  pooled: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type Allowance = typeof Allowance.Type;

/** Nothing limited, as on a server that does not bill. */
export const unlimited: Allowance = { bytes: null, pooled: 0 };

export class CurrentAllowance extends Domain.RequestContext<CurrentAllowance>()(
  "Peal/Media/CurrentAllowance",
  Allowance,
) {}
