import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NotBillingWorkspace } from "./NotBillingWorkspace.rejection.ts";

/** Staff revoked a customer's limit override: normal plan limits apply again. */
export class LimitOverrideRevoked extends Domain.Event("LimitOverrideRevoked", {
  by: Schema.String,
  reason: StaffReason,
}) {}

/**
 * Revoke a customer's limit override so its plan's normal limits apply again.
 * Staff only, with a reason, which the staff's audit log keeps. One without an
 * override records nothing.
 */
export class RevokeLimitOverride extends Domain.Command(
  "RevokeLimitOverride",
  {
    middleware: [Session, Audited],
    input: { customerId: WorkspaceId, reason: StaffReason },
    events: [LimitOverrideRevoked],
    rejects: [StaffOnly, NotBillingWorkspace],
    reply: { limitOverride: Schema.Boolean },
  },
  {
    description:
      "Revokes a customer's limit override so normal plan limits apply again. Staff only, with a reason.",
  },
) {}
