import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { maxEndpoints } from "../Limits.ts";
import { Reachable } from "../Reachable.middleware.ts";
import { EndpointId } from "./Endpoint.id.ts";
import { EndpointListed } from "./EndpointListed.event.ts";
import { HeaderSetId, Headers } from "./Headers.ts";
import { HeadersRefused } from "./HeadersRefused.rejection.ts";
import { InvalidUrl } from "./InvalidUrl.rejection.ts";
import { SocialAccountFilter, Description, EventTypes, Listing } from "./Listing.ts";
import { Secret, SecretId } from "./Secret.ts";

/** The workspace has as many endpoints as it may. */
export class TooManyEndpoints extends Domain.Rejection(
  "TooManyEndpoints",
  { allowed: Schema.Int },
  {
    httpApiStatus: 409,
    description: `A workspace has ${maxEndpoints} endpoints at most. Delete one first.`,
  },
) {}

/** Another endpoint has, or had, this id: draw another. `deleted` when that endpoint was deleted since. */
export class EndpointTaken extends Domain.Rejection(
  "EndpointTaken",
  { deleted: Schema.optionalKey(Schema.Boolean) },
  { httpApiStatus: 409, description: "Another endpoint has, or had, this id. Draw another." },
) {}

/** A workspace registered an endpoint. */
export class EndpointCreated extends Domain.Event("EndpointCreated", {
  workspaceId: WorkspaceId,
  listing: Listing,
  secret: Secret,
  headers: Schema.NullOr(Headers),
}) {}

/**
 * Register an endpoint for the workspace's events: its address, the event
 * types it hears, the social accounts it listens to (none for every one), whether
 * it starts enabled, and the headers its deliveries carry. Whoever sends it
 * draws the signing secret, seals it in the `Secrets` store with the
 * header values, shows the secret to the person once, and sends only the
 * handles. Needs webhooks:manage. `Registration` decides it with the
 * workspace's roster, which holds `maxEndpoints` at most.
 */
export class CreateEndpoint extends Domain.Command(
  "CreateEndpoint",
  {
    middleware: [Session, Audited, Reachable],
    input: {
      endpointId: EndpointId,
      workspaceId: WorkspaceId,
      url: Schema.String,
      description: Description,
      eventTypes: EventTypes,
      socialAccountIds: SocialAccountFilter,
      enabled: Schema.Boolean,
      secretId: SecretId,
      headers: Schema.NullOr(
        Schema.Struct({ setId: HeaderSetId, names: Schema.Array(Schema.String) }),
      ),
    },
    events: [EndpointCreated, EndpointListed],
    rejects: [MissingPermission, InvalidUrl, HeadersRefused, TooManyEndpoints, EndpointTaken],
    reply: { endpoint: Schema.NullOr(Listing) },
  },
  {
    description: `Registers an HTTPS endpoint that hears the workspace's events of the types it names, about the social accounts it names (none for every social account). Deliveries are signed with the endpoint's secret, shown once when it is created. A workspace has ${maxEndpoints} endpoints at most. Needs webhooks:manage, which owners and admins hold.`,
  },
) {}
