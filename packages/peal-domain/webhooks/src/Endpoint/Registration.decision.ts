import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { maxEndpoints } from "../Limits.ts";
import { manageWebhooks } from "../Permissions.ts";
import {
  CreateEndpoint,
  EndpointCreated,
  EndpointTaken,
  TooManyEndpoints,
} from "./CreateEndpoint.command.ts";
import { Endpoint, listingOf } from "./Endpoint.aggregate.ts";
import { EndpointListed } from "./EndpointListed.event.ts";
import { areAllowed } from "./Headers.ts";
import { HeadersRefused } from "./HeadersRefused.rejection.ts";
import { InvalidUrl } from "./InvalidUrl.rejection.ts";
import { once, typesOnce, type Listing } from "./Listing.ts";
import { Roster } from "./Roster.aggregate.ts";
import { originOf, parseUrl } from "./Url.ts";

/**
 * Register an endpoint and list it on its workspace's roster together:
 * both are recorded, or neither, so two members creating at once never
 * pass `maxEndpoints`.
 */
export class Registration extends Domain.Decision(CreateEndpoint, {
  reads: { endpoint: Endpoint, roster: Roster },
  keyOf: (cmd) => ({ endpoint: cmd.endpointId, roster: cmd.workspaceId }),
  decide: Effect.fn(function* ({ endpoint, roster }, cmd, { now }) {
    yield* memberWith(manageWebhooks, cmd.workspaceId);
    const parsed = parseUrl(cmd.url);
    if (parsed._tag === "Refused") return yield* InvalidUrl.make({ problem: parsed.problem });
    if (
      cmd.headers !== null &&
      (cmd.headers.names.length === 0 || !areAllowed(cmd.headers.names))
    ) {
      return yield* HeadersRefused.make();
    }
    if (endpoint.state._tag !== "Absent")
      return yield* EndpointTaken.make({ deleted: endpoint.state._tag === "Deleted" });
    if (Object.keys(roster.state.endpoints).length >= maxEndpoints) {
      return yield* TooManyEndpoints.make({ allowed: maxEndpoints });
    }

    const listing: Listing = {
      endpointId: cmd.endpointId,
      url: parsed.url,
      description: cmd.description,
      eventTypes: typesOnce(cmd.eventTypes),
      socialAccountIds: once(cmd.socialAccountIds),
      headerNames: cmd.headers?.names ?? [],
      status: cmd.enabled ? { _tag: "Enabled" } : { _tag: "Disabled", reason: "manual", at: now },
      createdAt: now,
      updatedAt: now,
    };
    return [
      endpoint.record(
        EndpointCreated.make({
          workspaceId: cmd.workspaceId,
          listing,
          secret: { current: cmd.secretId, previous: null },
          headers:
            cmd.headers === null
              ? null
              : {
                  setId: cmd.headers.setId,
                  names: cmd.headers.names,
                  origin: originOf(parsed.url),
                },
        }),
      ),
      roster.record(EndpointListed.make({ endpointId: cmd.endpointId, listing })),
    ];
  }),
  reply: ({ endpoint }) => ({ endpoint: listingOf(endpoint) }),
}) {}
