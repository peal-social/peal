import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Outcome, Regime, Settlement } from "./Regime.ts";
import { RequestId } from "./Request.id.ts";

/** A request ended, and what becomes of what it counted. */
export class RequestClosed extends Domain.Event("RequestClosed", {
  outcome: Outcome,
  regime: Regime,
  settlement: Settlement,
}) {}

/**
 * Close a request once its provider answered, or failed, as its caller saw
 * it. Never refused: closing one closed already, or never opened, records
 * nothing. What it counted is given back, kept or forgiven next
 * (`Settling`), and its slots free.
 */
export class CloseRequest extends Domain.Command(
  "CloseRequest",
  {
    input: {
      requestId: RequestId,
      outcome: Schema.Literals(["produced", "unreachable", "failed"]),
    },
    events: [RequestClosed],
    reply: { settlement: Schema.NullOr(Settlement) },
  },
  {
    description:
      "Closes a request with how it ended: produced, never reached the provider, or failed.",
  },
) {}
