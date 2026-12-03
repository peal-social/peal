import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NotBillingWorkspace } from "./NotBillingWorkspace.rejection.ts";

/** Staff gave the free tier back. */
export class FreeTierRestored extends Domain.Event("FreeTierRestored", {
  by: Schema.String,
  reason: StaffReason,
}) {}

/** Give a customer its free tier back. Staff only, with a reason, which the staff's audit log keeps. One that has it keeps it, and nothing is recorded. */
export class RestoreFreeTier extends Domain.Command(
  "RestoreFreeTier",
  {
    middleware: [Session, Audited],
    input: { customerId: WorkspaceId, reason: StaffReason },
    events: [FreeTierRestored],
    rejects: [StaffOnly, NotBillingWorkspace],
    reply: { freeTier: Schema.Boolean },
  },
  {
    description:
      "Gives a customer its free tier back. Staff only, with a reason, which the staff's audit log keeps.",
  },
) {}
