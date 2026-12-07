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
  ["/channels", "/peal-creative/channels"],
  ["/limits", "/peal-api/conventions#rate-limits"],
  ["/scheduling", "/peal-creative/posts"],
  ["/organise", "/peal-creative/posts/organise"],
  ["/review", "/peal-creative/posts/review"],
  ["/media", "/peal-creative/media"],
  ["/notifications", "/peal-creative/workspace/notifications"],
  ["/inbox", "/peal-creative/engage/inbox"],
  ["/analytics", "/peal-creative/engage/analytics"],
  ["/ads", "/peal-creative/engage/ads"],
  ["/settings", "/peal-creative/workspace"],
  ["/billing", "/peal-creative/workspace/billing"],
  ["/api-overview", "/peal-api"],
  ["/api-conventions", "/peal-api/conventions"],
  ["/posting-api", "/peal-api/posting"],
  ["/sdks", "/peal-api/sdks"],
  ["/webhooks", "/peal-api/webhooks"],
  ["/cli", "/peal-api/cli"],
  ["/mcp", "/peal-api/mcp"],
  ["/developers/webhooks/events/channels", "/peal-api/webhooks/events"],
  ["/agents", "/peal-api/mcp#agent-safety"],
  ["/embedding", "/peal-api/embedding"],
  ["/environment-variables", "/peal-api/self-hosting/environment-variables"],
  ["/staff", "/peal-api/self-hosting/staff"],
  [
    "/deployment",
    "https://github.com/peal-social/peal/blob/main/packages/peal-stacks/DEPLOYMENT.md",
  ],
  ["/api-quickstart", "/peal-api/quickstart"],
  ["/guides", "/peal-creative"],
  ["/guides/agent", "/peal-creative/agent"],
  ["/guides/channels", "/peal-creative/channels"],
  ["/guides/channels/websites", "/peal-creative/channels/websites"],
  ["/guides/engage/ads", "/peal-creative/engage/ads"],
  ["/guides/engage/analytics", "/peal-creative/engage/analytics"],
  ["/guides/engage/boosts", "/peal-creative/engage/boosts"],
  ["/guides/engage/inbox", "/peal-creative/engage/inbox"],
  ["/guides/media", "/peal-creative/media"],
  ["/guides/posts", "/peal-creative/posts"],
  ["/guides/posts/assistant", "/peal-creative/posts/assistant"],
  ["/guides/posts/drafts", "/peal-creative/posts/schedule"],
  ["/guides/posts/organise", "/peal-creative/posts/organise"],
  ["/guides/posts/published", "/peal-creative/posts/published"],
  ["/guides/posts/queues", "/peal-creative/posts/queues"],
  ["/guides/posts/review", "/peal-creative/posts/review"],
  ["/guides/posts/schedule", "/peal-creative/posts/schedule"],
  ["/guides/workspace", "/peal-creative/workspace"],
  ["/guides/workspace/account", "/peal-creative/workspace/account"],
  ["/guides/workspace/billing", "/peal-creative/workspace/billing"],
  ["/guides/workspace/notifications", "/peal-creative/workspace/notifications"],
  ["/platforms", "/peal-creative/channels/platforms"],
  ["/platforms/bluesky", "/peal-creative/channels/platforms/bluesky"],
  ["/platforms/devto", "/peal-creative/channels/platforms/devto"],
  ["/platforms/discord", "/peal-creative/channels/platforms/discord"],
  ["/platforms/facebook", "/peal-creative/channels/platforms/facebook"],
  [
    "/platforms/google-business",
    "/peal-creative/channels/platforms/google-business",
  ],
  ["/platforms/hashnode", "/peal-creative/channels/platforms/hashnode"],
  ["/platforms/instagram", "/peal-creative/channels/platforms/instagram"],
  ["/platforms/linkedin", "/peal-creative/channels/platforms/linkedin"],
  ["/platforms/mastodon", "/peal-creative/channels/platforms/mastodon"],
  ["/platforms/pinterest", "/peal-creative/channels/platforms/pinterest"],
  ["/platforms/slack", "/peal-creative/channels/platforms/slack"],
  ["/platforms/snapchat", "/peal-creative/channels/platforms/snapchat"],
  ["/platforms/telegram", "/peal-creative/channels/platforms/telegram"],
  ["/platforms/threads", "/peal-creative/channels/platforms/threads"],
  ["/platforms/tiktok", "/peal-creative/channels/platforms/tiktok"],
  ["/platforms/wordpress", "/peal-creative/channels/platforms/wordpress"],
  [
    "/platforms/wordpress-com",
    "/peal-creative/channels/platforms/wordpress-com",
  ],
  ["/platforms/x", "/peal-creative/channels/platforms/x"],
  ["/platforms/youtube", "/peal-creative/channels/platforms/youtube"],
  ["/developers", "/peal-api"],
  ["/developers/sdks", "/peal-api/sdks"],
  ["/developers/conventions", "/peal-api/conventions"],
  ["/developers/conventions/errors", "/peal-api/conventions/errors"],
  ["/developers/conventions/idempotency", "/peal-api/conventions/idempotency"],
  ["/developers/conventions/ids", "/peal-api/conventions#ids-and-dates"],
  ["/developers/conventions/paging", "/peal-api/conventions#paging"],
  ["/developers/conventions/rate-limits", "/peal-api/conventions#rate-limits"],
  ["/developers/conventions/versioning", "/peal-api/conventions#versioning"],
  ["/developers/conventions/discovery", "/peal-api/conventions#discovery"],
  ["/developers/posting", "/peal-api/posting"],
  ["/developers/posting/list", "/peal-api/posting#list"],
  ["/developers/posting/bulk", "/peal-api/posting#bulk-import"],
  ["/developers/posting/published", "/peal-api/posting#published"],
  ["/developers/posting/queues", "/peal-api/posting/queues"],
  ["/developers/ads", "/peal-api/ads"],
  ["/developers/automations", "/peal-api/automations"],
  ["/developers/embedding", "/peal-api/embedding"],
  ["/developers/embedding/operate", "/peal-api/embedding#operate"],
  ["/developers/cli", "/peal-api/cli"],
  ["/developers/cli/posts", "/peal-api/cli#cli-publishing"],
  ["/developers/cli/workspace", "/peal-api/cli#cli-groups"],
  ["/developers/mcp", "/peal-api/mcp"],
  ["/developers/mcp/tools", "/peal-api/mcp#mcp-profiles"],
  ["/developers/agents", "/peal-api/mcp#agent-safety"],
  ["/developers/n8n", "/peal-api/automations#n8n"],
  ["/developers/webhooks", "/peal-api/webhooks"],
  ["/developers/webhooks/requests", "/peal-api/webhooks#verify"],
  ["/developers/webhooks/delivery", "/peal-api/webhooks#delivery"],
  ["/developers/webhooks/events", "/peal-api/webhooks/events"],
  ["/developers/webhooks/events/posts", "/peal-api/webhooks/events"],
  ["/developers/webhooks/events/social-accounts", "/peal-api/webhooks/events"],
  ["/developers/webhooks/events/media-comments", "/peal-api/webhooks/events"],
  ["/developers/webhooks/events/boosts", "/peal-api/webhooks/events"],
  ["/developers/webhooks/events/articles", "/peal-api/webhooks/events"],
  ["/self-hosting", "/peal-api/self-hosting"],
  ["/self-hosting/ads", "/peal-api/self-hosting/ads"],
  ["/self-hosting/assistant", "/peal-api/self-hosting/assistant"],
  ["/self-hosting/database", "/peal-api/self-hosting/database"],
  ["/self-hosting/email", "/peal-api/self-hosting/email"],
  [
    "/self-hosting/environment-variables",
    "/peal-api/self-hosting/environment-variables",
  ],
  ["/self-hosting/monitoring", "/peal-api/self-hosting/monitoring"],
  ["/self-hosting/options", "/peal-api/self-hosting/options"],
  ["/self-hosting/platforms", "/peal-api/self-hosting/platforms"],
  ["/self-hosting/privacy", "/peal-api/self-hosting/privacy"],
  ["/self-hosting/single-sign-on", "/peal-api/self-hosting/single-sign-on"],
  ["/self-hosting/staff", "/peal-api/self-hosting/staff"],
  ["/self-hosting/storage", "/peal-api/self-hosting/storage"],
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
  ["/reference/account/account-closure", "/peal-creative/workspace/account"],
  ["/reference/account/account-delete", "/peal-creative/workspace/account"],
  ["/reference/account/account-export", "/peal-creative/workspace/account"],
  ["/reference/account/account-two-step", "/peal-creative/workspace/account"],
  [
    "/reference/activity/activity-list",
    "/reference/audit-logs/audit-logs-list",
  ],
  ["/reference/ads/ads-audit-trail", "/peal-creative/engage/ads"],
  ["/reference/ads/ads-complete-connect", "/peal-creative/engage/ads"],
  ["/reference/ads/ads-connect", "/peal-creative/engage/ads"],
  ["/reference/ads/ads-connect-accounts", "/peal-creative/engage/ads"],
  ["/reference/ads/ads-create-boost", "/reference/ads/ads-boost"],
  ["/reference/ads/ads-disconnect", "/reference/ads/ads-disconnect-account"],
  ["/reference/ads/ads-list-connections", "/peal-creative/engage/ads"],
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
    "/peal-creative/engage/analytics",
  ],
  ["/reference/analytics/analytics-channel", "/peal-creative/engage/analytics"],
  ["/reference/analytics/analytics-post", "/peal-creative/engage/analytics"],
  ["/reference/analytics/analytics-summary", "/peal-creative/engage/analytics"],
  ["/reference/api-keys/api-keys-create", "/peal-creative/workspace"],
  ["/reference/api-keys/api-keys-list", "/peal-creative/workspace"],
  ["/reference/api-keys/api-keys-revoke", "/peal-creative/workspace"],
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
  ["/reference/articles/articles-create", "/peal-creative/channels/websites"],
  ["/reference/articles/articles-delete", "/peal-creative/channels/websites"],
  ["/reference/articles/articles-get", "/peal-creative/channels/websites"],
  ["/reference/articles/articles-list", "/peal-creative/channels/websites"],
  ["/reference/articles/articles-retry", "/peal-creative/channels/websites"],
  ["/reference/articles/articles-schedule", "/peal-creative/channels/websites"],
  [
    "/reference/articles/articles-unpublish",
    "/peal-creative/channels/websites",
  ],
  [
    "/reference/articles/articles-unschedule",
    "/peal-creative/channels/websites",
  ],
  ["/reference/articles/articles-update", "/peal-creative/channels/websites"],
  [
    "/reference/articles/articles-update-on-site",
    "/peal-creative/channels/websites",
  ],
  [
    "/reference/assistant/assistant-generate-image",
    "/peal-creative/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-image-provider",
    "/peal-creative/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-remove-image-provider",
    "/peal-creative/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-remove-text-provider",
    "/peal-creative/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-set-image-provider",
    "/peal-creative/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-set-text-provider",
    "/peal-creative/posts/assistant",
  ],
  ["/reference/assistant/assistant-status", "/peal-creative/posts/assistant"],
  ["/reference/assistant/assistant-suggest", "/peal-creative/posts/assistant"],
  [
    "/reference/assistant/assistant-test-text-provider",
    "/peal-creative/posts/assistant",
  ],
  [
    "/reference/assistant/assistant-text-provider",
    "/peal-creative/posts/assistant",
  ],
  [
    "/reference/automations/automations-comment-rules-create",
    "/peal-creative/posts",
  ],
  [
    "/reference/automations/automations-comment-rules-delete",
    "/peal-creative/posts",
  ],
  [
    "/reference/automations/automations-comment-rules-get",
    "/peal-creative/posts",
  ],
  [
    "/reference/automations/automations-comment-rules-list",
    "/peal-creative/posts",
  ],
  [
    "/reference/automations/automations-comment-rules-update",
    "/peal-creative/posts",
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
    "/peal-creative/posts",
  ],
  [
    "/reference/automations/automations-follow-ups-create",
    "/peal-creative/posts",
  ],
  [
    "/reference/automations/automations-follow-ups-delete",
    "/peal-creative/posts",
  ],
  ["/reference/automations/automations-follow-ups-get", "/peal-creative/posts"],
  [
    "/reference/automations/automations-follow-ups-list",
    "/peal-creative/posts",
  ],
  [
    "/reference/automations/automations-follow-ups-update",
    "/peal-creative/posts",
  ],
  ["/reference/automations/automations-queues-delete", "/peal-creative/posts"],
  [
    "/reference/automations/automations-queues-reshuffle",
    "/reference/queues/queues-reshuffle",
  ],
  ["/reference/automations/automations-queues-slots", "/peal-creative/posts"],
  ["/reference/automations/automations-queues-update", "/peal-creative/posts"],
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
    "/peal-api/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-credit-problems",
    "/peal-api/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-detach",
    "/peal-api/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-merge",
    "/peal-api/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-require-payment-method",
    "/peal-api/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-settle-credit-problem",
    "/peal-api/self-hosting/staff",
  ],
  [
    "/reference/billing-accounts-desk/billing-accounts-desk-shared-channels",
    "/peal-api/self-hosting/staff",
  ],
  [
    "/reference/billing-actions/billing-actions-accept-transfer",
    "/peal-creative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-cancel",
    "/peal-creative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-offer-transfer",
    "/peal-creative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-order",
    "/peal-creative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-reduce",
    "/peal-creative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-set-ceiling",
    "/peal-creative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-set-x-reads",
    "/peal-creative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-withdraw",
    "/peal-creative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-withdraw-transfer",
    "/peal-creative/workspace/billing",
  ],
  [
    "/reference/billing-actions/billing-actions-withdrawal",
    "/peal-creative/workspace/billing",
  ],
  ["/reference/billing/billing-get", "/peal-creative/workspace/billing"],
  ["/reference/billing/billing-standing", "/peal-creative/workspace/billing"],
  ["/reference/browser-analytics/browser-analytics-set-consent", "/peal-api"],
  [
    "/reference/capabilities/capabilities-channel",
    "/reference/social-accounts/social-accounts-list",
  ],
  [
    "/reference/capabilities/capabilities-platforms",
    "/reference/social-accounts/social-accounts-list",
  ],
  ["/reference/captcha/captcha-get", "/peal-api"],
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
  ["/reference/client-errors/report-client-error", "/peal-api"],
  ["/reference/connected-apps/connected-apps-list", "/peal-creative/workspace"],
  [
    "/reference/connected-apps/connected-apps-revoke",
    "/peal-creative/workspace",
  ],
  [
    "/reference/contract-requests-desk/contract-requests-desk-apply",
    "/peal-api/self-hosting/staff",
  ],
  [
    "/reference/contract-requests-desk/contract-requests-desk-close",
    "/peal-api/self-hosting/staff",
  ],
  [
    "/reference/contract-requests-desk/contract-requests-desk-list",
    "/peal-api/self-hosting/staff",
  ],
  [
    "/reference/contract-requests/contract-requests-confirm",
    "/peal-creative/workspace/account",
  ],
  [
    "/reference/contract-requests/contract-requests-functions",
    "/peal-creative/workspace/account",
  ],
  [
    "/reference/contract-requests/contract-requests-preview",
    "/peal-creative/workspace/account",
  ],
  [
    "/reference/contract-requests/contract-requests-send",
    "/peal-creative/workspace/account",
  ],
  ["/reference/credential/credential-get", "/peal-api"],
  [
    "/reference/data-deletion/data-deletion-deauthorize",
    "/peal-creative/workspace/account",
  ],
  [
    "/reference/data-deletion/data-deletion-request",
    "/peal-creative/workspace/account",
  ],
  [
    "/reference/data-deletion/data-deletion-status",
    "/peal-creative/workspace/account",
  ],
  ["/reference/follow-ups/follow-ups-approve", "/peal-creative/engage/inbox"],
  ["/reference/follow-ups/follow-ups-create", "/peal-creative/engage/inbox"],
  ["/reference/follow-ups/follow-ups-delete", "/peal-creative/engage/inbox"],
  ["/reference/follow-ups/follow-ups-get", "/peal-creative/engage/inbox"],
  ["/reference/follow-ups/follow-ups-list", "/peal-creative/engage/inbox"],
  ["/reference/follow-ups/follow-ups-update", "/peal-creative/engage/inbox"],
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
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-confirm-private-reply",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-get-conversation",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-get-message-settings",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-get-private-reply",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-list-conversations",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-send-message",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-send-private-reply",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-set-channel-messages",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-set-conversation-read",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-messages/inbox-messages-set-message-application",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-get-review-thread",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-list-review-threads",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-reply-to-review",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-set-review-answered",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-reviews/inbox-reviews-withdraw-review-reply",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-create-comment-rule",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-delete-comment-rule",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-get-comment-rule",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-list-comment-rules",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox-rules/inbox-rules-update-comment-rule",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-comments-confirm-reply",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-comments-get-abilities",
    "/peal-creative/engage/inbox",
  ],
  ["/reference/inbox/inbox-comments-get-thread", "/peal-creative/engage/inbox"],
  [
    "/reference/inbox/inbox-comments-list-threads",
    "/peal-creative/engage/inbox",
  ],
  ["/reference/inbox/inbox-comments-moderate", "/peal-creative/engage/inbox"],
  ["/reference/inbox/inbox-comments-reply", "/peal-creative/engage/inbox"],
  [
    "/reference/inbox/inbox-comments-set-answered",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-comments-withdraw-reply",
    "/peal-creative/engage/inbox",
  ],
  ["/reference/inbox/inbox-confirm-reply", "/peal-creative/engage/inbox"],
  ["/reference/inbox/inbox-get-abilities", "/peal-creative/engage/inbox"],
  ["/reference/inbox/inbox-get-thread", "/peal-creative/engage/inbox"],
  ["/reference/inbox/inbox-list-threads", "/peal-creative/engage/inbox"],
  ["/reference/inbox/inbox-messages-confirm", "/peal-creative/engage/inbox"],
  [
    "/reference/inbox/inbox-messages-confirm-private-reply",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-messages-get-conversation",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-messages-get-private-reply",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-messages-get-settings",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-messages-list-conversations",
    "/peal-creative/engage/inbox",
  ],
  ["/reference/inbox/inbox-messages-send", "/peal-creative/engage/inbox"],
  [
    "/reference/inbox/inbox-messages-send-private-reply",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-messages-set-application",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-messages-set-channel",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-messages-set-conversation-read",
    "/peal-creative/engage/inbox",
  ],
  ["/reference/inbox/inbox-moderate", "/peal-creative/engage/inbox"],
  ["/reference/inbox/inbox-reply", "/peal-creative/engage/inbox"],
  ["/reference/inbox/inbox-reviews-get-thread", "/peal-creative/engage/inbox"],
  [
    "/reference/inbox/inbox-reviews-list-threads",
    "/peal-creative/engage/inbox",
  ],
  ["/reference/inbox/inbox-reviews-reply", "/peal-creative/engage/inbox"],
  [
    "/reference/inbox/inbox-reviews-set-answered",
    "/peal-creative/engage/inbox",
  ],
  [
    "/reference/inbox/inbox-reviews-withdraw-reply",
    "/peal-creative/engage/inbox",
  ],
  ["/reference/inbox/inbox-set-answered", "/peal-creative/engage/inbox"],
  ["/reference/inbox/inbox-withdraw-reply", "/peal-creative/engage/inbox"],
  ["/reference/invitations/invitations-create", "/peal-creative/workspace"],
  ["/reference/invitations/invitations-list", "/peal-creative/workspace"],
  ["/reference/invitations/invitations-revoke", "/peal-creative/workspace"],
  ["/reference/legal/legal-answer", "/peal-creative/workspace/account"],
  ["/reference/legal/legal-answered", "/peal-creative/workspace/account"],
  ["/reference/legal/legal-standing", "/peal-creative/workspace/account"],
  [
    "/reference/media-audio/media-audio-create-voiceover",
    "/peal-creative/posts/assistant",
  ],
  [
    "/reference/media-audio/media-audio-transcribe",
    "/peal-creative/posts/assistant",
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
  ["/reference/notices/notices-list", "/peal-creative/workspace/notifications"],
  [
    "/reference/notices/notices-mark-all-read",
    "/peal-creative/workspace/notifications",
  ],
  [
    "/reference/notices/notices-mark-read",
    "/peal-creative/workspace/notifications",
  ],
  [
    "/reference/notices/notices-unread",
    "/peal-creative/workspace/notifications",
  ],
  [
    "/reference/notification-preferences/notification-preferences-get",
    "/peal-creative/workspace/notifications",
  ],
  [
    "/reference/notification-preferences/notification-preferences-update",
    "/peal-creative/workspace/notifications",
  ],
  ["/reference/overview/overview-agenda", "/peal-api"],
  ["/reference/overview/overview-get", "/peal-api"],
  ["/reference/overview/overview-report", "/peal-api"],
  ["/reference/overview/overview-report-export", "/peal-api"],
  ["/reference/partner-account/partner-account-close", "/peal-api"],
  ["/reference/partner-account/partner-account-create-key", "/peal-api"],
  ["/reference/partner-account/partner-account-get", "/peal-api"],
  ["/reference/partner-account/partner-account-list-keys", "/peal-api"],
  ["/reference/partner-account/partner-account-list-workspaces", "/peal-api"],
  ["/reference/partner-account/partner-account-open", "/peal-api"],
  ["/reference/partner-account/partner-account-overview", "/peal-api"],
  ["/reference/partner-account/partner-account-revoke-key", "/peal-api"],
  ["/reference/partner-account/partner-account-update", "/peal-api"],
  [
    "/reference/partner-usage/partner-usage-get",
    "/peal-creative/workspace/billing",
  ],
  ["/reference/partner/partner-account", "/peal-api"],
  ["/reference/partner/partner-account-close", "/peal-api"],
  ["/reference/partner/partner-account-create-key", "/peal-api"],
  ["/reference/partner/partner-account-get", "/peal-api"],
  ["/reference/partner/partner-account-list-keys", "/peal-api"],
  ["/reference/partner/partner-account-list-workspaces", "/peal-api"],
  ["/reference/partner/partner-account-open", "/peal-api"],
  ["/reference/partner/partner-account-overview", "/peal-api"],
  ["/reference/partner/partner-account-revoke-key", "/peal-api"],
  ["/reference/partner/partner-account-update", "/peal-api"],
  ["/reference/partner/partner-create-workspace", "/peal-api"],
  ["/reference/partner/partner-customer-usage-get", "/peal-api"],
  ["/reference/partner/partner-delete-workspace", "/peal-api"],
  ["/reference/partner/partner-get", "/peal-api"],
  ["/reference/partner/partner-get-workspace", "/peal-api"],
  ["/reference/partner/partner-list-workspaces", "/peal-api"],
  ["/reference/partner/partner-move-channel", "/peal-api"],
  ["/reference/partner/partner-overview", "/peal-api"],
  ["/reference/partner/partner-update-workspace", "/peal-api"],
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
  ["/reference/review-link/review-link-approve", "/peal-creative/posts/review"],
  ["/reference/review-link/review-link-comment", "/peal-creative/posts/review"],
  ["/reference/review-link/review-link-open", "/peal-creative/posts/review"],
  [
    "/reference/review-link/review-link-request-changes",
    "/peal-creative/posts/review",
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
  ["/reference/session/session-me", "/peal-api"],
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
  ["/reference/slideshows/slideshows-create", "/peal-creative/posts/assistant"],
  [
    "/reference/slideshows/slideshows-create-from-edit",
    "/peal-creative/posts/assistant",
  ],
  ["/reference/slideshows/slideshows-get", "/peal-creative/posts/assistant"],
  ["/reference/slideshows/slideshows-list", "/peal-creative/posts/assistant"],
  ["/reference/staff/staff-audit", "/peal-api/self-hosting/staff"],
  ["/reference/staff/staff-ban", "/peal-api/self-hosting/staff"],
  ["/reference/staff/staff-disable-short-link", "/peal-api/self-hosting/staff"],
  [
    "/reference/staff/staff-disable-workspace-short-links",
    "/peal-api/self-hosting/staff",
  ],
  ["/reference/staff/staff-enable-short-link", "/peal-api/self-hosting/staff"],
  ["/reference/staff/staff-grant-partner", "/peal-api/self-hosting/staff"],
  ["/reference/staff/staff-impersonate", "/peal-api/self-hosting/staff"],
  ["/reference/staff/staff-partner", "/peal-api/self-hosting/staff"],
  [
    "/reference/staff/staff-resend-verification",
    "/peal-api/self-hosting/staff",
  ],
  ["/reference/staff/staff-reset-two-step", "/peal-api/self-hosting/staff"],
  ["/reference/staff/staff-revoke-sessions", "/peal-api/self-hosting/staff"],
  ["/reference/staff/staff-session", "/peal-api/self-hosting/staff"],
  [
    "/reference/staff/staff-set-workspace-request-limit",
    "/peal-api/self-hosting/staff",
  ],
  ["/reference/staff/staff-short-link", "/peal-api/self-hosting/staff"],
  ["/reference/staff/staff-system", "/peal-api/self-hosting/staff"],
  ["/reference/staff/staff-unban", "/peal-api/self-hosting/staff"],
  ["/reference/staff/staff-user", "/peal-api/self-hosting/staff"],
  ["/reference/staff/staff-users", "/peal-api/self-hosting/staff"],
  ["/reference/staff/staff-workspace", "/peal-api/self-hosting/staff"],
  [
    "/reference/staff/staff-workspace-request-limit",
    "/peal-api/self-hosting/staff",
  ],
  [
    "/reference/staff/staff-workspace-short-links",
    "/peal-api/self-hosting/staff",
  ],
  ["/reference/staff/staff-workspaces", "/peal-api/self-hosting/staff"],
  ["/reference/system/changelog", "/peal-api"],
  ["/reference/system/health", "/peal-api"],
  ["/reference/system/ready", "/peal-api"],
  ["/reference/system/system-changelog", "/peal-api"],
  ["/reference/system/system-health", "/peal-api"],
  ["/reference/system/system-ready", "/peal-api"],
  ["/reference/tags/tags-delete", "/reference/tags/tags-remove"],
  ["/reference/tags/tags-update", "/reference/tags/tags-replace"],
  [
    "/reference/tiktok/tiktok-creator",
    "/reference/lookups/lookups-tiktok-creator",
  ],
  ["/reference/usage/usage-partner", "/reference/usage/usage-get"],
  [
    "/reference/video-generations/video-generations-create",
    "/peal-creative/posts/assistant",
  ],
  [
    "/reference/video-generations/video-generations-get",
    "/peal-creative/posts/assistant",
  ],
  [
    "/reference/video-generations/video-generations-list",
    "/peal-creative/posts/assistant",
  ],
  ["/reference/webhooks/webhooks-list-deliveries", "/peal-api/webhooks"],
  ["/reference/webhooks/webhooks-redeliver", "/peal-api/webhooks"],
  ["/reference/webhooks/webhooks-redeliver-many", "/peal-api/webhooks"],
  ["/reference/webhooks/webhooks-search-deliveries", "/peal-api/webhooks"],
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
  ["/reference/workspaces/workspaces-delete", "/peal-creative/workspace"],
  ["/reference/workspaces/workspaces-secure", "/peal-creative/workspace"],
  ["/reference/workspaces/workspaces-security", "/peal-creative/workspace"],
];

/** Every redirect the docs serve, in both languages. */
export const redirects = [...movedPages, ...formerReferencePages].flatMap(
  ([from, to]) => [
    { from, to },
    { from: `/fr${from}`, to: to.startsWith("/") ? `/fr${to}` : to },
  ]
);
