import type { PealEmail } from "../src/templates.ts";

export const appUrl = "https://app.peal.social";
const workspaceName = "Northstar Coffee";

/** One of each email, plus the variants that read differently. Synthetic data only. */
export const emailFixtures = {
  accountReconnectRequired: {
    connectionHandle: "@northstar",
    kind: "accountReconnectRequired",
    platform: "linkedin",
    reason: "LinkedIn no longer accepts the saved sign-in.",
    reconnectUrl: `${appUrl}/ws_1/settings/connections?reconnect=acc_1`,
    workspaceName,
  },
  accountsPaused: {
    accountLimit: 3,
    connectionsUrl: `${appUrl}/ws_1/settings/connections`,
    kind: "accountsPaused",
    pausedCount: 2,
    workspaceName,
  },
  accountsPausedFree: {
    accountLimit: 0,
    connectionsUrl: `${appUrl}/ws_1/settings/connections`,
    kind: "accountsPaused",
    pausedCount: 1,
    workspaceName,
  },
  adChangePendingApproval: {
    changeKind: "updateBudget",
    currentDailyBudget: "50.00 USD",
    dailyBudget: "75.00 USD",
    kind: "adChangePendingApproval",
    network: "meta",
    proposedBy: "An agent or app using API key key_1",
    rationale: "This campaign returned three times its cost over 14 days.",
    reviewUrl: `${appUrl}/ws_1/ads/approvals`,
    targetRef: "camp_1",
    workspaceName,
    writtenValue: null,
  },
  contractWithdrawalAcknowledged: {
    consumerEmail: "claire@client.example",
    consumerName: "Claire Martin",
    kind: "contractWithdrawalAcknowledged",
    planTier: "pro",
    referenceId: "wdr_20261223_abc123",
    refundedAmount: "$29.00 USD",
    settingsUrl: `${appUrl}/ws_1/settings/billing`,
    subscriptionId: "sub_synthetic_123",
    withdrawnAtIso: "2026-12-23T12:00:00.000Z",
    workspaceName,
  },
  postPublishFailed: {
    failures: [
      {
        failureReason: "UnprocessableEntity: The image is larger than 1 MB.",
        platform: "bluesky",
        unconfirmed: false,
      },
    ],
    kind: "postPublishFailed",
    postPreview: "New roast, out today",
    postUrl: `${appUrl}/ws_1/publish/post_1`,
    workspaceName,
  },
  postPublishFailedSeveral: {
    failures: [
      {
        failureReason: "The image is larger than 1 MB.",
        platform: "bluesky",
        unconfirmed: false,
      },
      {
        failureReason: "The connection dropped before X answered.",
        platform: "x",
        unconfirmed: true,
      },
    ],
    kind: "postPublishFailed",
    postPreview: "New roast, out today",
    postUrl: `${appUrl}/ws_1/publish/post_1`,
    workspaceName,
  },
  postPublishWarnings: {
    kind: "postPublishWarnings",
    postPreview: "New roast, out today",
    postUrl: `${appUrl}/ws_1/publish/post_1`,
    targets: [
      {
        platform: "linkedin",
        warnings: [
          "First comment not posted. Reconnect this account to allow Peal to post comments.",
        ],
      },
    ],
    workspaceName,
  },
  reviewBatchReady: {
    batchTitle: "Week of December 28",
    kind: "reviewBatchReady",
    postCount: 5,
    reviewUrl: `${appUrl}/review/tok_synthetic`,
    workspaceName,
  },
  reviewDecisionRecordedApproved: {
    batchTitle: "Week of December 28",
    comment: null,
    decision: "approved",
    kind: "reviewDecisionRecorded",
    postPreview: "Winter roast launch",
    reviewDashboardUrl: `${appUrl}/ws_1/publish?tab=reviews&batch=rvb_1`,
    reviewerName: "Claire Martin",
    workspaceName,
  },
  reviewDecisionRecordedChanges: {
    batchTitle: "Week of December 28",
    comment: "Swap hero image to v2 before Friday.",
    decision: "changesRequested",
    kind: "reviewDecisionRecorded",
    postPreview: "Winter roast launch",
    reviewDashboardUrl: `${appUrl}/ws_1/publish?tab=reviews&batch=rvb_1`,
    reviewerName: "Claire Martin",
    workspaceName,
  },
  subscriptionCancellationConfirmed: {
    effectiveEndAtIso: "2027-01-23T12:00:00.000Z",
    kind: "subscriptionCancellationConfirmed",
    planTier: "pro",
    settingsUrl: `${appUrl}/ws_1/settings/billing`,
    subscriptionId: "sub_synthetic_123",
    workspaceName,
  },
  subscriptionContractConfirmed: {
    kind: "subscriptionContractConfirmed",
    monthlyPriceUsd: "$29.00 USD/month",
    planTier: "Pro",
    settingsUrl: `${appUrl}/ws_1/settings/billing`,
    startedAtIso: "2026-12-25T10:30:00.000Z",
    subscriptionId: "sub_synthetic_123",
    workspaceName,
  },
  verifyEmail: {
    kind: "verifyEmail",
    recipientName: "Alex Rivera",
    verifyUrl:
      "https://api.peal.social/api/auth/verify-email?token=synthetic_token",
  },
  workspaceInvitation: {
    inviterName: "dana@northstar.example",
    inviteUrl: `${appUrl}/invite/inv_1`,
    kind: "workspaceInvitation",
    role: "editor",
    workspaceName,
  },
} as const satisfies Record<string, PealEmail>;
