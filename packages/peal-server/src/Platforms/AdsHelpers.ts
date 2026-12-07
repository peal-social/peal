import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AdWritableStatus } from "peal-contract/AdsSchemas";
import { Currency } from "peal-domain-ads/Money";
import type { NetworkAccountId } from "peal-domain-ads/Network";
import { NetworkUnavailable } from "peal-domain-ads/Placement/NetworkErrors";
import { TimeZone } from "peal-domain-ads/TimeZone";
import type { CreateAdSetInput, ManagedAdSet } from "../Ads/ManagementTypes.ts";
import { type OAuthClient, oauthClientOf } from "./OAuthCode.ts";

/** Resolves an ads network OAuth client from a dedicated env prefix, falling back to a shared one. */
export const adsOAuthClient = (
  primaryPrefix: string,
  fallbackPrefix?: string,
  idSuffix?: string,
  secretSuffix?: string,
): Effect.Effect<OAuthClient | null> =>
  oauthClientOf(primaryPrefix, idSuffix, secretSuffix).pipe(
    Effect.flatMap((primary) =>
      primary !== null || fallbackPrefix === undefined
        ? Effect.succeed(primary)
        : oauthClientOf(fallbackPrefix, idSuffix, secretSuffix),
    ),
    Effect.orElseSucceed(() => null),
  );

export const decodeCurrency = Schema.decodeUnknownOption(Currency);
export const decodeTimeZone = Schema.decodeUnknownOption(TimeZone);

/** Strips an optional `<prefix>:` qualifier from a `NetworkAccountId`. */
export const rawAccountId = (networkAccountId: NetworkAccountId): string => {
  const idx = networkAccountId.indexOf(":");
  return idx === -1 ? networkAccountId : networkAccountId.slice(idx + 1);
};

export const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export const asArray = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value) ? value.map(asRecord) : [];

export const strOf = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : fallback;

export const numOf = (value: unknown, fallback = 0): number => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
};

/** Micro-currency conversion (1 major unit = 1_000_000 micros; 1 minor cent = 10_000 micros). */
export const microsFromMinor = (minor: number): number => Math.round(minor * 10_000);
export const minorFromMicros = (micros: unknown): number => Math.round(numOf(micros, 0) / 10_000);
export const minorFromDecimal = (val: unknown): number => Math.round(numOf(val, 0) * 100);

export const parseIso = (value: unknown): DateTime.Utc | null => {
  const s = strOf(value);
  return s ? Option.getOrNull(DateTime.make(s)) : null;
};

export const toActivePaused = (status: AdWritableStatus): "ACTIVE" | "PAUSED" =>
  status === "active" ? "ACTIVE" : "PAUSED";

/** Maps transport-level `NoAnswer` or `Unreadable` platform failures to `NetworkUnavailable`. */
export const unavailableFromTransport = (
  failed:
    | { readonly _tag: "NoAnswer"; readonly noAnswer: { readonly reason: string | null } }
    | { readonly _tag: "Unreadable" },
): NetworkUnavailable =>
  failed._tag === "NoAnswer"
    ? NetworkUnavailable.make({
        code: failed.noAnswer.reason ?? "noAnswer",
        retryAfterMillis: null,
      })
    : NetworkUnavailable.make({ code: "unreadableAnswer", retryAfterMillis: null });

/** Builds the paused `ManagedAdSet` snapshot returned right after creating an ad set. */
export const createdManagedAdSet = (
  id: string,
  reach: CreateAdSetInput,
  overrides: {
    readonly optimizationGoal?: string | null;
    readonly billingEvent: string | null;
    readonly bidStrategy?: string | null;
  },
): ManagedAdSet => {
  const { budget, campaignId, endsAt, name, startsAt, targeting } = reach;
  return {
    id,
    campaignId,
    name,
    status: "paused",
    optimizationGoal:
      overrides.optimizationGoal === undefined
        ? (reach.optimizationGoal ?? null)
        : overrides.optimizationGoal,
    billingEvent: overrides.billingEvent,
    bidStrategy:
      overrides.bidStrategy === undefined ? (reach.bidStrategy ?? null) : overrides.bidStrategy,
    bidAmount: reach.bidAmount ?? null,
    dailyBudget: budget.type === "daily" ? budget.amount : null,
    lifetimeBudget: budget.type === "lifetime" ? budget.amount : null,
    startsAt,
    endsAt,
    targeting,
  };
};
