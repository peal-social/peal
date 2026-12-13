import * as Cluster from "@alchemy.run/effect-cluster";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import { oncePerProcess } from "../Docker/OncePerProcess.ts";
import { Pool } from "../Docker/Peal.ts";
import { IndexDrizzle, indexDatabaseUrl } from "../DrizzleStores.ts";
import { cronLastSuccess, recordCronRun } from "../Jobs.ts";
import { DrizzleAssetIndex } from "./DrizzleAssetIndex.ts";
import { OrphanSweep, orphanSweep, s3FolderListing, sweepSettings } from "./OrphanSweep.ts";
import { FolderRecordFromConfig, s3Ownership, s3Settings } from "./S3Bucket.ts";

/** The media folder's orphan sweep, hourly, on the cluster's runners: once per hour across the cluster. */
export class MediaOrphanSweep extends Cluster.Cron<MediaOrphanSweep>()("MediaOrphanSweep") {}

/**
 * What a run needs, from the settings: the bucket (`PEAL_S3_*`), the index
 * and this database's record on the index's Postgres, and the sweep's own
 * settings (`PEAL_MEDIA_SWEEPS` and the others). Without a bucket, a run
 * does nothing.
 */
export const OrphanSweepFromConfig = Layer.unwrap(
  Effect.gen(function* () {
    const s3 = yield* s3Settings;
    const settings = yield* sweepSettings;

    return Option.match(s3, {
      onNone: () =>
        Layer.succeed(
          OrphanSweep,
          OrphanSweep.of({ run: Effect.succeed({ swept: 0, bytes: 0, stopped: Option.none() }) }),
        ),
      onSome: (bucket) =>
        orphanSweep(settings).pipe(
          Layer.provide(
            Layer.mergeAll(
              s3FolderListing(bucket),
              DrizzleAssetIndex(indexDatabaseUrl),
              s3Ownership(bucket),
              FolderRecordFromConfig,
            ).pipe(Layer.provide(IndexDrizzle)),
          ),
        ),
    });
  }),
);

/**
 * One run of the orphan sweep: builds its layer inside the run's own scope
 * (never in the cron's Construction phase, whose scope closes before the
 * first scheduled run and would interrupt every Postgres call).
 */
export const runOrphanSweep = <E>(layer: Layer.Layer<OrphanSweep, E>) =>
  Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis;
    return yield* Effect.gen(function* () {
      const sweep = yield* OrphanSweep;
      const report = yield* sweep.run;
      const ended = yield* Clock.currentTimeMillis;
      const now = yield* DateTime.now;
      yield* Effect.all(
        [
          Effect.logInfo("The media folder's orphan sweep ran").pipe(
            Effect.annotateLogs({ ...report, stopped: Option.getOrNull(report.stopped) }),
          ),
          Metric.update(
            Metric.withAttributes(cronLastSuccess, { cron: "mediaOrphanSweep" }),
            Math.floor(DateTime.toEpochMillis(now) / 1000),
          ),
          recordCronRun("mediaOrphanSweep", "ok", Math.max(0, ended - started)),
        ],
        { concurrency: 1, discard: true },
      );
    }).pipe(
      Effect.provide(layer),
      Effect.tapCause(() =>
        Effect.flatMap(Clock.currentTimeMillis, (ended) =>
          recordCronRun("mediaOrphanSweep", "failed", Math.max(0, ended - started)),
        ),
      ),
      Effect.catchCause((cause) => Effect.logWarning("The job mediaOrphanSweep failed", cause)),
      Effect.asVoid,
    );
  });

/**
 * The cron, at 23 minutes past each hour; a run more than an hour late (an
 * outage) is skipped, as the next one sweeps the same. The Stack deploys it
 * by providing this Layer.
 */
export default MediaOrphanSweep.make(
  { main: import.meta.url, cron: "23 * * * *", skipIfOlderThan: "1 hour" },
  OrphanSweepFromConfig.pipe(oncePerProcess, runOrphanSweep, Effect.succeed, Effect.provide(Pool)),
);
