import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import type { PlanTier } from "@peal/shared/Pricing";
import type { ApiScope, WorkspaceRole } from "@peal/shared/Roles";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type { WorkspaceBillingSnapshot } from "../db/OperationalStoreTypes.ts";

/**
 * Constant-time string equality check (safe for secrets, tokens, and hex HMAC digests).
 */
export const timingSafeEqualString = (left: string, right: string): boolean => {
  if (left.length !== right.length) {
    return false;
  }

  let diff = 0;

  for (let idx = 0; idx < left.length; idx += 1) {
    diff |= (left.codePointAt(idx) ?? 0) ^ (right.codePointAt(idx) ?? 0);
  }

  return diff === 0;
};

export const timingSafeEqualHex = timingSafeEqualString;

/**
 * Strips all trailing `/` characters in linear time without regex backtracking.
 */
export const stripTrailingSlashes = (value: string): string => {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return value.slice(0, end);
};

export const isSocialPlatform = (value: string): value is SocialPlatform =>
  value === "linkedin" ||
  value === "x" ||
  value === "instagram" ||
  value === "facebook" ||
  value === "tiktok" ||
  value === "youtube" ||
  value === "threads" ||
  value === "bluesky";

export const isAdNetwork = (value: string): value is AdNetwork =>
  value === "meta" || value === "google" || value === "tiktok" || value === "x";

export const isApiScope = (value: string): value is ApiScope =>
  value === "workspace:read" ||
  value === "workspace:write" ||
  value === "workspace:publish" ||
  value === "ads:read" ||
  value === "ads:propose";

export const isWorkspaceRole = (value: string): value is WorkspaceRole =>
  value === "owner" || value === "editor" || value === "approver";

export const isPlanTier = (value: string): value is PlanTier =>
  value === "free" ||
  value === "pro" ||
  value === "agency" ||
  value === "scale" ||
  value === "selfHosted";

export const toMs = (value: Date | string | null | undefined): number | null => {
  if (value === null || value === undefined) {
    return null;
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  const parsed = DateTime.make(value);

  return Option.isSome(parsed) ? DateTime.toEpochMillis(parsed.value) : null;
};

const toNullableNumber = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined || String(value).trim() === "") {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
};

export const mapWorkspaceBillingSnapshot = (row: {
  readonly billingEnabled: boolean;
  readonly boughtAsBusiness?: boolean;
  readonly byoXAppConfigured: boolean;
  readonly freeAllowanceTaken?: boolean;
  readonly lastStripeEventCreated?: number | string | null | undefined;
  readonly stripeCustomerId: string | null;
  readonly stripeSubscriptionId: string | null;
  readonly tier: string | null;
  readonly workspaceId: string;
}): WorkspaceBillingSnapshot => {
  const lastStripeEventCreated = toNullableNumber(row.lastStripeEventCreated);

  return {
    billingEnabled: row.billingEnabled,
    ...(row.boughtAsBusiness !== undefined ? { boughtAsBusiness: row.boughtAsBusiness } : {}),
    byoXAppConfigured: row.byoXAppConfigured,
    ...(row.freeAllowanceTaken !== undefined ? { freeAllowanceTaken: row.freeAllowanceTaken } : {}),
    ...(lastStripeEventCreated !== null ? { lastStripeEventCreated } : {}),
    stripeCustomerId: row.stripeCustomerId,
    stripeSubscriptionId: row.stripeSubscriptionId,
    tier: row.tier !== null && isPlanTier(row.tier) ? row.tier : "free",
    workspaceId: row.workspaceId,
  };
};
