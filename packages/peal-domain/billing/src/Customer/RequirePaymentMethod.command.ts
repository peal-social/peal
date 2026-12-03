import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NotBillingWorkspace } from "./NotBillingWorkspace.rejection.ts";

/** Staff took the free tier away: nothing is included without a payment method. */
export class PaymentMethodRequired extends Domain.Event("PaymentMethodRequired", {
  by: Schema.String,
  reason: StaffReason,
}) {}

/**
 * Take a customer's free tier away after abuse: without a payment method it
 * connects no social account and nothing is included. Staff only, with a reason, which the staff's audit log keeps. One already
 * without stays so, and nothing is recorded.
 */
export class RequirePaymentMethod extends Domain.Command(
  "RequirePaymentMethod",
  {
    middleware: [Session, Audited],
    input: { customerId: WorkspaceId, reason: StaffReason },
    events: [PaymentMethodRequired],
    rejects: [StaffOnly, NotBillingWorkspace],
    reply: { freeTier: Schema.Boolean },
  },
  {
    description:
      "Takes a customer's free tier away: without a payment method it connects no social account and nothing is included. Staff only, with a reason, which the staff's audit log keeps.",
  },
) {}
