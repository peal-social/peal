import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Reachable } from "../Reachable.middleware.ts";
import { EndpointId } from "./Endpoint.id.ts";
import { EndpointListed } from "./EndpointListed.event.ts";
import { EndpointNotFound } from "./EndpointNotFound.rejection.ts";
import { Headers, HeadersChange } from "./Headers.ts";
import { HeadersRefused } from "./HeadersRefused.rejection.ts";
import { InvalidUrl } from "./InvalidUrl.rejection.ts";
import { SocialAccountFilter, Description, EventTypes, Listing } from "./Listing.ts";

/**
 * The address moves to another origin and the endpoint has headers: every
 * header must be given again with its value, or the list emptied, since a
 * value goes only to the origin it was sealed for.
 */
export class HeaderValuesRequired extends Domain.Rejection(
  "HeaderValuesRequired",
  {},
  {
    httpApiStatus: 422,
    description: "The address moves to another origin: give every header again with its value, or none.",
  },
) {}

/**
 * A member changed an endpoint. It carries the endpoint as it now stands:
 * a change that leaves out `enabled` keeps its status, so an unrelated
 * edit never enables an endpoint Peal just disabled, and enabling one
 * forgets the failures that disabled it (`failingSince`).
 */
export class EndpointUpdated extends Domain.Event("EndpointUpdated", {
  listing: Listing,
  headers: Schema.NullOr(Headers),
  failingSince: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/**
 * Change an endpoint: what is left out stays. `headers`, when given, is
 * the whole list that replaces the endpoint's, with the set the issuer
 * sealed its values in. Needs webhooks:manage. `Change` decides it with
 * the workspace's roster.
 */
export class UpdateEndpoint extends Domain.Command(
  "UpdateEndpoint",
  {
    middleware: [Session, Audited, Reachable],
    input: {
      endpointId: EndpointId,
      workspaceId: WorkspaceId,
      url: Schema.optionalKey(Schema.String),
      description: Schema.optionalKey(Description),
      eventTypes: Schema.optionalKey(EventTypes),
      socialAccountIds: Schema.optionalKey(SocialAccountFilter),
      enabled: Schema.optionalKey(Schema.Boolean),
      headers: Schema.optionalKey(HeadersChange),
    },
    events: [EndpointUpdated, EndpointListed],
    rejects: [MissingPermission, EndpointNotFound, InvalidUrl, HeadersRefused, HeaderValuesRequired],
    reply: { endpoint: Schema.NullOr(Listing) },
  },
  {
    description:
      "Changes an endpoint's address, description, event types, social accounts, headers, or whether it is enabled; what is left out stays. Enabling a disabled endpoint forgets the failures that disabled it. Needs webhooks:manage.",
  },
) {}
