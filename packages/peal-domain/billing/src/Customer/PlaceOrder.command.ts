import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Pricing } from "../Pricing.middleware.ts";
import { AlreadySubscribed } from "./AlreadySubscribed.rejection.ts";
import { BillingOff } from "./BillingOff.rejection.ts";
import { NotBillingWorkspace } from "./NotBillingWorkspace.rejection.ts";

/**
 * A member ordered per-social-account pricing, in person, consenting to
 * the order's words of `consentVersion` (the request to start at once and
 * the withdrawal information): the proof of that consent, kept with the
 * customer. The checkout that follows is opened under the order's id.
 */
export class OrderPlaced extends Domain.Event("OrderPlaced", {
  orderId: Schema.NonEmptyString,
  consentVersion: Schema.NonEmptyString,
  by: UserId,
}) {}

/**
 * Order per-social-account pricing, the only plan sold, before its
 * checkout: a member of the paying workspace with billing:manage, in their
 * own session, never an API key, an application or staff acting as them.
 * Refused while the customer already pays per social account. The same
 * order sent again records nothing and answers the same. The reply names
 * the customer's record at the payment provider, null before its first
 * checkout.
 */
export class PlaceOrder extends Domain.Command(
  "PlaceOrder",
  {
    middleware: [Session, Audited, Pricing],
    input: {
      customerId: WorkspaceId,
      /** Drawn by the server; the checkout's idempotency key derives from it. */
      orderId: Schema.NonEmptyString,
      consentVersion: Schema.NonEmptyString,
    },
    events: [OrderPlaced],
    rejects: [
      MissingPermission,
      PersonRequired,
      NotBillingWorkspace,
      AlreadySubscribed,
      BillingOff,
    ],
    reply: {
      orderId: Schema.NonEmptyString,
      providerCustomerId: Schema.NullOr(Schema.NonEmptyString),
    },
  },
  {
    description:
      "Orders per-social-account pricing for the paying workspace's customer, with the consent to the order's words, before its checkout. In person, with billing:manage.",
  },
) {}
