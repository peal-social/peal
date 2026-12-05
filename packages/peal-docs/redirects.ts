// The addresses that moved, old then new, in both languages; the browser
// keeps the #anchor. Every one is an exact redirect: Blume writes a page for
// each, which the static docs image (nginx) serves as it is, where a pattern
// would need a host that reads _redirects. scripts/redirects.test.ts checks
// that no source is a live page and that every target is one.

// The pages' addresses before the tabs (old, new), so links already out
// there still land, in both languages; the browser keeps the #anchor.
export const movedPages: [string, string][] = [
  ["/channels", "/guides/channels"],
  ["/scheduling", "/guides/posts"],
  ["/organise", "/guides/posts/organise"],
  ["/review", "/guides/posts/review"],
  ["/media", "/guides/media"],
  ["/notifications", "/guides/workspace/notifications"],
  ["/inbox", "/guides/engage/inbox"],
  ["/analytics", "/guides/engage/analytics"],
  ["/ads", "/guides/engage/ads"],
  ["/settings", "/guides/workspace"],
  ["/billing", "/guides/workspace/billing"],
  ["/api-overview", "/developers"],
  ["/api-conventions", "/developers/conventions"],
  ["/posting-api", "/developers/posting"],
  ["/sdks", "/developers/sdks"],
  ["/webhooks", "/developers/webhooks"],
  ["/cli", "/developers/cli"],
  ["/mcp", "/developers/mcp"],
  [
    "/developers/webhooks/events/channels",
    "/developers/webhooks/events/social-accounts",
  ],
  ["/agents", "/developers/agents"],
  ["/embedding", "/developers/embedding"],
  ["/environment-variables", "/self-hosting/environment-variables"],
  ["/staff", "/self-hosting/staff"],
  [
    "/deployment",
    "https://github.com/peal-social/peal/blob/main/packages/peal-stacks/DEPLOYMENT.md",
  ],
];

/**
 * The former API's reference pages (the server before the migration to
 * Alchemy, and the names it had before 2026-11-24), each sent to the
 * operation of the public API that does the same, else to its group's
 * list, else, for what the public API does not cover, to the guide that
 * describes it. An address the new reference serves again is left out:
 * a redirect may not hide a page.
 */
export const formerReferencePages: [string, string][] = [
  ["/reference/account/account-closure", "/guides/workspace/account"],
  ["/reference/account/account-delete", "/guides/workspace/account"],
  ["/reference/account/account-export", "/guides/workspace/account"],
  ["/reference/account/account-two-step", "/guides/workspace/account"],
  [
    "/reference/activity/activity-list",
    "/reference/audit-logs/audit-logs-list",
  ],
  ["/reference/ads/ads-audit-trail", "/guides/engage/ads"],
  ["/reference/ads/ads-complete-connect", "/guides/engage/ads"],
  ["/reference/ads/ads-connect", "/guides/engage/ads"],
  ["/reference/ads/ads-connect-accounts", "/guides/engage/ads"],
  ["/reference/ads/ads-create-boost", "/reference/ads/ads-boost"],
  ["/reference/ads/ads-disconnect", "/reference/ads/ads-disconnect-account"],
  ["/reference/ads/ads-list-ads", "/guides/engage/ads"],
  ["/reference/ads/ads-list-connections", "/guides/engage/ads"],
  [
    "/reference/ads/ads-list-insights",
    "/reference/ads/ads-get-account-insights",
  ],
  [
    "/reference/ads/ads-post-performance",
    "/reference/ads/ads-get-post-insights",
  ],
  ["/reference/ads/ads-quote-boost", "/reference/ads/ads-boost"],
  ["/reference/ads/ads-reachable-accounts", "/reference/ads/ads-list-accounts"],
  [
    "/reference/ads/ads-remove-account",
    "/reference/ads/ads-disconnect-account",
  ],
  ["/reference/ads/ads-set-spending", "/reference/ads/ads-allow-spending"],
  ["/reference/ads/ads-status", "/reference/ads/ads-list-networks"],
  ["/reference/analytics/analytics-best-times", "/guides/engage/analytics"],
  ["/reference/analytics/analytics-channel", "/guides/engage/analytics"],
  ["/reference/analytics/analytics-post", "/guides/engage/analytics"],
  ["/reference/analytics/analytics-summary", "/guides/engage/analytics"],
  ["/reference/api-keys/api-keys-create", "/guides/workspace"],
  ["/reference/api-keys/api-keys-list", "/guides/workspace"],
  ["/reference/api-keys/api-keys-revoke", "/guides/workspace"],
  [
    "/reference/approvals/approvals-approve",
    "/reference/approvals/approvals-get",
  ],
  [
    "/reference/approvals/approvals-comment",
    "/reference/approvals/approvals-get",
  ],
  [
    "/reference/approvals/approvals-create-link",
    "/reference/approvals/approvals-get",
  ],
  ["/reference/approvals/approvals-list", "/reference/approvals/approvals-get"],
  [
    "/reference/approvals/approvals-list-links",
    "/reference/approvals/approvals-get",
  ],
  [
    "/reference/approvals/approvals-request-changes",
    "/reference/approvals/approvals-get",
  ],
  [
    "/reference/approvals/approvals-resolve",
    "/reference/approvals/approvals-get",
  ],
  [
    "/reference/approvals/approvals-revoke-link",
    "/reference/approvals/approvals-get",
  ],
  [
    "/reference/approvals/approvals-settings",
    "/reference/approvals/approvals-get",
  ],
  [
    "/reference/approvals/approvals-update-settings",
    "/reference/approvals/approvals-get",
  ],
  ["/reference/articles/articles-create", "/guides/channels/websites"],
  ["/reference/articles/articles-delete", "/guides/channels/websites"],
  ["/reference/articles/articles-get", "/guides/channels/websites"],
  ["/reference/articles/articles-list", "/guides/channels/websites"],
  ["/reference/articles/articles-retry", "/guides/channels/websites"],
  ["/reference/articles/articles-schedule", "/guides/channels/websites"],
  ["/reference/articles/articles-unpublish", "/guides/channels/websites"],
  ["/reference/articles/articles-unschedule", "/guides/channels/websites"],
  ["/reference/articles/articles-update", "/guides/channels/websites"],
  ["/reference/articles/articles-update-on-site", "/guides/channels/websites"],
  ["/reference/assistant/assistant-generate-image", "/guides/posts/assistant"],
  ["/reference/assistant/assistant-image-provider", "/guides/posts/assistant"],
  [
    "/reference/assistant/assistant-remove-image-provider",
    "/guides/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-remove-text-provider",
    "/guides/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-set-image-provider",
    "/guides/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-set-text-provider",
    "/guides/posts/assistant",
  ],
  ["/reference/assistant/assistant-status", "/guides/posts/assistant"],
  ["/reference/assistant/assistant-suggest", "/guides/posts/assistant"],
  [
    "/reference/assistant/assistant-test-text-provider",
    "/guides/posts/assistant",
  ],
  ["/reference/assistant/assistant-text-provider", "/guides/posts/assistant"],
  ["/reference/automations/automations-comment-rules-create", "/guides/posts"],
  ["/reference/automations/automations-comment-rules-delete", "/guides/posts"],
  ["/reference/automations/automations-comment-rules-get", "/guides/posts"],
  ["/reference/automations/automations-comment-rules-list", "/guides/posts"],
  ["/reference/automations/automations-comment-rules-update", "/guides/posts"],
  ["/reference/automations/automations-feeds-create", "/guides/posts"],
  ["/reference/automations/automations-feeds-delete", "/guides/posts"],
  ["/reference/automations/automations-feeds-get", "/guides/posts"],
  ["/reference/automations/automations-feeds-items", "/guides/posts"],
  ["/reference/automations/automations-feeds-list", "/guides/posts"],
  ["/reference/automations/automations-feeds-preview", "/guides/posts"],
  ["/reference/automations/automations-feeds-update", "/guides/posts"],
  ["/reference/automations/automations-follow-ups-approve", "/guides/posts"],
  ["/reference/automations/automations-follow-ups-create", "/guides/posts"],
  ["/reference/automations/automations-follow-ups-delete", "/guides/posts"],
  ["/reference/automations/automations-follow-ups-get", "/guides/posts"],
  ["/reference/automations/automations-follow-ups-list", "/guides/posts"],
  ["/reference/automations/automations-follow-ups-update", "/guides/posts"],
  ["/reference/automations/automations-queues-delete", "/guides/posts"],
  [
    "/reference/automations/automations-queues-reshuffle",
    "/reference/queues/queues-reshuffle",
  ],
  ["/reference/automations/automations-queues-slots", "/guides/posts"],
  ["/reference/automations/automations-queues-update", "/guides/posts"],
  [
    "/reference/automations/automations-recycling-create",
    "/reference/recycling/recycling-create",
  ],
  [
    "/reference/automations/automations-recycling-delete",
    "/reference/recycling/recycling-stop",
  ],
  [
    "/reference/automations/automations-recycling-get",
    "/reference/recycling/recycling-get",
  ],
  [
    "/reference/automations/automations-recycling-list",
    "/reference/recycling/recycling-list",
  ],
  [
    "/reference/automations/automations-recycling-resume",
    "/reference/recycling/recycling-resume",
  ],
  [
    "/reference/automations/automations-recycling-update",
    "/reference/recycling/recycling-update",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-account",
    "/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-credit-problems",
    "/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-detach",
    "/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-merge",
    "/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-require-payment-method",
    "/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-settle-credit-problem",
    "/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-shared-channels",
    "/self-hosting/staff",
  ],
  [
    "/reference/billing-actions/billing-actions-accept-transfer",
    "/guides/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-cancel",
    "/guides/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-offer-transfer",
    "/guides/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-order",
    "/guides/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-reduce",
    "/guides/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-set-ceiling",
    "/guides/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-set-x-reads",
    "/guides/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-withdraw",
    "/guides/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-withdraw-transfer",
    "/guides/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-withdrawal",
    "/guides/workspace/billing",
  ],
  ["/reference/billing/billing-get", "/guides/workspace/billing"],
  ["/reference/billing/billing-standing", "/guides/workspace/billing"],
  ["/reference/browser-analytics/browser-analytics-set-consent", "/developers"],
  [
    "/reference/capabilities/capabilities-channel",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/capabilities/capabilities-platforms",
    "/reference/social-accounts/social-accounts-list",
  ],
  ["/reference/captcha/captcha-get", "/developers"],
  [
    "/reference/channel-defaults/channel-defaults-clear",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channel-defaults/channel-defaults-get",
    "/reference/social-accounts/social-accounts-get",
  ],
  [
    "/reference/channel-defaults/channel-defaults-set",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channel-o-auth/channel-o-auth-bluesky-client-metadata",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channel-o-auth/channel-o-auth-bluesky-jwks",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channel-sets/channel-sets-create",
    "/reference/social-account-sets/social-account-sets-create",
  ],
  [
    "/reference/channel-sets/channel-sets-delete",
    "/reference/social-account-sets/social-account-sets-remove",
  ],
  [
    "/reference/channel-sets/channel-sets-list",
    "/reference/social-account-sets/social-account-sets-list",
  ],
  [
    "/reference/channel-sets/channel-sets-update",
    "/reference/social-account-sets/social-account-sets-replace",
  ],
  [
    "/reference/channels/channels-capabilities-get",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-capabilities-platforms",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-choose-accounts",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-complete-connect",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-complete-site-sign-in",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-connect",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-connect-chat",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-connect-site",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-connect-site-with-key",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-default-options-clear",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-default-options-get",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-default-options-set",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-disable",
    "/reference/social-accounts/social-accounts-disable",
  ],
  [
    "/reference/channels/channels-disconnect",
    "/reference/social-accounts/social-accounts-disconnect",
  ],
  [
    "/reference/channels/channels-enable",
    "/reference/social-accounts/social-accounts-enable",
  ],
  [
    "/reference/channels/channels-find",
    "/reference/social-accounts/social-accounts-get",
  ],
  [
    "/reference/channels/channels-list",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-platforms",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-reconnect",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-sets-create",
    "/reference/social-account-sets/social-account-sets-create",
  ],
  [
    "/reference/channels/channels-sets-delete",
    "/reference/social-account-sets/social-account-sets-remove",
  ],
  [
    "/reference/channels/channels-sets-list",
    "/reference/social-account-sets/social-account-sets-list",
  ],
  [
    "/reference/channels/channels-sets-update",
    "/reference/social-account-sets/social-account-sets-replace",
  ],
  [
    "/reference/channels/channels-start-site-sign-in",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/channels/channels-tiktok-creator-get",
    "/reference/lookups/lookups-tiktok-creator",
  ],
  [
    "/reference/channels/channels-update",
    "/reference/social-accounts/social-accounts-rename",
  ],
  ["/reference/client-errors/report-client-error", "/developers"],
  ["/reference/connected-apps/connected-apps-list", "/guides/workspace"],
  ["/reference/connected-apps/connected-apps-revoke", "/guides/workspace"],
  [
    "/reference/contract-requests-desk/contract-requests-desk-apply",
    "/self-hosting/staff",
  ],
  [
    "/reference/contract-requests-desk/contract-requests-desk-close",
    "/self-hosting/staff",
  ],
  [
    "/reference/contract-requests-desk/contract-requests-desk-list",
    "/self-hosting/staff",
  ],
  [
    "/reference/contract-requests/contract-requests-confirm",
    "/guides/workspace/account",
  ],
  [
    "/reference/contract-requests/contract-requests-functions",
    "/guides/workspace/account",
  ],
  [
    "/reference/contract-requests/contract-requests-preview",
    "/guides/workspace/account",
  ],
  [
    "/reference/contract-requests/contract-requests-send",
    "/guides/workspace/account",
  ],
  ["/reference/credential/credential-get", "/developers"],
  [
    "/reference/data-deletion/data-deletion-deauthorize",
    "/guides/workspace/account",
  ],
  [
    "/reference/data-deletion/data-deletion-request",
    "/guides/workspace/account",
  ],
  [
    "/reference/data-deletion/data-deletion-status",
    "/guides/workspace/account",
  ],
  ["/reference/feeds/feeds-create", "/guides/posts"],
  ["/reference/feeds/feeds-delete", "/guides/posts"],
  ["/reference/feeds/feeds-get", "/guides/posts"],
  ["/reference/feeds/feeds-items", "/guides/posts"],
  ["/reference/feeds/feeds-list", "/guides/posts"],
  ["/reference/feeds/feeds-preview", "/guides/posts"],
  ["/reference/feeds/feeds-update", "/guides/posts"],
  ["/reference/follow-ups/follow-ups-approve", "/guides/engage/inbox"],
  ["/reference/follow-ups/follow-ups-create", "/guides/engage/inbox"],
  ["/reference/follow-ups/follow-ups-delete", "/guides/engage/inbox"],
  ["/reference/follow-ups/follow-ups-get", "/guides/engage/inbox"],
  ["/reference/follow-ups/follow-ups-list", "/guides/engage/inbox"],
  ["/reference/follow-ups/follow-ups-update", "/guides/engage/inbox"],
  [
    "/reference/hosted-connect/hosted-connect-choose",
    "/reference/connect-links/connect-links-list",
  ],
  [
    "/reference/hosted-connect/hosted-connect-complete",
    "/reference/connect-links/connect-links-list",
  ],
  [
    "/reference/hosted-connect/hosted-connect-open",
    "/reference/connect-links/connect-links-list",
  ],
  [
    "/reference/hosted-connect/hosted-connect-start",
    "/reference/connect-links/connect-links-list",
  ],
  [
    "/reference/inbox-messages/inbox-messages-confirm-message",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-confirm-private-reply",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-get-conversation",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-get-message-settings",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-get-private-reply",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-list-conversations",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-send-message",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-send-private-reply",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-set-channel-messages",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-set-conversation-read",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-set-message-application",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-get-review-thread",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-list-review-threads",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-reply-to-review",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-set-review-answered",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-withdraw-review-reply",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-create-comment-rule",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-delete-comment-rule",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-get-comment-rule",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-list-comment-rules",
    "/guides/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-update-comment-rule",
    "/guides/engage/inbox",
  ],
  ["/reference/inbox/inbox-comments-confirm-reply", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-comments-get-abilities", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-comments-get-thread", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-comments-list-threads", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-comments-moderate", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-comments-reply", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-comments-set-answered", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-comments-withdraw-reply", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-confirm-reply", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-get-abilities", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-get-thread", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-list-threads", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-messages-confirm", "/guides/engage/inbox"],
  [
    "/reference/inbox/inbox-messages-confirm-private-reply",
    "/guides/engage/inbox",
  ],
  ["/reference/inbox/inbox-messages-get-conversation", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-messages-get-private-reply", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-messages-get-settings", "/guides/engage/inbox"],
  [
    "/reference/inbox/inbox-messages-list-conversations",
    "/guides/engage/inbox",
  ],
  ["/reference/inbox/inbox-messages-send", "/guides/engage/inbox"],
  [
    "/reference/inbox/inbox-messages-send-private-reply",
    "/guides/engage/inbox",
  ],
  ["/reference/inbox/inbox-messages-set-application", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-messages-set-channel", "/guides/engage/inbox"],
  [
    "/reference/inbox/inbox-messages-set-conversation-read",
    "/guides/engage/inbox",
  ],
  ["/reference/inbox/inbox-moderate", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-reply", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-reviews-get-thread", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-reviews-list-threads", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-reviews-reply", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-reviews-set-answered", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-reviews-withdraw-reply", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-set-answered", "/guides/engage/inbox"],
  ["/reference/inbox/inbox-withdraw-reply", "/guides/engage/inbox"],
  ["/reference/invitations/invitations-create", "/guides/workspace"],
  ["/reference/invitations/invitations-list", "/guides/workspace"],
  ["/reference/invitations/invitations-revoke", "/guides/workspace"],
  ["/reference/legal/legal-answer", "/guides/workspace/account"],
  ["/reference/legal/legal-answered", "/guides/workspace/account"],
  ["/reference/legal/legal-standing", "/guides/workspace/account"],
  [
    "/reference/media-audio/media-audio-create-voiceover",
    "/guides/posts/assistant",
  ],
  ["/reference/media-audio/media-audio-transcribe", "/guides/posts/assistant"],
  ["/reference/media/media-images-create", "/reference/media/media-list"],
  ["/reference/media/media-import-from-url", "/reference/media/media-list"],
  ["/reference/media/media-slideshows-create", "/reference/media/media-list"],
  [
    "/reference/media/media-slideshows-create-from-edit",
    "/reference/media/media-list",
  ],
  ["/reference/media/media-slideshows-get", "/reference/media/media-list"],
  ["/reference/media/media-slideshows-list", "/reference/media/media-list"],
  [
    "/reference/media/media-transcriptions-create",
    "/reference/media/media-list",
  ],
  ["/reference/media/media-usage", "/reference/media/media-list"],
  ["/reference/media/media-videos-create", "/reference/media/media-list"],
  ["/reference/media/media-videos-get", "/reference/media/media-list"],
  ["/reference/media/media-videos-list", "/reference/media/media-list"],
  ["/reference/media/media-voiceovers-create", "/reference/media/media-list"],
  ["/reference/members/members-list", "/reference/workspace/workspace-members"],
  ["/reference/notices/notices-list", "/guides/workspace/notifications"],
  [
    "/reference/notices/notices-mark-all-read",
    "/guides/workspace/notifications",
  ],
  ["/reference/notices/notices-mark-read", "/guides/workspace/notifications"],
  ["/reference/notices/notices-unread", "/guides/workspace/notifications"],
  [
    "/reference/notification-preferences/notification-preferences-get",
    "/guides/workspace/notifications",
  ],
  [
    "/reference/notification-preferences/notification-preferences-update",
    "/guides/workspace/notifications",
  ],
  ["/reference/overview/overview-agenda", "/developers"],
  ["/reference/overview/overview-get", "/developers"],
  ["/reference/overview/overview-report", "/developers"],
  ["/reference/overview/overview-report-export", "/developers"],
  ["/reference/partner-account/partner-account-close", "/developers"],
  ["/reference/partner-account/partner-account-create-key", "/developers"],
  ["/reference/partner-account/partner-account-get", "/developers"],
  ["/reference/partner-account/partner-account-list-keys", "/developers"],
  ["/reference/partner-account/partner-account-list-workspaces", "/developers"],
  ["/reference/partner-account/partner-account-open", "/developers"],
  ["/reference/partner-account/partner-account-overview", "/developers"],
  ["/reference/partner-account/partner-account-revoke-key", "/developers"],
  ["/reference/partner-account/partner-account-update", "/developers"],
  ["/reference/partner-usage/partner-usage-get", "/guides/workspace/billing"],
  ["/reference/partner/partner-account", "/developers"],
  ["/reference/partner/partner-account-close", "/developers"],
  ["/reference/partner/partner-account-create-key", "/developers"],
  ["/reference/partner/partner-account-get", "/developers"],
  ["/reference/partner/partner-account-list-keys", "/developers"],
  ["/reference/partner/partner-account-list-workspaces", "/developers"],
  ["/reference/partner/partner-account-open", "/developers"],
  ["/reference/partner/partner-account-overview", "/developers"],
  ["/reference/partner/partner-account-revoke-key", "/developers"],
  ["/reference/partner/partner-account-update", "/developers"],
  ["/reference/partner/partner-create-workspace", "/developers"],
  ["/reference/partner/partner-customer-usage-get", "/developers"],
  ["/reference/partner/partner-delete-workspace", "/developers"],
  ["/reference/partner/partner-get", "/developers"],
  ["/reference/partner/partner-get-workspace", "/developers"],
  ["/reference/partner/partner-list-workspaces", "/developers"],
  ["/reference/partner/partner-move-channel", "/developers"],
  ["/reference/partner/partner-overview", "/developers"],
  ["/reference/partner/partner-update-workspace", "/developers"],
  ["/reference/posts/posts-attempts", "/reference/posts/posts-list"],
  ["/reference/posts/posts-bulk", "/reference/posts/posts-list"],
  ["/reference/posts/posts-changes", "/reference/posts/posts-list"],
  ["/reference/posts/posts-confirm", "/reference/posts/posts-confirm-target"],
  ["/reference/posts/posts-discard", "/reference/posts/posts-list"],
  ["/reference/posts/posts-drafts", "/reference/posts/posts-list"],
  ["/reference/posts/posts-drafts-delete", "/reference/posts/posts-list"],
  ["/reference/posts/posts-drafts-list", "/reference/posts/posts-list"],
  ["/reference/posts/posts-duplicate", "/reference/posts/posts-list"],
  ["/reference/posts/posts-edit-target", "/reference/posts/posts-edit-live"],
  ["/reference/posts/posts-enqueue", "/reference/posts/posts-list"],
  ["/reference/posts/posts-import", "/reference/posts/posts-list"],
  ["/reference/posts/posts-leave-out-rest", "/reference/posts/posts-list"],
  ["/reference/posts/posts-outcome", "/reference/posts/posts-list"],
  [
    "/reference/posts/posts-remove-target",
    "/reference/posts/posts-drop-target",
  ],
  ["/reference/posts/posts-repost", "/reference/posts/posts-list"],
  ["/reference/posts/posts-reschedule", "/reference/posts/posts-schedule"],
  ["/reference/posts/posts-search", "/reference/posts/posts-list"],
  [
    "/reference/posts/posts-signatures-delete",
    "/reference/signatures/signatures-remove",
  ],
  [
    "/reference/posts/posts-signatures-update",
    "/reference/signatures/signatures-replace",
  ],
  ["/reference/posts/posts-tags-delete", "/reference/tags/tags-remove"],
  ["/reference/posts/posts-tags-update", "/reference/tags/tags-replace"],
  [
    "/reference/posts/posts-unpublish-target",
    "/reference/posts/posts-unpublish",
  ],
  ["/reference/posts/posts-update", "/reference/posts/posts-edit"],
  ["/reference/posts/posts-validate", "/reference/posts/posts-list"],
  ["/reference/queues/queues-delete", "/reference/queues/queues-remove"],
  ["/reference/queues/queues-slots", "/reference/queues/queues-preview"],
  ["/reference/queues/queues-update", "/reference/queues/queues-replace"],
  [
    "/reference/recycling/recycling-delete",
    "/reference/recycling/recycling-stop",
  ],
  ["/reference/review-link/review-link-approve", "/guides/posts/review"],
  ["/reference/review-link/review-link-comment", "/guides/posts/review"],
  ["/reference/review-link/review-link-open", "/guides/posts/review"],
  [
    "/reference/review-link/review-link-request-changes",
    "/guides/posts/review",
  ],
  ["/reference/review/review-approve", "/reference/posts/posts-approve"],
  [
    "/reference/review/review-comment",
    "/reference/pending-approvals/pending-approvals-list",
  ],
  [
    "/reference/review/review-create-link",
    "/reference/pending-approvals/pending-approvals-list",
  ],
  [
    "/reference/review/review-links",
    "/reference/pending-approvals/pending-approvals-list",
  ],
  [
    "/reference/review/review-pending",
    "/reference/pending-approvals/pending-approvals-list",
  ],
  ["/reference/review/review-request-changes", "/reference/posts/posts-reject"],
  [
    "/reference/review/review-resolve",
    "/reference/pending-approvals/pending-approvals-list",
  ],
  [
    "/reference/review/review-revoke-link",
    "/reference/pending-approvals/pending-approvals-list",
  ],
  ["/reference/review/review-settings", "/reference/approvals/approvals-get"],
  [
    "/reference/review/review-thread",
    "/reference/pending-approvals/pending-approvals-list",
  ],
  [
    "/reference/review/review-update-settings",
    "/reference/pending-approvals/pending-approvals-list",
  ],
  ["/reference/session/session-me", "/developers"],
  ["/reference/short-links/short-links-get", "/reference/links/links-get"],
  ["/reference/short-links/short-links-list", "/reference/links/links-list"],
  [
    "/reference/short-links/short-links-set-default",
    "/reference/links/links-set-default",
  ],
  [
    "/reference/short-links/short-links-status",
    "/reference/links/links-status",
  ],
  [
    "/reference/signatures/signatures-delete",
    "/reference/signatures/signatures-remove",
  ],
  [
    "/reference/signatures/signatures-update",
    "/reference/signatures/signatures-replace",
  ],
  ["/reference/slideshows/slideshows-create", "/guides/posts/assistant"],
  [
    "/reference/slideshows/slideshows-create-from-edit",
    "/guides/posts/assistant",
  ],
  ["/reference/slideshows/slideshows-get", "/guides/posts/assistant"],
  ["/reference/slideshows/slideshows-list", "/guides/posts/assistant"],
  ["/reference/staff/staff-audit", "/self-hosting/staff"],
  ["/reference/staff/staff-ban", "/self-hosting/staff"],
  ["/reference/staff/staff-disable-short-link", "/self-hosting/staff"],
  [
    "/reference/staff/staff-disable-workspace-short-links",
    "/self-hosting/staff",
  ],
  ["/reference/staff/staff-enable-short-link", "/self-hosting/staff"],
  ["/reference/staff/staff-grant-partner", "/self-hosting/staff"],
  ["/reference/staff/staff-impersonate", "/self-hosting/staff"],
  ["/reference/staff/staff-partner", "/self-hosting/staff"],
  ["/reference/staff/staff-resend-verification", "/self-hosting/staff"],
  ["/reference/staff/staff-reset-two-step", "/self-hosting/staff"],
  ["/reference/staff/staff-revoke-sessions", "/self-hosting/staff"],
  ["/reference/staff/staff-session", "/self-hosting/staff"],
  ["/reference/staff/staff-set-workspace-request-limit", "/self-hosting/staff"],
  ["/reference/staff/staff-short-link", "/self-hosting/staff"],
  ["/reference/staff/staff-system", "/self-hosting/staff"],
  ["/reference/staff/staff-unban", "/self-hosting/staff"],
  ["/reference/staff/staff-user", "/self-hosting/staff"],
  ["/reference/staff/staff-users", "/self-hosting/staff"],
  ["/reference/staff/staff-workspace", "/self-hosting/staff"],
  ["/reference/staff/staff-workspace-request-limit", "/self-hosting/staff"],
  ["/reference/staff/staff-workspace-short-links", "/self-hosting/staff"],
  ["/reference/staff/staff-workspaces", "/self-hosting/staff"],
  ["/reference/system/changelog", "/developers"],
  ["/reference/system/health", "/developers"],
  ["/reference/system/ready", "/developers"],
  ["/reference/system/system-changelog", "/developers"],
  ["/reference/system/system-health", "/developers"],
  ["/reference/system/system-ready", "/developers"],
  ["/reference/tags/tags-delete", "/reference/tags/tags-remove"],
  ["/reference/tags/tags-update", "/reference/tags/tags-replace"],
  [
    "/reference/tiktok/tiktok-creator",
    "/reference/lookups/lookups-tiktok-creator",
  ],
  ["/reference/usage/usage-partner", "/reference/usage/usage-get"],
  [
    "/reference/video-generations/video-generations-create",
    "/guides/posts/assistant",
  ],
  [
    "/reference/video-generations/video-generations-get",
    "/guides/posts/assistant",
  ],
  [
    "/reference/video-generations/video-generations-list",
    "/guides/posts/assistant",
  ],
  ["/reference/webhooks/webhooks-list-deliveries", "/developers/webhooks"],
  ["/reference/webhooks/webhooks-redeliver", "/developers/webhooks"],
  ["/reference/webhooks/webhooks-redeliver-many", "/developers/webhooks"],
  ["/reference/webhooks/webhooks-search-deliveries", "/developers/webhooks"],
  [
    "/reference/webhooks/webhooks-send-test",
    "/reference/webhooks/webhooks-test",
  ],
  [
    "/reference/workspace/workspace-activity-list",
    "/reference/workspace/workspace-get",
  ],
  [
    "/reference/workspace/workspace-api-keys-create",
    "/reference/workspace/workspace-get",
  ],
  [
    "/reference/workspace/workspace-api-keys-list",
    "/reference/workspace/workspace-get",
  ],
  [
    "/reference/workspace/workspace-api-keys-revoke",
    "/reference/workspace/workspace-get",
  ],
  [
    "/reference/workspace/workspace-billing-get",
    "/reference/workspace/workspace-get",
  ],
  [
    "/reference/workspace/workspace-billing-standing",
    "/reference/workspace/workspace-get",
  ],
  [
    "/reference/workspace/workspace-invitations-create",
    "/reference/workspace/workspace-get",
  ],
  [
    "/reference/workspace/workspace-invitations-list",
    "/reference/workspace/workspace-get",
  ],
  [
    "/reference/workspace/workspace-invitations-revoke",
    "/reference/workspace/workspace-get",
  ],
  [
    "/reference/workspace/workspace-members-list",
    "/reference/workspace/workspace-members",
  ],
  [
    "/reference/workspace/workspace-security-get",
    "/reference/workspace/workspace-get",
  ],
  [
    "/reference/workspace/workspace-usage-partner",
    "/reference/workspace/workspace-get",
  ],
  ["/reference/workspaces/workspaces-delete", "/guides/workspace"],
  ["/reference/workspaces/workspaces-secure", "/guides/workspace"],
  ["/reference/workspaces/workspaces-security", "/guides/workspace"],
];

/** Every redirect the docs serve, in both languages. */
export const redirects = [...movedPages, ...formerReferencePages].flatMap(
  ([from, to]) => [
    { from, to },
    { from: `/fr${from}`, to: to.startsWith("/") ? `/fr${to}` : to },
  ]
);
