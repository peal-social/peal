import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "../Endpoint/Endpoint.id.ts";
import { EndpointNotEnabled } from "../Endpoint/EndpointNotEnabled.rejection.ts";
import { EndpointNotFound } from "../Endpoint/EndpointNotFound.rejection.ts";
import { manualSendsPerHour } from "../Limits.ts";
import { SendBudget } from "../SendBudget.middleware.ts";
import { SubscribableType } from "./Catalogue.ts";
import { EventId } from "./Event.id.ts";
import { EventPublished } from "./PublishEvent.command.ts";

/** Another event has this id: draw another. */
export class EventTaken extends Domain.Rejection(
  "EventTaken",
  {},
  { httpApiStatus: 409, description: "Another event has this id. Draw another." },
) {}

/**
 * Send one endpoint a test: `webhook.test`, or, with `type`, a made-up
 * event of that type marked `sample: true`, whatever the endpoint
 * subscribes to or filters. Whoever sends it draws `eventId`. Needs
 * webhooks:manage; counted by `SendBudget` as a single send.
 */
export class SendTest extends Domain.Command(
  "SendTest",
  {
    middleware: [Session, Audited, SendBudget],
    input: {
      endpointId: EndpointId,
      workspaceId: WorkspaceId,
      eventId: EventId,
      type: Schema.optionalKey(SubscribableType),
    },
    events: [EventPublished],
    rejects: [MissingPermission, EndpointNotFound, EndpointNotEnabled, EventTaken],
  },
  {
    description: `Sends an endpoint a test event: \`webhook.test\`, or a made-up event of the type given, marked \`sample: true\`. Its delivery shows in the log. ${manualSendsPerHour} tests and single resends an hour per workspace. Needs webhooks:manage.`,
  },
) {}
