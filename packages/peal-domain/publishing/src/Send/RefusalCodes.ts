// The codes a refusal carries that decide its failure reason, from
// packages/peal-server/src/publishing/domain/own-refusals.ts on main. The
// gate's adapters give them, and events keep them: never change one.

/** Refusals Peal makes itself before any platform is called. */
export const ownRefusalCodes = {
  // BadRequest: the account is turned off.
  channelDisabled: "channelDisabled",
  // BadRequest: the account is no longer connected to the workspace.
  channelDisconnected: "channelDisconnected",
  // MediaRejected: a file was deleted, or is no longer ready.
  mediaRemoved: "mediaUnavailable",
  // BadRequest: a later part on a platform that takes a post alone.
  partsNotSupported: "partsNotSupported",
  // BadRequest: the billing account has no payment method (a platform billed per post).
  paymentMethodRequired: "paymentMethodRequired",
  // BadRequest: the billing account's last payment failed.
  paymentFailed: "paymentFailed",
  // BadRequest: the billing account is on a plan from before per-account pricing.
  perAccountPricingRequired: "perAccountPricingRequired",
  // BadRequest: the workspace's plan has no room for the post when it is due.
  planLimit: "planLimit",
  // BadRequest: a later part has no post to reply to.
  replyTargetUnknown: "replyTargetUnknown",
  // BadRequest: the billing account's monthly ceiling for the platform.
  xCeilingReached: "xCeilingReached",
  // BadRequest: a later part of a thread the meter refused, its first parts live.
  xThreadCut: "xThreadCut",
} as const;

/** Platforms' refusals that have a failure reason of their own. */
export const platformRefusalCodes = {
  forumThreadNameRequired: "forumThreadNameRequired",
  chatMigrated: "chatMigrated",
  cannotPost: "cannotPost",
  appNotAudited: "appNotAudited",
  repliesNotAllowed: "repliesNotAllowed",
  replyTargetGone: "replyTargetGone",
} as const;

/**
 * PlatformUnavailable codes only the server's operator can fix: the
 * platform refuses the server's app until its account there is paid.
 */
export const operatorRefusalCodes = {
  creditsDepleted: "creditsDepleted",
  usageCapped: "usageCapped",
} as const;

/** RateLimited codes that wait for a daily allowance to reset. */
export const dailyLimitCodes = {
  accountUploads: "uploadLimitExceeded",
  projectQuota: "quotaExceeded",
} as const;

const operatorRefusals: ReadonlySet<string> = new Set(Object.values(operatorRefusalCodes));
const dailyLimits: ReadonlySet<string> = new Set(Object.values(dailyLimitCodes));

/** Whether an unavailable platform's code is the operator's to fix. */
export const isOperatorRefusal = (code: string | null): boolean => code !== null && operatorRefusals.has(code);

/** Whether a rate limit's code names a daily allowance. */
export const isDailyLimit = (code: string | null): boolean => code !== null && dailyLimits.has(code);
