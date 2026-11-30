import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Cents, SpendGroup } from "../Meter.ts";
import { Pricing } from "../Pricing.middleware.ts";
import { BillingOff } from "./BillingOff.rejection.ts";
import { NotBillingWorkspace } from "./NotBillingWorkspace.rejection.ts";

/** The customer set what a group's meters may spend past what is included each period. */
export class SpendCapSet extends Domain.Event("SpendCapSet", {
  group: SpendGroup,
  cents: Cents,
}) {}

/** The group has a meter whose price is not confirmed yet: it takes no spend cap. */
export class SpendCapNotOffered extends Domain.Rejection(
  "SpendCapNotOffered",
  { group: SpendGroup },
  { httpApiStatus: 409, description: "This group's prices are not confirmed yet, so it takes no spend cap." },
) {}

/**
 * Set what a group of meters may spend past what is included each period,
 * across every workspace the customer pays for. It may always be lowered,
 * below what the period spent too: what is spent stands, and nothing more
 * is granted.
 */
export class SetSpendCap extends Domain.Command(
  "SetSpendCap",
  {
    middleware: [Session, Audited, Pricing],
    input: {
      customerId: WorkspaceId,
      group: SpendGroup,
      cents: Cents.check(Schema.isGreaterThanOrEqualTo(0)),
    },
    events: [SpendCapSet],
    rejects: [MissingPermission, NotBillingWorkspace, SpendCapNotOffered, BillingOff],
    // The spend caps now in force; null keeps the rate card's.
    reply: { assistant: Schema.NullOr(Cents), x: Schema.NullOr(Cents) },
  },
  {
    description:
      "Sets what the writing assistant (`assistant`) or X (`x`) may spend past what is included each period, in US dollar cents, across every workspace the customer pays for. Sent on the workspace that pays. Needs billing:manage.",
  },
) {}
