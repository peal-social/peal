import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The customer's own record at the payment provider, which every checkout and the portal name from now on. */
export class ProviderCustomerRecorded extends Domain.Event("ProviderCustomerRecorded", {
  providerCustomerId: Schema.NonEmptyString,
}) {}

/**
 * Keep the customer's record at the payment provider, made by the server
 * before its first checkout. The first one kept stays: one made by a
 * second checkout at the same moment is left unused, and the reply names
 * the one kept. A subscription's event also keeps its record when none is
 * kept yet. Never refused.
 */
export class RecordProviderCustomer extends Domain.Command(
  "RecordProviderCustomer",
  {
    input: { customerId: WorkspaceId, providerCustomerId: Schema.NonEmptyString },
    events: [ProviderCustomerRecorded],
    reply: { providerCustomerId: Schema.NonEmptyString },
  },
  {
    description:
      "Keeps the customer's record at the payment provider; the first kept stays. Never refused.",
  },
) {}
