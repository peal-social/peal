import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "../Endpoint/Endpoint.id.ts";
import { EndpointNotEnabled } from "../Endpoint/EndpointNotEnabled.rejection.ts";
import { EndpointNotFound } from "../Endpoint/EndpointNotFound.rejection.ts";
import { bulkResendsPerHour, maxResend } from "../Limits.ts";
import { SendBudget } from "../SendBudget.middleware.ts";
import { DeliveryId } from "./Delivery.id.ts";
import { DeliveryResent } from "./DeliveryResent.event.ts";

/**
 * Resend up to `maxResend` deliveries of one endpoint at once, as after an
 * outage: each named delivery that is the endpoint's and no longer on its
 * way starts a new run, spaced `resendSpacing` apart; the others are
 * skipped, and the reply names those resent. Which to name (the failed
 * ones, oldest first) the caller reads from the `List` query. Needs
 * webhooks:manage; counted by `SendBudget` as a bulk send of as many as
 * it names. `BulkResending` decides it with the endpoint, which must be
 * enabled.
 */
export class ResendDeliveries extends Domain.Command(
  "ResendDeliveries",
  {
    middleware: [Session, Audited, SendBudget],
    input: {
      endpointId: EndpointId,
      workspaceId: WorkspaceId,
      deliveryIds: Schema.Array(DeliveryId).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(maxResend),
      ),
    },
    events: [DeliveryResent],
    rejects: [MissingPermission, EndpointNotFound, EndpointNotEnabled],
    reply: { resent: Schema.Array(DeliveryId) },
  },
  {
    description: `Resends up to ${maxResend} of an endpoint's deliveries at once, spaced out; those still on its way, or not the endpoint's, are skipped. ${bulkResendsPerHour} an hour per workspace. Needs webhooks:manage.`,
  },
) {}
