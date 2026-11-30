import * as Domain from "@alchemy.run/domain";
import { Publishing } from "./Publishing.model.ts";

/**
 * What the server itself reaches, in process only: the gate reads what to
 * send. It has no middleware, so it must never be served over the network.
 */
export class InternalApi extends Domain.Api(
  "publishing-internal",
  {
    model: Publishing,
    commands: ["TakeHold", "ReleaseHold", "DispatchCall", "EraseWorkspace"],
    views: ["Outgoing", "RuleOutgoing", "ErasureStatus"],
    streams: [],
    queries: [],
  },
  { description: "Publishing as the platforms' gate reaches it, in process." },
) {}
