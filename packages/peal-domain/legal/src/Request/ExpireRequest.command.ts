import * as Domain from "@alchemy.run/domain";
import { RequestId } from "./Request.id.ts";

/** The record of an answer is five years old: it is removed next. */
export class RequestExpired extends Domain.Event("RequestExpired", {}) {}

/**
 * The deadline of an answer's record, five years after it. Never refused,
 * so it can be scheduled; it records nothing for a record already expired
 * or gone.
 */
export class ExpireRequest extends Domain.Command(
  "ExpireRequest",
  { input: { requestId: RequestId }, events: [RequestExpired] },
  { description: "Ends the five years the record of an answer to an authority's request is kept." },
) {}
