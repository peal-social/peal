import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RequestClosed, CloseRequest } from "./CloseRequest.command.ts";
import { ExpireRequest } from "./ExpireRequest.command.ts";
import { opened, RequestOpened } from "./OpenRequest.command.ts";
import { Outcome, Settlement, settlementOf } from "./Regime.ts";
import { RequestId } from "./Request.id.ts";

export const RequestState = Schema.Union([
  Schema.TaggedStruct("Unopened", {}),
  Schema.TaggedStruct("Open", opened),
  Schema.TaggedStruct("Closed", { ...opened, outcome: Outcome, settlement: Settlement }),
]);
export type RequestState = typeof RequestState.Type;

const close = (state: RequestState, outcome: Outcome) =>
  state._tag !== "Open"
    ? []
    : [
        RequestClosed.make({
          outcome,
          regime: state.regime,
          settlement: settlementOf(state.regime, outcome),
        }),
      ];

/**
 * One request to a model, from before it is asked to after it ended: what
 * it counted, under which regime, who answered it and how it ended. Opened
 * by the `Opening` decision; closed by its caller, or by its deadline.
 */
export class Request extends Domain.Aggregate("Request", {
  id: RequestId,
  state: RequestState,
  initial: { _tag: "Unopened" },
  events: [RequestOpened],
  commands: [CloseRequest, ExpireRequest],
  keyOf: (cmd) => cmd.requestId,
  decide: {
    CloseRequest: (request, cmd) => close(request, cmd.outcome),
    ExpireRequest: (request) => close(request, "expired"),
  },
  evolve: {
    RequestOpened: (_, { _tag, ...e }) => ({ ...e, _tag: "Open" as const }),
    RequestClosed: (s, e) =>
      s._tag === "Open"
        ? { ...s, _tag: "Closed" as const, outcome: e.outcome, settlement: e.settlement }
        : s,
  },
  reply: {
    CloseRequest: (_, events) => ({
      settlement: events[0]?._tag === "RequestClosed" ? events[0].settlement : null,
    }),
  },
}) {}
