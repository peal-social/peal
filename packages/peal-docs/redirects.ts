// The addresses that moved, old then new, in both languages; the browser
// keeps the #anchor. Every one is an exact redirect: Blume writes a page for
// each, which the static docs image (nginx) serves as it is, where a pattern
// would need a host that reads _redirects. scripts/redirects.test.ts checks
// that no source is a live page and that every target is one.
//
// All redirect chains are flattened so every old address lands on its final
// canonical page in a single hop.

// The pages' addresses before the five-section IA (old, new), so links already
// out there still land, in both languages; the browser keeps the #anchor.
export const movedPages: [string, string][] = [
  ["/channels", "/pealcreative/channels"],
  ["/limits", "/pealapi/conventions#rate-limits"],
  ["/scheduling", "/pealcreative/posts"],
  ["/organise", "/pealcreative/posts/organise"],
  ["/review", "/pealcreative/posts/review"],
  ["/media", "/pealcreative/media"],
  ["/notifications", "/pealcreative/workspace/notifications"],
  ["/inbox", "/pealcreative/engage/inbox"],
  ["/analytics", "/pealcreative/engage/analytics"],
  ["/ads", "/pealcreative/engage/ads"],
  ["/settings", "/pealcreative/workspace"],
  ["/billing", "/pealcreative/workspace/billing"],
  ["/api-overview", "/pealapi"],
  ["/api-conventions", "/pealapi/conventions"],
  ["/posting-api", "/pealapi/posting"],
  ["/sdks", "/pealapi/sdks"],
  ["/webhooks", "/pealapi/webhooks"],
  ["/cli", "/pealapi/cli"],
  ["/mcp", "/pealapi/mcp"],
  ["/developers/webhooks/events/channels", "/pealapi/webhooks/events"],
  ["/agents", "/pealapi/mcp#agent-safety"],
  ["/embedding", "/pealapi/embedding"],
  ["/environment-variables", "/pealapi/self-hosting/environment-variables"],
  ["/staff", "/pealapi/self-hosting/staff"],
  [
    "/deployment",
    "https://github.com/peal-social/peal/blob/main/packages/peal-stacks/DEPLOYMENT.md",
  ],
  ["/api-quickstart", "/pealapi/quickstart"],
  ["/guides", "/pealcreative"],
  ["/guides/agent", "/pealcreative/agent"],
  ["/guides/channels", "/pealcreative/channels"],
  ["/guides/channels/websites", "/pealcreative/channels/websites"],
  ["/guides/engage/ads", "/pealcreative/engage/ads"],
  ["/guides/engage/analytics", "/pealcreative/engage/analytics"],
  ["/guides/engage/boosts", "/pealcreative/engage/boosts"],
  ["/guides/engage/inbox", "/pealcreative/engage/inbox"],
  ["/guides/media", "/pealcreative/media"],
  ["/guides/posts", "/pealcreative/posts"],
  ["/guides/posts/assistant", "/pealcreative/posts/assistant"],
  ["/guides/posts/drafts", "/pealcreative/posts/schedule"],
  ["/guides/posts/organise", "/pealcreative/posts/organise"],
  ["/guides/posts/published", "/pealcreative/posts/published"],
  ["/guides/posts/queues", "/pealcreative/posts/queues"],
  ["/guides/posts/review", "/pealcreative/posts/review"],
  ["/guides/posts/schedule", "/pealcreative/posts/schedule"],
  ["/guides/workspace", "/pealcreative/workspace"],
  ["/guides/workspace/account", "/pealcreative/workspace/account"],
  ["/guides/workspace/billing", "/pealcreative/workspace/billing"],
  ["/guides/workspace/notifications", "/pealcreative/workspace/notifications"],
  ["/platforms", "/pealcreative/channels/platforms"],
  ["/platforms/bluesky", "/pealcreative/channels/platforms/bluesky"],
  ["/platforms/devto", "/pealcreative/channels/platforms/devto"],
  ["/platforms/discord", "/pealcreative/channels/platforms/discord"],
  ["/platforms/facebook", "/pealcreative/channels/platforms/facebook"],
  [
    "/platforms/google-business",
    "/pealcreative/channels/platforms/google-business",
  ],
  ["/platforms/hashnode", "/pealcreative/channels/platforms/hashnode"],
  ["/platforms/instagram", "/pealcreative/channels/platforms/instagram"],
  ["/platforms/linkedin", "/pealcreative/channels/platforms/linkedin"],
  ["/platforms/mastodon", "/pealcreative/channels/platforms/mastodon"],
  ["/platforms/pinterest", "/pealcreative/channels/platforms/pinterest"],
  ["/platforms/slack", "/pealcreative/channels/platforms/slack"],
  ["/platforms/snapchat", "/pealcreative/channels/platforms/snapchat"],
  ["/platforms/telegram", "/pealcreative/channels/platforms/telegram"],
  ["/platforms/threads", "/pealcreative/channels/platforms/threads"],
  ["/platforms/tiktok", "/pealcreative/channels/platforms/tiktok"],
  ["/platforms/wordpress", "/pealcreative/channels/platforms/wordpress"],
  [
    "/platforms/wordpress-com",
    "/pealcreative/channels/platforms/wordpress-com",
  ],
  ["/platforms/x", "/pealcreative/channels/platforms/x"],
  ["/platforms/youtube", "/pealcreative/channels/platforms/youtube"],
  ["/developers", "/pealapi"],
  ["/developers/sdks", "/pealapi/sdks"],
  ["/developers/conventions", "/pealapi/conventions"],
  ["/developers/conventions/errors", "/pealapi/conventions/errors"],
  ["/developers/conventions/idempotency", "/pealapi/conventions/idempotency"],
  ["/developers/conventions/ids", "/pealapi/conventions#ids-and-dates"],
  ["/developers/conventions/paging", "/pealapi/conventions#paging"],
  ["/developers/conventions/rate-limits", "/pealapi/conventions#rate-limits"],
  ["/developers/conventions/versioning", "/pealapi/conventions#versioning"],
  ["/developers/conventions/discovery", "/pealapi/conventions#discovery"],
  ["/developers/posting", "/pealapi/posting"],
  ["/developers/posting/list", "/pealapi/posting#list"],
  ["/developers/posting/bulk", "/pealapi/posting#bulk-import"],
  ["/developers/posting/published", "/pealapi/posting#published"],
  ["/developers/posting/queues", "/pealapi/posting/queues"],
  ["/developers/ads", "/pealapi/ads"],
  ["/developers/automations", "/pealapi/automations"],
  ["/developers/embedding", "/pealapi/embedding"],
  ["/developers/embedding/operate", "/pealapi/embedding#operate"],
  ["/developers/cli", "/pealapi/cli"],
  ["/developers/cli/posts", "/pealapi/cli#cli-publishing"],
  ["/developers/cli/workspace", "/pealapi/cli#cli-groups"],
  ["/developers/mcp", "/pealapi/mcp"],
  ["/developers/mcp/tools", "/pealapi/mcp#mcp-profiles"],
  ["/developers/agents", "/pealapi/mcp#agent-safety"],
  ["/developers/n8n", "/pealapi/automations#n8n"],
  ["/developers/webhooks", "/pealapi/webhooks"],
  ["/developers/webhooks/requests", "/pealapi/webhooks#verify"],
  ["/developers/webhooks/delivery", "/pealapi/webhooks#delivery"],
  ["/developers/webhooks/events", "/pealapi/webhooks/events"],
  ["/developers/webhooks/events/posts", "/pealapi/webhooks/events"],
  ["/developers/webhooks/events/social-accounts", "/pealapi/webhooks/events"],
  ["/developers/webhooks/events/media-comments", "/pealapi/webhooks/events"],
  ["/developers/webhooks/events/boosts", "/pealapi/webhooks/events"],
  ["/developers/webhooks/events/articles", "/pealapi/webhooks/events"],
  ["/self-hosting", "/pealapi/self-hosting"],
  ["/self-hosting/ads", "/pealapi/self-hosting/ads"],
  ["/self-hosting/assistant", "/pealapi/self-hosting/assistant"],
  ["/self-hosting/database", "/pealapi/self-hosting/database"],
  ["/self-hosting/email", "/pealapi/self-hosting/email"],
  [
    "/self-hosting/environment-variables",
    "/pealapi/self-hosting/environment-variables",
  ],
  ["/self-hosting/monitoring", "/pealapi/self-hosting/monitoring"],
  ["/self-hosting/options", "/pealapi/self-hosting/options"],
  ["/self-hosting/platforms", "/pealapi/self-hosting/platforms"],
  ["/self-hosting/privacy", "/pealapi/self-hosting/privacy"],
  ["/self-hosting/single-sign-on", "/pealapi/self-hosting/single-sign-on"],
  ["/self-hosting/staff", "/pealapi/self-hosting/staff"],
  ["/self-hosting/storage", "/pealapi/self-hosting/storage"],
];

/**
 * The former API's reference pages (the server before the migration to
 * Alchemy, and the names it had before 2026-11-24), each sent directly to the
 * operation of the public API that does the same, else to its group's
 * list, else, for what the public API does not cover, to the canonical
 * PealCreative or PealAPI guide that describes it. An address the new
 * reference serves again is left out: a redirect may not hide a page.
 */
export const formerReferencePages: [string, string][] = [
  ["/reference/account/account-closure", "/pealcreative/workspace/account"],
  ["/reference/account/account-delete", "/pealcreative/workspace/account"],
  ["/reference/account/account-export", "/pealcreative/workspace/account"],
  ["/reference/account/account-two-step", "/pealcreative/workspace/account"],
  [
    "/reference/activity/activity-list",
    "/reference/audit-logs/audit-logs-list",
  ],
  ["/reference/ads/ads-audit-trail", "/pealcreative/engage/ads"],
  ["/reference/ads/ads-complete-connect", "/pealcreative/engage/ads"],
  ["/reference/ads/ads-connect", "/pealcreative/engage/ads"],
  ["/reference/ads/ads-connect-accounts", "/pealcreative/engage/ads"],
  ["/reference/ads/ads-create-boost", "/reference/ads/ads-boost"],
  ["/reference/ads/ads-disconnect", "/reference/ads/ads-disconnect-account"],
  ["/reference/ads/ads-list-connections", "/pealcreative/engage/ads"],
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
  [
    "/reference/analytics/analytics-best-times",
    "/pealcreative/engage/analytics",
  ],
  ["/reference/analytics/analytics-channel", "/pealcreative/engage/analytics"],
  ["/reference/analytics/analytics-post", "/pealcreative/engage/analytics"],
  ["/reference/analytics/analytics-summary", "/pealcreative/engage/analytics"],
  ["/reference/api-keys/api-keys-create", "/pealcreative/workspace"],
  ["/reference/api-keys/api-keys-list", "/pealcreative/workspace"],
  ["/reference/api-keys/api-keys-revoke", "/pealcreative/workspace"],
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
  ["/reference/articles/articles-create", "/pealcreative/channels/websites"],
  ["/reference/articles/articles-delete", "/pealcreative/channels/websites"],
  ["/reference/articles/articles-get", "/pealcreative/channels/websites"],
  ["/reference/articles/articles-list", "/pealcreative/channels/websites"],
  ["/reference/articles/articles-retry", "/pealcreative/channels/websites"],
  ["/reference/articles/articles-schedule", "/pealcreative/channels/websites"],
  ["/reference/articles/articles-unpublish", "/pealcreative/channels/websites"],
  [
    "/reference/articles/articles-unschedule",
    "/pealcreative/channels/websites",
  ],
  ["/reference/articles/articles-update", "/pealcreative/channels/websites"],
  [
    "/reference/articles/articles-update-on-site",
    "/pealcreative/channels/websites",
  ],
  [
    "/reference/assistant/assistant-generate-image",
    "/pealcreative/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-image-provider",
    "/pealcreative/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-remove-image-provider",
    "/pealcreative/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-remove-text-provider",
    "/pealcreative/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-set-image-provider",
    "/pealcreative/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-set-text-provider",
    "/pealcreative/posts/assistant",
  ],
  ["/reference/assistant/assistant-status", "/pealcreative/posts/assistant"],
  ["/reference/assistant/assistant-suggest", "/pealcreative/posts/assistant"],
  [
    "/reference/assistant/assistant-test-text-provider",
    "/pealcreative/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-text-provider",
    "/pealcreative/posts/assistant",
  ],
  [
    "/reference/automations/automations-comment-rules-create",
    "/pealcreative/posts",
  ],
  [
    "/reference/automations/automations-comment-rules-delete",
    "/pealcreative/posts",
  ],
  [
    "/reference/automations/automations-comment-rules-get",
    "/pealcreative/posts",
  ],
  [
    "/reference/automations/automations-comment-rules-list",
    "/pealcreative/posts",
  ],
  [
    "/reference/automations/automations-comment-rules-update",
    "/pealcreative/posts",
  ],
  [
    "/reference/automations/automations-feeds-create",
    "/reference/feeds/feeds-create",
  ],
  [
    "/reference/automations/automations-feeds-delete",
    "/reference/feeds/feeds-delete",
  ],
  [
    "/reference/automations/automations-feeds-get",
    "/reference/feeds/feeds-get",
  ],
  [
    "/reference/automations/automations-feeds-items",
    "/reference/feeds/feeds-items",
  ],
  [
    "/reference/automations/automations-feeds-list",
    "/reference/feeds/feeds-list",
  ],
  [
    "/reference/automations/automations-feeds-preview",
    "/reference/feeds/feeds-preview",
  ],
  [
    "/reference/automations/automations-feeds-update",
    "/reference/feeds/feeds-update",
  ],
  [
    "/reference/automations/automations-follow-ups-approve",
    "/pealcreative/posts",
  ],
  [
    "/reference/automations/automations-follow-ups-create",
    "/pealcreative/posts",
  ],
  [
    "/reference/automations/automations-follow-ups-delete",
    "/pealcreative/posts",
  ],
  ["/reference/automations/automations-follow-ups-get", "/pealcreative/posts"],
  ["/reference/automations/automations-follow-ups-list", "/pealcreative/posts"],
  [
    "/reference/automations/automations-follow-ups-update",
    "/pealcreative/posts",
  ],
  ["/reference/automations/automations-queues-delete", "/pealcreative/posts"],
  [
    "/reference/automations/automations-queues-reshuffle",
    "/reference/queues/queues-reshuffle",
  ],
  ["/reference/automations/automations-queues-slots", "/pealcreative/posts"],
  ["/reference/automations/automations-queues-update", "/pealcreative/posts"],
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
    "/pealapi/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-credit-problems",
    "/pealapi/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-detach",
    "/pealapi/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-merge",
    "/pealapi/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-require-payment-method",
    "/pealapi/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-settle-credit-problem",
    "/pealapi/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-shared-channels",
    "/pealapi/self-hosting/staff",
  ],
  [
    "/reference/billing-actions/billing-actions-accept-transfer",
    "/pealcreative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-cancel",
    "/pealcreative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-offer-transfer",
    "/pealcreative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-order",
    "/pealcreative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-reduce",
    "/pealcreative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-set-ceiling",
    "/pealcreative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-set-x-reads",
    "/pealcreative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-withdraw",
    "/pealcreative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-withdraw-transfer",
    "/pealcreative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-withdrawal",
    "/pealcreative/workspace/billing",
  ],
  ["/reference/billing/billing-get", "/pealcreative/workspace/billing"],
  ["/reference/billing/billing-standing", "/pealcreative/workspace/billing"],
  ["/reference/browser-analytics/browser-analytics-set-consent", "/pealapi"],
  [
    "/reference/capabilities/capabilities-channel",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/capabilities/capabilities-platforms",
    "/reference/social-accounts/social-accounts-list",
  ],
  ["/reference/captcha/captcha-get", "/pealapi"],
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
  ["/reference/client-errors/report-client-error", "/pealapi"],
  ["/reference/connected-apps/connected-apps-list", "/pealcreative/workspace"],
  [
    "/reference/connected-apps/connected-apps-revoke",
    "/pealcreative/workspace",
  ],
  [
    "/reference/contract-requests-desk/contract-requests-desk-apply",
    "/pealapi/self-hosting/staff",
  ],
  [
    "/reference/contract-requests-desk/contract-requests-desk-close",
    "/pealapi/self-hosting/staff",
  ],
  [
    "/reference/contract-requests-desk/contract-requests-desk-list",
    "/pealapi/self-hosting/staff",
  ],
  [
    "/reference/contract-requests/contract-requests-confirm",
    "/pealcreative/workspace/account",
  ],
  [
    "/reference/contract-requests/contract-requests-functions",
    "/pealcreative/workspace/account",
  ],
  [
    "/reference/contract-requests/contract-requests-preview",
    "/pealcreative/workspace/account",
  ],
  [
    "/reference/contract-requests/contract-requests-send",
    "/pealcreative/workspace/account",
  ],
  ["/reference/credential/credential-get", "/pealapi"],
  [
    "/reference/data-deletion/data-deletion-deauthorize",
    "/pealcreative/workspace/account",
  ],
  [
    "/reference/data-deletion/data-deletion-request",
    "/pealcreative/workspace/account",
  ],
  [
    "/reference/data-deletion/data-deletion-status",
    "/pealcreative/workspace/account",
  ],
  ["/reference/follow-ups/follow-ups-approve", "/pealcreative/engage/inbox"],
  ["/reference/follow-ups/follow-ups-create", "/pealcreative/engage/inbox"],
  ["/reference/follow-ups/follow-ups-delete", "/pealcreative/engage/inbox"],
  ["/reference/follow-ups/follow-ups-get", "/pealcreative/engage/inbox"],
  ["/reference/follow-ups/follow-ups-list", "/pealcreative/engage/inbox"],
  ["/reference/follow-ups/follow-ups-update", "/pealcreative/engage/inbox"],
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
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-confirm-private-reply",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-get-conversation",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-get-message-settings",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-get-private-reply",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-list-conversations",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-send-message",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-send-private-reply",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-set-channel-messages",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-set-conversation-read",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-set-message-application",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-get-review-thread",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-list-review-threads",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-reply-to-review",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-set-review-answered",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-withdraw-review-reply",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-create-comment-rule",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-delete-comment-rule",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-get-comment-rule",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-list-comment-rules",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-update-comment-rule",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-comments-confirm-reply",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-comments-get-abilities",
    "/pealcreative/engage/inbox",
  ],
  ["/reference/inbox/inbox-comments-get-thread", "/pealcreative/engage/inbox"],
  [
    "/reference/inbox/inbox-comments-list-threads",
    "/pealcreative/engage/inbox",
  ],
  ["/reference/inbox/inbox-comments-moderate", "/pealcreative/engage/inbox"],
  ["/reference/inbox/inbox-comments-reply", "/pealcreative/engage/inbox"],
  [
    "/reference/inbox/inbox-comments-set-answered",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-comments-withdraw-reply",
    "/pealcreative/engage/inbox",
  ],
  ["/reference/inbox/inbox-confirm-reply", "/pealcreative/engage/inbox"],
  ["/reference/inbox/inbox-get-abilities", "/pealcreative/engage/inbox"],
  ["/reference/inbox/inbox-get-thread", "/pealcreative/engage/inbox"],
  ["/reference/inbox/inbox-list-threads", "/pealcreative/engage/inbox"],
  ["/reference/inbox/inbox-messages-confirm", "/pealcreative/engage/inbox"],
  [
    "/reference/inbox/inbox-messages-confirm-private-reply",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-messages-get-conversation",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-messages-get-private-reply",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-messages-get-settings",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-messages-list-conversations",
    "/pealcreative/engage/inbox",
  ],
  ["/reference/inbox/inbox-messages-send", "/pealcreative/engage/inbox"],
  [
    "/reference/inbox/inbox-messages-send-private-reply",
    "/pealcreative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-messages-set-application",
    "/pealcreative/engage/inbox",
  ],
  ["/reference/inbox/inbox-messages-set-channel", "/pealcreative/engage/inbox"],
  [
    "/reference/inbox/inbox-messages-set-conversation-read",
    "/pealcreative/engage/inbox",
  ],
  ["/reference/inbox/inbox-moderate", "/pealcreative/engage/inbox"],
  ["/reference/inbox/inbox-reply", "/pealcreative/engage/inbox"],
  ["/reference/inbox/inbox-reviews-get-thread", "/pealcreative/engage/inbox"],
  ["/reference/inbox/inbox-reviews-list-threads", "/pealcreative/engage/inbox"],
  ["/reference/inbox/inbox-reviews-reply", "/pealcreative/engage/inbox"],
  ["/reference/inbox/inbox-reviews-set-answered", "/pealcreative/engage/inbox"],
  [
    "/reference/inbox/inbox-reviews-withdraw-reply",
    "/pealcreative/engage/inbox",
  ],
  ["/reference/inbox/inbox-set-answered", "/pealcreative/engage/inbox"],
  ["/reference/inbox/inbox-withdraw-reply", "/pealcreative/engage/inbox"],
  ["/reference/invitations/invitations-create", "/pealcreative/workspace"],
  ["/reference/invitations/invitations-list", "/pealcreative/workspace"],
  ["/reference/invitations/invitations-revoke", "/pealcreative/workspace"],
  ["/reference/legal/legal-answer", "/pealcreative/workspace/account"],
  ["/reference/legal/legal-answered", "/pealcreative/workspace/account"],
  ["/reference/legal/legal-standing", "/pealcreative/workspace/account"],
  [
    "/reference/media-audio/media-audio-create-voiceover",
    "/pealcreative/posts/assistant",
  ],
  [
    "/reference/media-audio/media-audio-transcribe",
    "/pealcreative/posts/assistant",
  ],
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
  ["/reference/notices/notices-list", "/pealcreative/workspace/notifications"],
  [
    "/reference/notices/notices-mark-all-read",
    "/pealcreative/workspace/notifications",
  ],
  [
    "/reference/notices/notices-mark-read",
    "/pealcreative/workspace/notifications",
  ],
  [
    "/reference/notices/notices-unread",
    "/pealcreative/workspace/notifications",
  ],
  [
    "/reference/notification-preferences/notification-preferences-get",
    "/pealcreative/workspace/notifications",
  ],
  [
    "/reference/notification-preferences/notification-preferences-update",
    "/pealcreative/workspace/notifications",
  ],
  ["/reference/overview/overview-agenda", "/pealapi"],
  ["/reference/overview/overview-get", "/pealapi"],
  ["/reference/overview/overview-report", "/pealapi"],
  ["/reference/overview/overview-report-export", "/pealapi"],
  ["/reference/partner-account/partner-account-close", "/pealapi"],
  ["/reference/partner-account/partner-account-create-key", "/pealapi"],
  ["/reference/partner-account/partner-account-get", "/pealapi"],
  ["/reference/partner-account/partner-account-list-keys", "/pealapi"],
  ["/reference/partner-account/partner-account-list-workspaces", "/pealapi"],
  ["/reference/partner-account/partner-account-open", "/pealapi"],
  ["/reference/partner-account/partner-account-overview", "/pealapi"],
  ["/reference/partner-account/partner-account-revoke-key", "/pealapi"],
  ["/reference/partner-account/partner-account-update", "/pealapi"],
  [
    "/reference/partner-usage/partner-usage-get",
    "/pealcreative/workspace/billing",
  ],
  ["/reference/partner/partner-account", "/pealapi"],
  ["/reference/partner/partner-account-close", "/pealapi"],
  ["/reference/partner/partner-account-create-key", "/pealapi"],
  ["/reference/partner/partner-account-get", "/pealapi"],
  ["/reference/partner/partner-account-list-keys", "/pealapi"],
  ["/reference/partner/partner-account-list-workspaces", "/pealapi"],
  ["/reference/partner/partner-account-open", "/pealapi"],
  ["/reference/partner/partner-account-overview", "/pealapi"],
  ["/reference/partner/partner-account-revoke-key", "/pealapi"],
  ["/reference/partner/partner-account-update", "/pealapi"],
  ["/reference/partner/partner-create-workspace", "/pealapi"],
  ["/reference/partner/partner-customer-usage-get", "/pealapi"],
  ["/reference/partner/partner-delete-workspace", "/pealapi"],
  ["/reference/partner/partner-get", "/pealapi"],
  ["/reference/partner/partner-get-workspace", "/pealapi"],
  ["/reference/partner/partner-list-workspaces", "/pealapi"],
  ["/reference/partner/partner-move-channel", "/pealapi"],
  ["/reference/partner/partner-overview", "/pealapi"],
  ["/reference/partner/partner-update-workspace", "/pealapi"],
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
  ["/reference/review-link/review-link-approve", "/pealcreative/posts/review"],
  ["/reference/review-link/review-link-comment", "/pealcreative/posts/review"],
  ["/reference/review-link/review-link-open", "/pealcreative/posts/review"],
  [
    "/reference/review-link/review-link-request-changes",
    "/pealcreative/posts/review",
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
  ["/reference/session/session-me", "/pealapi"],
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
  ["/reference/slideshows/slideshows-create", "/pealcreative/posts/assistant"],
  [
    "/reference/slideshows/slideshows-create-from-edit",
    "/pealcreative/posts/assistant",
  ],
  ["/reference/slideshows/slideshows-get", "/pealcreative/posts/assistant"],
  ["/reference/slideshows/slideshows-list", "/pealcreative/posts/assistant"],
  ["/reference/staff/staff-audit", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-ban", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-disable-short-link", "/pealapi/self-hosting/staff"],
  [
    "/reference/staff/staff-disable-workspace-short-links",
    "/pealapi/self-hosting/staff",
  ],
  ["/reference/staff/staff-enable-short-link", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-grant-partner", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-impersonate", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-partner", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-resend-verification", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-reset-two-step", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-revoke-sessions", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-session", "/pealapi/self-hosting/staff"],
  [
    "/reference/staff/staff-set-workspace-request-limit",
    "/pealapi/self-hosting/staff",
  ],
  ["/reference/staff/staff-short-link", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-system", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-unban", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-user", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-users", "/pealapi/self-hosting/staff"],
  ["/reference/staff/staff-workspace", "/pealapi/self-hosting/staff"],
  [
    "/reference/staff/staff-workspace-request-limit",
    "/pealapi/self-hosting/staff",
  ],
  [
    "/reference/staff/staff-workspace-short-links",
    "/pealapi/self-hosting/staff",
  ],
  ["/reference/staff/staff-workspaces", "/pealapi/self-hosting/staff"],
  ["/reference/system/changelog", "/pealapi"],
  ["/reference/system/health", "/pealapi"],
  ["/reference/system/ready", "/pealapi"],
  ["/reference/system/system-changelog", "/pealapi"],
  ["/reference/system/system-health", "/pealapi"],
  ["/reference/system/system-ready", "/pealapi"],
  ["/reference/tags/tags-delete", "/reference/tags/tags-remove"],
  ["/reference/tags/tags-update", "/reference/tags/tags-replace"],
  [
    "/reference/tiktok/tiktok-creator",
    "/reference/lookups/lookups-tiktok-creator",
  ],
  ["/reference/usage/usage-partner", "/reference/usage/usage-get"],
  [
    "/reference/video-generations/video-generations-create",
    "/pealcreative/posts/assistant",
  ],
  [
    "/reference/video-generations/video-generations-get",
    "/pealcreative/posts/assistant",
  ],
  [
    "/reference/video-generations/video-generations-list",
    "/pealcreative/posts/assistant",
  ],
  ["/reference/webhooks/webhooks-list-deliveries", "/pealapi/webhooks"],
  ["/reference/webhooks/webhooks-redeliver", "/pealapi/webhooks"],
  ["/reference/webhooks/webhooks-redeliver-many", "/pealapi/webhooks"],
  ["/reference/webhooks/webhooks-search-deliveries", "/pealapi/webhooks"],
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
  ["/reference/workspaces/workspaces-delete", "/pealcreative/workspace"],
  ["/reference/workspaces/workspaces-secure", "/pealcreative/workspace"],
  ["/reference/workspaces/workspaces-security", "/pealcreative/workspace"],
];

/** Every redirect the docs serve, in both languages. */
export const redirects = [...movedPages, ...formerReferencePages].flatMap(
  ([from, to]) => [
    { from, to },
    { from: `/fr${from}`, to: to.startsWith("/") ? `/fr${to}` : to },
  ]
);
