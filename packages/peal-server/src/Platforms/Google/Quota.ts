import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

// The YouTube Data API's quotas are the server's Google project's, shared
// by every channel and workspace, and reset at midnight Pacific Time. The
// server keeps its own ledger of what it spends a Pacific day on what
// Google counts apart (uploads, in the Video Uploads bucket) or on what
// costs much of the general quota (a custom thumbnail, about 50 units;
// comment reads, one a page), so one workspace cannot spend the day of
// every other, and a day YouTube said was spent is not asked again.

const pacific = DateTime.zoneMakeNamedUnsafe("America/Los_Angeles");

/** The day YouTube counts `now` in, Pacific Time, as `YYYY-MM-DD`. */
export const quotaDayOf = (now: DateTime.Utc): string =>
  DateTime.formatIsoDate(DateTime.setZone(now, pacific));

/** How long until YouTube's quotas reset after `now`: the next Pacific midnight. */
export const untilQuotaReset = (now: DateTime.Utc): Duration.Duration => {
  const midnight = DateTime.add(DateTime.startOf(DateTime.setZone(now, pacific), "day"), {
    days: 1,
  });
  return Duration.millis(
    Math.max(0, DateTime.toEpochMillis(midnight) - DateTime.toEpochMillis(now)),
  );
};

/** The ledger's buckets: the Video Uploads bucket, custom thumbnails, comment reads. */
export const quotaBuckets = {
  uploads: "youtube.videoUploads",
  thumbnails: "youtube.thumbnails",
  comments: "youtube.comments",
} as const;

/**
 * The units spent a Pacific day, by bucket, across the server's runners:
 * Postgres in the server (`platforms.quota_days`), memory in tests and the
 * local entry. A ledger that does not answer spends nothing.
 */
export class QuotaLedger extends Context.Service<
  QuotaLedger,
  {
    /** Spends `units` if the day's `allowance` has room: whether it did. */
    readonly spend: (spending: {
      readonly bucket: string;
      readonly day: string;
      readonly units: number;
      readonly allowance: number;
    }) => Effect.Effect<boolean>;
    /** Marks the day spent, as Google said: nothing more is spent before the next. */
    readonly exhaust: (spending: {
      readonly bucket: string;
      readonly day: string;
      readonly allowance: number;
    }) => Effect.Effect<void>;
    /**
     * Forgets the rows of the buckets named `bucketPrefix…` whose day sorts
     * before `before` (each user of the ledger writes its days so they
     * sort: a date, an hour, a second since the epoch): what the hourly
     * prune (`Jobs.ts` `quotaPrune`) drops once it can no longer count.
     */
    readonly prune: (older: {
      readonly bucketPrefix: string;
      readonly before: string;
    }) => Effect.Effect<void>;
  }
>()("Peal/Platforms/QuotaLedger") {}

export const MemoryQuotaLedger = Layer.sync(QuotaLedger, () => {
  const spent = new Map<string, number>();
  const keyOf = (bucket: string, day: string) => `${bucket}\n${day}`;
  return QuotaLedger.of({
    spend: ({ bucket, day, units, allowance }) =>
      Effect.sync(() => {
        const key = keyOf(bucket, day);
        const now = spent.get(key) ?? 0;
        if (now + units > allowance) return false;
        spent.set(key, now + units);
        return true;
      }),
    exhaust: ({ bucket, day, allowance }) =>
      Effect.sync(() => {
        const key = keyOf(bucket, day);
        spent.set(key, Math.max(spent.get(key) ?? 0, allowance));
      }),
    prune: ({ bucketPrefix, before }) =>
      Effect.sync(() => {
        for (const key of spent.keys()) {
          const [bucket = "", day = ""] = key.split("\n");
          if (bucket.startsWith(bucketPrefix) && day < before) spent.delete(key);
        }
      }),
  });
});

/** Spends from the day `now` falls in. */
export const spendToday = (
  quota: QuotaLedger["Service"],
  bucket: string,
  allowance: number,
  units = 1,
) =>
  Effect.flatMap(DateTime.now, (now) =>
    quota.spend({ bucket, day: quotaDayOf(now), units, allowance }),
  );

/** Marks the day `now` falls in spent. */
export const exhaustToday = (quota: QuotaLedger["Service"], bucket: string, allowance: number) =>
  Effect.flatMap(DateTime.now, (now) => quota.exhaust({ bucket, day: quotaDayOf(now), allowance }));
