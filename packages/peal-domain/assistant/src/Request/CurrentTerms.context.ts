import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PoolId } from "./Day.id.ts";

/** Why billing refused a claim on its monthly meter, in billing's words. */
export const RefusalReason = Schema.Literals([
  "paymentMethodRequired",
  "spendCapReached",
  "thresholdReached",
  "planIncluded",
  "paymentFailed",
]);
export type RefusalReason = typeof RefusalReason.Type;

/**
 * Which of the three regimes the server's model is asked under, read when a
 * request arrives, with the pool whose day counts it:
 *
 * - `Own`: the workspace answers this use with its own provider (the
 *   middleware read `Choices`): nothing of Peal's is claimed, and the
 *   workspace's own day counts it.
 * - `Off`: the server has no model for this use.
 * - `Daily`: a UTC day's quota, the pool's (`limit` requests, `imageLimit`
 *   for images, which cost `imageCost` each: 0 on a trial); null for none.
 *   A server that does not bill, or a customer on a legacy plan.
 * - `Metered`: billing's monthly meter, already claimed by the middleware
 *   under the request's id (`claim`), before anything reached the model.
 */
export const Terms = Schema.Union([
  Schema.TaggedStruct("Own", { poolId: PoolId }),
  Schema.TaggedStruct("Off", { poolId: PoolId }),
  Schema.TaggedStruct("Daily", {
    poolId: PoolId,
    limit: Schema.NullOr(Schema.Int),
    imageLimit: Schema.NullOr(Schema.Int),
    imageCost: Schema.Int,
  }),
  Schema.TaggedStruct("Metered", {
    poolId: PoolId,
    claim: Schema.Union([
      Schema.TaggedStruct("Granted", { fresh: Schema.Boolean }),
      Schema.TaggedStruct("Refused", { reason: RefusalReason }),
    ]),
  }),
]);
export type Terms = typeof Terms.Type;

/** The terms of the current request. The `Terms` middleware provides them; opening a request reads them. */
export class CurrentTerms extends Domain.RequestContext<CurrentTerms>()(
  "Peal/Assistant/CurrentTerms",
  Terms,
) {}
