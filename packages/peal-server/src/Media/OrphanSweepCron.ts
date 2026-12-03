import * as Cluster from "@alchemy.run/effect-cluster";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Pool } from "../Docker/Peal.ts";
import { indexDatabaseUrl } from "../DrizzleStores.ts";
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
            ),
          ),
        ),
    });
  }),
);

/**
 * The cron, at 23 minutes past each hour; a run more than an hour late (an
 * outage) is skipped, as the next one sweeps the same. The Stack deploys it
 * by providing this Layer.
 */
export default MediaOrphanSweep.make(
  { main: import.meta.url, cron: "23 * * * *", skipIfOlderThan: "1 hour" },
  Effect.gen(function* () {
    const sweep = yield* OrphanSweep;
    return sweep.run.pipe(
      Effect.tap((report) =>
        Effect.logInfo("The media folder's orphan sweep ran").pipe(
          Effect.annotateLogs({ ...report, stopped: Option.getOrNull(report.stopped) }),
        ),
      ),
      Effect.asVoid,
    );
  }).pipe(Effect.provide(Layer.merge(OrphanSweepFromConfig, Pool))),
);
