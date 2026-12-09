import * as Effect from "effect/Effect";
import { GmailFilter } from "peal-stacks-providers/GoogleWorkspace/GmailFilter";
import { GmailForwarding } from "peal-stacks-providers/GoogleWorkspace/GmailForwarding";
import { GmailLabel } from "peal-stacks-providers/GoogleWorkspace/GmailLabel";
import { UserAlias } from "peal-stacks-providers/GoogleWorkspace/UserAlias";
import type { WorkspaceSecrets, WorkspaceSettings } from "./Settings.ts";

/**
 * The Workspace stack's program: attaches every Peal alias to the primary
 * Google Workspace user, forwards incoming mail to the owner's centralized
 * mailbox, and maintains matching Gmail labels and filters per alias.
 */
export const workspace = (settings: WorkspaceSettings, secrets: WorkspaceSecrets) =>
  Effect.gen(function* () {
    const primaryEmail = `${settings.primaryLocal}@${settings.domain}`;

    // User aliases on Google Workspace (free, up to 30 per user). Reserved
    // addresses (`abuse`, `postmaster`) are routed to the super admin natively.
    for (const { local, reserved } of settings.aliases) {
      if (reserved) continue;
      yield* UserAlias(`Alias-${local}`, {
        userKey: primaryEmail,
        alias: `${local}@${settings.domain}`,
      });
    }

    // Auto-forward all incoming mail (primary + every alias) to the owner.
    const forwarding = yield* GmailForwarding("ForwardToOwner", {
      userId: primaryEmail,
      forwardingEmail: secrets.ownerEmail,
      enabled: true,
      disposition: settings.forwardingDisposition,
    });

    // Parent label + catch-all filter for all @<domain> mail.
    const rootLabel = yield* GmailLabel("Label-root", {
      userId: primaryEmail,
      name: settings.labelPrefix,
    });
    yield* GmailFilter("Filter-root", {
      userId: primaryEmail,
      criteria: { to: settings.domain },
      action: { addLabelIds: [rootLabel.labelId] },
    });

    // Sublabel + filter for the primary address and each alias.
    const categories = [
      { local: settings.primaryLocal, category: settings.primaryCategory },
      ...settings.aliases,
    ];
    for (const { local, category } of categories) {
      const label = yield* GmailLabel(`Label-${local}`, {
        userId: primaryEmail,
        name: `${settings.labelPrefix}/${category}`,
      });
      yield* GmailFilter(`Filter-${local}`, {
        userId: primaryEmail,
        criteria: { to: `${local}@${settings.domain}` },
        action: { addLabelIds: [label.labelId] },
      });
    }

    return {
      primaryEmail,
      forwardingStatus: forwarding.verificationStatus,
      forwardingEnabled: forwarding.enabled,
    };
  });
