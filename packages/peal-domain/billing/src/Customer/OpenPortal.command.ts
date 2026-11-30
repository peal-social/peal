import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NoProviderCustomer } from "./NoProviderCustomer.rejection.ts";
import { NotBillingWorkspace } from "./NotBillingWorkspace.rejection.ts";

/** What a portal session opens on: its home page, or straight on changing the payment method. */
export const PortalFlow = Schema.Literals(["overview", "paymentMethod"]);
export type PortalFlow = typeof PortalFlow.Type;

/**
 * Ask to open the payment provider's portal for the customer, where its
 * invoices, payment method and subscription are: a member of the paying
 * workspace with billing:manage, in person. It records nothing (the audit
 * log keeps who asked) and answers the customer's record at the provider,
 * which the server opens the portal session on.
 */
export class OpenPortal extends Domain.Command(
  "OpenPortal",
  {
    middleware: [Session, Audited],
    input: { customerId: WorkspaceId, flow: PortalFlow },
    events: [],
    rejects: [MissingPermission, PersonRequired, NotBillingWorkspace, NoProviderCustomer],
    reply: { providerCustomerId: Schema.NonEmptyString },
  },
  {
    description:
      "Opens the payment provider's portal for the paying workspace's customer: its invoices, its payment method (`paymentMethod` opens on it) and its subscription. In person, with billing:manage.",
  },
) {}
