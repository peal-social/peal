import * as S3 from "@distilled.cloud/s3";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { AssetIndex } from "peal-domain-media/Asset/AssetIndex";
import { formats } from "peal-domain-media/Asset/Format";
import { isKeySafe } from "peal-domain-media/Asset/Key";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { FolderRecord } from "./FolderRecord.ts";
import { Ownership } from "./Ownership.ts";
import { clientOf, type S3Services, type S3Settings } from "./S3Bucket.ts";

/** One object of the media folder, as the bucket lists it: its key relative to the prefix. */
export interface Listed {
  readonly key: string;
  readonly byteSize: number;
  readonly modifiedAt: DateTime.Utc;
}

/**
 * The media folder's objects, page by page in key order, and the delete
 * the sweep makes once it holds the folder. Nothing outside `media/` under
 * the prefix is ever listed.
 */
export class FolderListing extends Context.Service<
  FolderListing,
  {
    readonly page: (
      after: Option.Option<string>,
      size: number,
    ) => Effect.Effect<{
      readonly objects: ReadonlyArray<Listed>;
      readonly next: Option.Option<string>;
    }>;
    readonly remove: (key: string) => Effect.Effect<void>;
  }
>()("Peal/Media/FolderListing") {}

/** How far the orphan sweep reaches, from the settings. */
export interface SweepSettings {
  /** `PEAL_MEDIA_SWEEPS`: `on` to sweep; off by default, so a stage sweeps only where it is told to. */
  readonly enabled: boolean;
  /** `PEAL_MEDIA_SWEEP_ORPHANS_AFTER`: how old, as the bucket dates it, a file no asset holds must be (a day). */
  readonly orphansAfter: Duration.Duration;
  /** `PEAL_MEDIA_SWEEP_BATCH`: the most one run deletes (500). */
  readonly batch: number;
  /** `PEAL_MEDIA_SWEEP_ORPHANS_LIMIT`: the most orphans one page may hold before the run stops, deleting none of them (100). */
  readonly orphansLimit: number;
}

/**
 * The youngest file the sweep may take: the upload window (seven hours),
 * past which no signed request can still store anything, nor a file be
 * waiting for its asset's events to reach the index.
 */
export const minimumOrphanAge = Duration.hours(7);

/** On a page of at least this many old files, more than this share of orphans stops the run. */
const shareFloor = 50;
const shareLimit = 0.2;

/** How many objects one page lists, and how many pages one run reads at most. */
const pageSize = 1000;
const pagesPerRun = 10;

export const sweepSettings = Effect.gen(function* () {
  const age = yield* Config.Duration("PEAL_MEDIA_SWEEP_ORPHANS_AFTER").pipe(
    Config.withDefault(Duration.days(1)),
  );
  return {
    enabled: (yield* Config.String("PEAL_MEDIA_SWEEPS").pipe(Config.withDefault("off"))) === "on",
    orphansAfter: Duration.isGreaterThanOrEqualTo(age, minimumOrphanAge) ? age : minimumOrphanAge,
    batch: yield* Config.Int("PEAL_MEDIA_SWEEP_BATCH").pipe(Config.withDefault(500)),
    orphansLimit: yield* Config.Int("PEAL_MEDIA_SWEEP_ORPHANS_LIMIT").pipe(Config.withDefault(100)),
  } satisfies SweepSettings;
});

/** What one run did. `stopped` says why it stopped before the end: the folder not this database's, or the breaker. */
export interface SweepReport {
  readonly swept: number;
  readonly bytes: number;
  readonly stopped: Option.Option<
    "foreign" | "restored" | "rewound" | "unmarked" | "contended" | "breaker"
  >;
}

const extensions: ReadonlySet<string> = new Set(
  Object.values(formats).map((format) => format.extension),
);
const keyShape = /^media\/([^/]+)\/([^/.]+)\.([a-z\d]+)$/u;

/** The asset a key names, when it is a key the model writes (`media/<workspace>/<asset>.<extension>`). */
export const assetOfKey = (key: string): Option.Option<MediaAssetId> => {
  const [, workspace, asset, extension] = keyShape.exec(key) ?? [];
  return workspace !== undefined &&
    asset !== undefined &&
    extension !== undefined &&
    isKeySafe(workspace) &&
    isKeySafe(asset) &&
    extensions.has(extension)
    ? Option.some(MediaAssetId.make(asset))
    : Option.none();
};

/**
 * The orphan sweep: deletes the media folder's files no asset holds (none
 * in the index, or a rejected one), once the bucket dates them
 * `orphansAfter` ago, as a URL signed before its asset was deleted can
 * leave, or a delete the folder's marker refused once. It runs only while
 * it holds the folder (`Ownership.hold`, the marker read again before each
 * page), reads at most ten pages a run from where the last one stopped,
 * deletes at most `batch`, and checks each file again just before it goes.
 * A page with more orphans than `orphansLimit`, or than a fifth of 50 old
 * files or more, stops the run before anything on it goes: a database that
 * sees that much of the bucket as unknown is likely not its newest truth
 * (restored to an earlier time, or another's), and an operator looks.
 */
export class OrphanSweep extends Context.Service<
  OrphanSweep,
  { readonly run: Effect.Effect<SweepReport> }
>()("Peal/Media/OrphanSweep") {}

export const orphanSweep = (settings: SweepSettings) =>
  Layer.effect(
    OrphanSweep,
    Effect.gen(function* () {
      const listing = yield* FolderListing;
      const index = yield* AssetIndex;
      const ownership = yield* Ownership;
      const record = yield* FolderRecord;

      const unheld = (objects: ReadonlyArray<Listed>) =>
        Effect.gen(function* () {
          const named = objects.flatMap((object) =>
            Option.match(assetOfKey(object.key), {
              onNone: () => [],
              onSome: (assetId) => [{ object, assetId }],
            }),
          );
          const statuses = yield* index.statuses(named.map(({ assetId }) => assetId));
          return named.filter(({ assetId }) => {
            const status = statuses.get(assetId);
            return status === undefined || status === "rejected";
          });
        });

      const run = Effect.gen(function* () {
        const nothing: SweepReport = { swept: 0, bytes: 0, stopped: Option.none() };
        if (!settings.enabled) return nothing;
        const verdict = yield* ownership.hold;
        if (verdict._tag === "Refused") {
          yield* Effect.logWarning(
            "The orphan sweep did not run: the media folder is not this database's",
          ).pipe(Effect.annotateLogs({ reason: verdict.reason }));
          return { ...nothing, stopped: Option.some(verdict.reason) };
        }
        const before = DateTime.subtractDuration(yield* DateTime.now, settings.orphansAfter);
        let after = yield* record.orphanCursor;
        let swept = 0;
        let bytes = 0;
        for (let pages = 0; pages < pagesPerRun && swept < settings.batch; pages++) {
          if (!(yield* ownership.stillHeld(verdict.marker)))
            return { swept, bytes, stopped: Option.some("contended" as const) };
          const page = yield* listing.page(after, pageSize);
          const old = page.objects.filter((object) =>
            DateTime.isLessThan(object.modifiedAt, before),
          );
          const orphans = yield* unheld(old);
          if (
            orphans.length > settings.orphansLimit ||
            (old.length >= shareFloor && orphans.length > old.length * shareLimit)
          ) {
            yield* Effect.logError(
              "The orphan sweep stopped: a page of the media folder holds more files this database does not know of than a sound one leaves",
            ).pipe(Effect.annotateLogs({ old: old.length, orphans: orphans.length }));
            return { swept, bytes, stopped: Option.some("breaker" as const) };
          }
          for (const { object, assetId } of orphans.slice(0, settings.batch - swept)) {
            // Checked again just before it goes: a file recorded since stays.
            const now = (yield* index.statuses([assetId])).get(assetId);
            if (now === undefined || now === "rejected") {
              yield* listing.remove(object.key);
              swept += 1;
              bytes += object.byteSize;
              yield* Effect.logDebug("Swept an orphan from the media folder").pipe(
                Effect.annotateLogs({ key: object.key }),
              );
            }
          }
          // Where the next page, or the next run, starts: from the beginning once the folder ends.
          after = page.next;
          if (Option.isNone(after)) break;
        }
        yield* record.saveOrphanCursor(after);
        return { swept, bytes, stopped: Option.none() };
      }).pipe(Effect.withSpan("Media.OrphanSweep.run"));

      return OrphanSweep.of({ run });
    }),
  );

/** The media folder of an S3-compatible bucket, listed with the SDK under the prefix. */
export const s3FolderListing = (settings: S3Settings) =>
  Layer.effect(
    FolderListing,
    Effect.gen(function* () {
      const services = yield* Effect.context<S3Services>();
      const Bucket = settings.bucket;
      const run = <A, E, R>(call: Effect.Effect<A, E, R>) =>
        call.pipe(Effect.provide(services), Effect.orDie);
      return FolderListing.of({
        page: (after, size) =>
          run(
            S3.listObjectsV2({
              Bucket,
              Prefix: `${settings.prefix}media/`,
              MaxKeys: size,
              ...Option.match(after, {
                onNone: () => ({}),
                onSome: (key) => ({ StartAfter: `${settings.prefix}${key}` }),
              }),
            }),
          ).pipe(
            Effect.map((listed) => {
              const objects = (listed.Contents ?? []).flatMap((object) =>
                object.Key === undefined || object.LastModified === undefined
                  ? []
                  : [
                      {
                        key: object.Key.slice(settings.prefix.length),
                        byteSize: object.Size ?? 0,
                        modifiedAt: DateTime.fromDateUnsafe(object.LastModified),
                      },
                    ],
              );
              const last = objects.at(-1);
              return {
                objects,
                next:
                  listed.IsTruncated === true && last !== undefined
                    ? Option.some(last.key)
                    : Option.none(),
              };
            }),
          ),
        remove: (key) =>
          run(S3.deleteObject({ Bucket, Key: `${settings.prefix}${key}` })).pipe(Effect.asVoid),
      });
    }),
  ).pipe(Layer.provide(clientOf(settings)));
