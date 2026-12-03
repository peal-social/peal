import * as Domain from "@alchemy.run/domain";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";

/** The workspace sent all it may by hand this hour. */
export class TooManySends extends Domain.Rejection(
  "TooManySends",
  { retryAfterSeconds: Schema.Int },
  {
    httpApiStatus: 429,
    description:
      "The workspace sent all the test events and resends it may this hour. Try again after `retryAfterSeconds`.",
  },
) {}

/**
 * Counts what members send by hand before the command reaches its
 * decision: each is up to eight requests from Peal's address to a host
 * they chose, so the count keeps Peal from being aimed at someone. The
 * server implements it over a counter store every process shares, per
 * workspace, kind and fixed UTC hour, in one conditional upsert:
 *
 * - `single`: `SendTest` and `ResendDelivery`, `manualSendsPerHour` (30).
 * - `bulk`: `ResendDeliveries`, by the number of deliveries the command
 *   names, `bulkResendsPerHour` (1,000), taken whole or not at all.
 *
 * A count that cannot be kept refuses the send. A command refused after
 * the count gives it back. Counts are dropped a day after their hour.
 * List it after `Session` and `Audited`.
 */
export class SendBudget extends RpcMiddleware.Service<SendBudget>()("Peal/Webhooks/SendBudget", {
  error: TooManySends,
}) {}
