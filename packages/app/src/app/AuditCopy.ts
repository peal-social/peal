import type { SampleWorkspace } from "../state/WorkspaceData.ts";

const AUDIT_ACTION_LABELS = new Map<string, string>([
  ["api_key.created", "API key created"],
  ["api_key.revoked", "API key revoked"],
  ["auth.terms_accepted", "Terms accepted"],
  ["billing.contract_confirmation_email_delivered", "Contract confirmation emailed"],
  ["billing.contract_withdrawal_email_delivered", "Withdrawal confirmation emailed"],
  ["billing.contract_withdrawal_email_failed", "Withdrawal confirmation not delivered"],
  ["billing.contract_withdrawal_requested", "Withdrawal requested"],
  ["billing.contract_withdrawn", "Contract withdrawn"],
  ["billing.kept_accounts_chosen", "Accounts to keep chosen"],
  ["billing.plan_switch_started", "Plan switch started"],
  ["billing.portal_opened", "Billing page opened"],
  ["connect_link.created", "Client link created"],
  ["connection.ads.connected", "Ad account connected"],
  ["connection.ads.revoked_upstream", "Ad account access removed by the network"],
  ["connection.bluesky.connected", "Bluesky account connected"],
  ["connection.social.connected", "Account connected"],
  ["connection.x.byo_app_configured", "Your X app saved"],
  ["connection.x.byo_app_removed", "Your X app removed"],
  ["member.invited", "Member invited"],
  ["oauth_app.created", "OAuth app registered"],
  ["oauth_app.deleted", "OAuth app deleted"],
  ["oauth_app.revoked", "OAuth app revoked"],
  ["oauth_grant.revoked", "Connected app removed"],
  ["post.published", "Post published"],
  ["post.scheduled", "Post scheduled"],
  ["review_batch.created", "Review link created"],
  ["security.saml.domain_verified", "SSO domain verified"],
  ["security.scim.token_rotated", "Directory sync token rotated"],
  ["social_account.connected", "Account connected"],
  ["social_account.disconnected", "Account disconnected"],
  ["workspace.bootstrapped", "Workspace created"],
  ["workspace.updated", "Workspace updated"],
]);

/** Reads an audit action such as `api_key.created` as "API key created". */
export const formatAuditAction = (action: string): string => {
  const mapped = AUDIT_ACTION_LABELS.get(action);
  if (mapped !== undefined) {
    return mapped;
  }

  // One is logged for each event, and the row under it says which.
  if (action.startsWith("webhook.queued.")) {
    return "Webhook queued";
  }

  const normalized = action.replaceAll(".", " ").replaceAll("_", " ").trim();

  return normalized.length > 0
    ? `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)}`
    : action;
};

/** Who did it: a member's name, the label an agent or worker gave, or a shortened id. */
export const formatAuditActor = (actor: string, members: SampleWorkspace["members"]): string => {
  const trimmed = actor.trim();
  const matched = members.find(
    (member) =>
      member.id === trimmed ||
      member.email.toLowerCase() === trimmed.toLowerCase() ||
      member.name.toLowerCase() === trimmed.toLowerCase(),
  );
  if (matched !== undefined) {
    return matched.name;
  }

  if (trimmed.length > 18 && !trimmed.includes(" ") && !trimmed.includes("@")) {
    return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
  }

  return trimmed;
};

/** IDs such as `key_6a58e8f1` help support, not readers. They stay in the row's tooltip. */
export const isOpaqueId = (target: string): boolean => /^[a-z]+_[\w-]{6,}$/u.test(target);
