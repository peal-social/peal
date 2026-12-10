import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "../Endpoint/Endpoint.id.ts";
import { Payload, Told } from "./Catalogue.ts";
import { EventId } from "./Event.id.ts";

/**
 * An event was published to the endpoints of its workspace that wanted it
 * then (`endpointIds`, never empty): one delivery each follows. Its payload
 * is kept with it, so every attempt and every resend sends the same body.
 */
export class EventPublished extends Domain.Event("EventPublished", {
  workspaceId: WorkspaceId,
  /** When fanned out to a partner's home workspace, the customer workspace where the event occurred. */
  sourceWorkspaceId: Schema.optionalKey(WorkspaceId),
  /** The partner's own identifier for the customer workspace, if any. */
  workspaceExternalId: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  occurredAt: Schema.DateTimeUtc,
  resourceId: Schema.String,
  payload: Payload,
  sample: Schema.Boolean,
  endpointIds: Schema.Array(EndpointId),
}) {}

/**
 * The one command every model sends to tell its workspace's endpoints what
 * happened, from a policy over its own event, through this model's
 * internal Api:
 *
 * - `eventId`: derived from the event it tells, `<stream>:<seq>` of that
 *   event's envelope; also send it as the command id, prefixed
 *   (`webhook:<eventId>`). Told twice, it is published once.
 * - `workspaceId`: the workspace it happened in.
 * - `occurredAt`: when it happened, the told event's commit time.
 * - `resourceId`: the id of what it is about (the post, the social account, the
 *   file, the article, the thread, the boost), for the delivery log.
 * - `socialAccountIds`: the connected social accounts it concerns, for the endpoints
 *   that listen to some social accounts only; null for an event about none (a
 *   file, a boost), which every social account filter passes. A whole-post event
 *   whose data names no social account (`post.unscheduled`, `post.approved`)
 *   still passes the post's social accounts here.
 * - `payload`: its `type` and its public `data`, as the catalogue says,
 *   without the workspace's id, which the body adds.
 *
 * Never refused. Published only to endpoints that are enabled, subscribe
 * to the type and listen to one of its social accounts at this instant; a
 * workspace where none does keeps nothing.
 */
export class PublishEvent extends Domain.Command(
  "PublishEvent",
  {
    input: {
      eventId: EventId,
      workspaceId: WorkspaceId,
      sourceWorkspaceId: Schema.optionalKey(WorkspaceId),
      workspaceExternalId: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
      occurredAt: Schema.DateTimeUtc,
      resourceId: Schema.String,
      socialAccountIds: SocialAccountId.pipe(Schema.Array, Schema.NullOr),
      payload: Told,
    },
    events: [EventPublished],
  },
  { description: "Tells a workspace's endpoints that something happened in it, once per event." },
) {}
