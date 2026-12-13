import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { manageWebhooks } from "../Permissions.ts";
import { DeleteEndpoint, EndpointDeleted, EndpointUnlisted } from "./DeleteEndpoint.command.ts";
import { registeredIn, Endpoint } from "./Endpoint.aggregate.ts";
import { Roster } from "./Roster.aggregate.ts";

/** Delete an endpoint and take it off its workspace's roster together. */
export class Removal extends Domain.Decision(DeleteEndpoint, {
  reads: { endpoint: Endpoint, roster: Roster },
  keyOf: (cmd) => ({ endpoint: cmd.endpointId, roster: cmd.workspaceId }),
  decide: Effect.fn(function* ({ endpoint, roster }, cmd) {
    yield* memberWith(manageWebhooks, cmd.workspaceId);
    const current = registeredIn(endpoint.state, cmd.endpointId, cmd.workspaceId);
    if (current._tag !== "Registered") return yield* current;

    return [
      endpoint.record(EndpointDeleted.make({ workspaceId: cmd.workspaceId })),
      roster.record(EndpointUnlisted.make({ endpointId: cmd.endpointId })),
    ];
  }),
}) {}
