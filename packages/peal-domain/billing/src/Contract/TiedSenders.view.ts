import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Customer } from "../Customer/Customer.aggregate.ts";
import { ContractRequest } from "./ContractRequest.aggregate.ts";

/**
 * The form requests tied to a paying workspace's contract, by id: what
 * the server's erasure releases when that workspace goes, so each sender
 * is forgotten in time. Internal: no middleware, so only the in-process
 * InternalApi serves it.
 */
export class TiedSenders extends Domain.View(
  "TiedSenders",
  {
    from: [ContractRequest],
    key: Customer,
    keyOf: {
      RequestTied: ({ event }) => Customer.ref(event.customerId),
    },
    state: Schema.Struct({ requestIds: Schema.Array(Schema.String) }),
    initial: { requestIds: [] },
    evolve: {
      RequestTied: (v, _, { source }) =>
        v.requestIds.includes(source.id) ? v : { requestIds: [...v.requestIds, source.id] },
    },
  },
  { description: "The form requests tied to a paying workspace's contract, for its erasure." },
) {}
