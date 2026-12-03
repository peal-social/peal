import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "../Endpoint/Endpoint.id.ts";
import { EndpointNotEnabled } from "../Endpoint/EndpointNotEnabled.rejection.ts";
import { EndpointNotFound } from "../Endpoint/EndpointNotFound.rejection.ts";
import { SendBudget } from "../SendBudget.middleware.ts";
import { DeliveryId } from "./Delivery.id.ts";
import { DeliveryNotFound } from "./DeliveryNotFound.rejection.ts";
import { DeliveryResent } from "./DeliveryResent.event.ts";

/** The delivery is still on its way: wait for it to succeed or fail before resending it. */
export class DeliveryPending extends Domain.Rejection(
  "DeliveryPending",
  { deliveryId: DeliveryId },
  {
    httpApiStatus: 409,
    description: "The delivery is still on its way. Resend it once it succeeded or failed.",
  },
) {}

/**
 * Send a delivery's event to its endpoint again: a new run of attempts,
 * with the same event id and body, signed anew. A delivery that succeeded
 * may be resent, as a receiver may have lost it; one still on its way may
 * not, so two members resending at once send it once. Needs
 * webhooks:manage; counted by `SendBudget` as a single send. `Resending`
 * decides it with the endpoint, which must be enabled.
 */
export class ResendDelivery extends Domain.Command(
  "ResendDelivery",
  {
    middleware: [Session, Audited, SendBudget],
    input: { deliveryId: DeliveryId, endpointId: EndpointId, workspaceId: WorkspaceId },
    events: [DeliveryResent],
    rejects: [
      MissingPermission,
      EndpointNotFound,
      EndpointNotEnabled,
      DeliveryNotFound,
      DeliveryPending,
    ],
  },
  {
    description:
      "Sends a delivery's event to its endpoint again, with the same event id, signed anew. Not while it is still on its way. Needs webhooks:manage.",
  },
) {}
