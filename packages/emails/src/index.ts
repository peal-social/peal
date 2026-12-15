/** Core transactional email template identifiers (implemented in Phase 3). */
export const emailTemplateNames = [
  "verifyEmail",
  "workspaceInvitation",
  "accountReconnectRequired",
  "postPublishFailed",
  "reviewBatchReady",
  "adChangePendingApproval",
] as const;

export type EmailTemplateName = (typeof emailTemplateNames)[number];
