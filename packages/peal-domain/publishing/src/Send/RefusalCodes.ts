// The codes a refusal carries that decide its failure reason, from
// packages/peal-server/src/publishing/domain/own-refusals.ts on main. The
// gate's adapters give them, and events keep them: never change one.

/** Refusals Peal makes itself before any platform is called. */
export const ownRefusalCodes = {
  // BadRequest: the social account is turned off.
  socialAccountDisabled: "socialAccountDisabled",
  // BadRequest: the social account is no longer connected to the workspace.
  socialAccountDisconnected: "socialAccountDisconnected",
  // MediaRejected: a file was deleted, or is no longer ready.
  mediaRemoved: "mediaUnavailable",
  // BadRequest: a later part on a platform that takes a post alone.
  partsNotSupported: "partsNotSupported",
  // BadRequest: the customer has no payment method (a platform billed per post).
  paymentMethodRequired: "paymentMethodRequired",
  // BadRequest: the customer's last payment failed.
  paymentFailed: "paymentFailed",
  // BadRequest: the customer is on a plan from before per-social-account pricing.
  perSocialAccountPricingRequired: "perSocialAccountPricingRequired",
  // BadRequest: the workspace's plan has no room for the post when it is due.
  planLimit: "planLimit",
  // PlatformUnavailable: a call started that never took its social account's
  // turn (its run stopped first, or a cancel came while it waited): nothing
  // left, so it is tried again at once as a new attempt, and counts as no outage.
  notSent: "notSent",
  // BadRequest: a later part has no post to reply to.
  replyTargetUnknown: "replyTargetUnknown",
  // BadRequest: the customer's monthly ceiling for the platform.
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
 * platform refuses the server's app until its social account there is paid.
 */
export const operatorRefusalCodes = {
  creditsDepleted: "creditsDepleted",
  usageCapped: "usageCapped",
} as const;

/** RateLimited codes that wait for a daily allowance to reset. */
export const dailyLimitCodes = {
  socialAccountUploads: "uploadLimitExceeded",
  projectQuota: "quotaExceeded",
} as const;

const operatorRefusals: ReadonlySet<string> = new Set(Object.values(operatorRefusalCodes));
const dailyLimits: ReadonlySet<string> = new Set(Object.values(dailyLimitCodes));

/** Whether an unavailable platform's code is the operator's to fix. */
export const isOperatorRefusal = (code: string | null): boolean =>
  code !== null && operatorRefusals.has(code);

/** Whether a rate limit's code names a daily allowance. */
export const isDailyLimit = (code: string | null): boolean =>
  code !== null && dailyLimits.has(code);
