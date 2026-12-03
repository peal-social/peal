import * as DateTime from "effect/DateTime";
import type { Platform } from "./Platform.ts";

// From packages/peal-server/src/analytics/domain/analytics-retention.ts on
// main. The registry (`peal-contract/data-processing`), the privacy policy
// and the docs say the same: change them together.

const day = 24 * 60 * 60_000;

/** How long a platform's metrics are kept, unless its terms say less: two years. */
export const keptForDays = 730;

/**
 * The platforms whose terms cap how long their numbers may be stored:
 * LinkedIn one year (its Marketing API's storage rules for a page's
 * reporting data), Pinterest 90 days (its developer guidelines, and the
 * days its API serves), Google Business Profile 30 days (read nowhere
 * today; the cap waits for the day it is).
 */
export const capDays: Partial<Record<Platform, number>> = {
  googleBusiness: 30,
  linkedin: 365,
  pinterest: 90,
};

/** How many days the metrics read on a platform are kept. */
export const retentionDaysOf = (platform: Platform): number => capDays[platform] ?? keptForDays;

/** When a post's metrics go: its retention counted from when it went live. */
export const expiryOf = (platform: Platform, publishedAt: DateTime.Utc): DateTime.Utc =>
  DateTime.makeUnsafe(DateTime.toEpochMillis(publishedAt) + retentionDaysOf(platform) * day);

/**
 * How long the metrics of a social account that left its workspace are kept: the
 * strictest a platform asks once its user withdraws (YouTube's developer
 * policies, III.D.2, for a revocation made in the client). Until then they
 * are neither refreshed nor reported, and the same platform social account
 * connected to the workspace again takes them back.
 */
export const leftKeptFor = "7 days";
export const leftKeptForMillis = 7 * day;

/**
 * Whether what a platform's numbers were from `since` on is still all kept
 * at `now`: a comparison with a range further back than its retention is
 * unknown, never a growth from nothing.
 */
export const keptSince = (platform: Platform, since: DateTime.Utc, now: DateTime.Utc): boolean =>
  DateTime.toEpochMillis(since) >= DateTime.toEpochMillis(now) - retentionDaysOf(platform) * day;
