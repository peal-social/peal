import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Currency } from "peal-domain-ads/Money";
import type { NetworkAccountId } from "peal-domain-ads/Network";
import {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "peal-domain-ads/Placement/NetworkErrors";
import type { Campaign, InsightDay, Snapshot } from "peal-domain-ads/Reads/Insights";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { noAnswerOf } from "../Platforms/SdkHttp.ts";
import type {
  ManagementReads,
  ManagementWrites,
  NetworkManagementAdapter,
} from "./ManagementTypes.ts";
import type { NetworkAdapter } from "./NetworkAdapter.ts";

export const decodeCurrency = Schema.decodeUnknownOption(Currency);
export const decodeTimeZone = Schema.decodeUnknownOption(TimeZone);

/** Strips the `<network>:` prefix from a `NetworkAccountId`. */
export const rawAccountId = (networkAccountId: NetworkAccountId): string => {
  const idx = networkAccountId.indexOf(":");
  return idx === -1 ? networkAccountId : networkAccountId.slice(idx + 1);
};

export type WireValue =
  | null
  | undefined
  | boolean
  | number
  | string
  | ReadonlyArray<WireValue>
  | WireRecord;

export interface WireRecord {
  readonly [key: string]: WireValue;
}

export const asRecord = <T>(value: T): WireRecord =>
  Predicate.isReadonlyObject(value) ? (value as WireRecord) : {};

export const asArray = <T>(value: T): ReadonlyArray<WireRecord> =>
  Array.isArray(value) ? value.map(asRecord) : [];

export const strOf = (value: WireValue, fallback = ""): string => {
  if (Predicate.isString(value)) return value;
  if (Predicate.isNumber(value)) return String(value);
  return fallback;
};

export const numOf = (value: WireValue, fallback = 0): number => {
  if (Predicate.isNumber(value) && Number.isFinite(value)) return value;
  if (Predicate.isString(value)) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
};

/** Micro-currency conversion (1 major unit = 1_000_000 micros; 1 minor cent = 10_000 micros). */
export const microsFromMinor = (minor: number): number => Math.round(minor * 10_000);
export const minorFromMicros = (micros: WireValue): number => Math.round(numOf(micros, 0) / 10_000);
export const minorFromDecimal = (value: WireValue): number => Math.round(numOf(value, 0) * 100);

export const parseIso = (value: WireValue): DateTime.Utc | null => {
  const s = strOf(value);
  return s ? Option.getOrNull(DateTime.make(s)) : null;
};

/** Maps a distilled SDK or `PlatformHttp` error to `ManagementReads`. */
export const toSdkReadError = (
  cause: unknown,
  onTag?: (tag: string, cause: unknown) => ManagementReads | undefined,
): ManagementReads => {
  const noAnswer = noAnswerOf(cause);
  if (noAnswer !== undefined) {
    return NetworkUnavailable.make({ code: noAnswer.reason ?? "noAnswer", retryAfterMillis: null });
  }
  if (Predicate.hasProperty(cause, "_tag")) {
    const tag = String(cause._tag);
    const custom = onTag?.(tag, cause);
    if (custom !== undefined) return custom;
    if (tag === "Unauthorized") return TokenRejected.make({});
    if (tag === "Forbidden") return NetworkRefused.make({ code: "forbidden", kind: "permission" });
    if (tag === "NotFound") return NetworkRefused.make({ code: "objectNotFound", kind: "other" });
    if (tag === "TooManyRequests") {
      return NetworkUnavailable.make({ code: "rate_limited", retryAfterMillis: null });
    }
    if (tag === "BadRequest" || tag === "UnprocessableEntity") {
      return NetworkRefused.make({ code: tag.toLowerCase(), kind: "other" });
    }
    if (tag === "ServiceUnavailable" || tag === "InternalServerError" || tag === "GatewayTimeout") {
      return NetworkUnavailable.make({ code: tag.toLowerCase(), retryAfterMillis: null });
    }
  }
  return NetworkUnavailable.make({ code: "network_error", retryAfterMillis: null });
};

/** Maps a distilled SDK or `PlatformHttp` write error to `ManagementWrites`, flagging lost responses as `OutcomeUnknown`. */
export const toSdkWriteError = (
  cause: unknown,
  onTag?: (tag: string, cause: unknown) => ManagementReads | undefined,
): ManagementWrites => {
  const noAnswer = noAnswerOf(cause);
  if (noAnswer !== undefined && noAnswer.sent === "lost") {
    return OutcomeUnknown.make({});
  }
  return toSdkReadError(cause, onTag);
};

/**
 * Shared `NetworkAdapter` bridge (`find`, `setRunning`, `isRunning`, `read`)
 * backed by an adapter's `NetworkManagementAdapter`.
 */
export const managementBridge = (
  management: NetworkManagementAdapter,
  options: { readonly insightsLevel: "account" | "campaign" | null },
): Pick<NetworkAdapter, "find" | "setRunning" | "isRunning" | "read" | "management"> => ({
  // No remote lookup by boost name: report Unknown so retries never double-create paid objects.
  find: () => Effect.succeed({ _tag: "Unknown" } as const),

  setRunning: (reach) =>
    management.setCampaignStatus!({
      networkAccountId: reach.networkAccountId,
      token: reach.token,
      campaignId: reach.objectId,
      status: reach.running ? "active" : "paused",
    }).pipe(Effect.asVoid),

  isRunning: (reach) =>
    management.getCampaign!({
      networkAccountId: reach.networkAccountId,
      token: reach.token,
      campaignId: reach.objectId,
    }).pipe(
      Effect.map((c) =>
        c === null
          ? ({ _tag: "Unknown" } as const)
          : ({ _tag: "Found", running: c.status === "active" } as const),
      ),
      Effect.orElseSucceed(() => ({ _tag: "Unknown" }) as const),
    ),

  read: (reach) =>
    Effect.gen(function* () {
      const list = yield* management.listCampaigns!(reach);
      const campaigns: ReadonlyArray<Campaign> = list.items.map((c) => {
        let status: Campaign["status"] = "other";
        if (c.status === "active") status = "active";
        else if (c.status === "paused") status = "paused";
        return { campaignId: c.id, name: c.name, status };
      });
      if (options.insightsLevel === null) {
        const snapshot: Snapshot = { campaigns, days: [], complete: true };
        return snapshot;
      }
      const now = yield* DateTime.now;
      const until = DateTime.formatIsoDateUtc(now);
      const rows = yield* management.queryInsights!({
        ...reach,
        level: options.insightsLevel,
        since: reach.since,
        until,
        breakdowns: [],
        currency: "USD",
      });

      const days: ReadonlyArray<InsightDay> = rows.flatMap((r) =>
        r.objectId === null || r.day === null
          ? []
          : [
              {
                objectId: r.objectId,
                day: r.day,
                spend: r.spend,
                impressions: r.impressions,
                reach: r.reach,
                clicks: r.clicks,
                results: r.results,
              },
            ],
      );
      const snapshot: Snapshot = { campaigns, days, complete: true };
      return snapshot;
    }),

  management,
});
