import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NotBillingWorkspace } from "./NotBillingWorkspace.rejection.ts";

/** Staff waived Peal's own limits for this customer; external-partner usage still requires payment. */
export class LimitOverrideGranted extends Domain.Event("LimitOverrideGranted", {
  by: Schema.String,
  reason: StaffReason,
}) {}

/**
 * Grant a customer a limit override: lifts Peal's own account, storage, post,
 * member, message, ad, automation and free-tier API rate limits while still
 * requiring payment for external-partner costs (X and Peal's hosted writing
 * assistant). Staff only, with a reason, which the staff's audit log keeps.
 * One that already holds an override records nothing.
 */
export class GrantLimitOverride extends Domain.Command(
  "GrantLimitOverride",
  {
    middleware: [Session, Audited],
    input: { customerId: WorkspaceId, reason: StaffReason },
    events: [LimitOverrideGranted],
    rejects: [StaffOnly, NotBillingWorkspace],
    reply: { limitOverride: Schema.Boolean },
  },
  {
    description:
      "Waives Peal's own account and usage limits for a customer while keeping external-partner costs (X, Peal's hosted assistant) gated and billed normally. Staff only, with a reason.",
  },
) {}
