import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { FolderRecord } from "./FolderRecord.ts";
import { MarkerStore, s3MarkerStore } from "./OwnerMarker.ts";
import { Ownership, OwnershipLive } from "./Ownership.ts";
import { FolderRecordFromConfig, s3Settings } from "./S3Bucket.ts";

/**
 * What handing the media folder to this database would do, read only: the
 * marker there now, and this database's id (if it has one yet) and
 * cluster, which a new marker names. Writes nothing, creates nothing.
 */
export const folderClaim = Effect.gen(function* () {
  const record = yield* FolderRecord;
  const markers = yield* MarkerStore;
  const existing = yield* markers.read;

  return {
    current: Option.flatMap(existing, (read) => read.marker),
    self: yield* record.peek,
    cluster: yield* record.cluster,
  };
});

/**
 * Hands the bucket's media folder to the database the settings name
 * (`PEAL_S3_*`, and `INDEX_DATABASE_URL` or `CLUSTER_DATABASE_URL`), on an
 * operator's word: for a database meant to be the folder's newest truth (a
 * restore confirmed final, a failover, an upgrade of Postgres, a database
 * loaded from a dump, a marker lost). Its deletes and the orphan sweep run
 * again once the marker names it.
 *
 *     bun src/Media/ClaimFolder.ts          # what it would do
 *     bun src/Media/ClaimFolder.ts --yes    # do it
 */
const show = <T>(value: T) =>
  Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Json))(value).pipe(Effect.orDie);
const showIndented = <T>(value: T) =>
  Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Json, { space: 2 }))(value).pipe(
    Effect.orDie,
  );

const main = Effect.gen(function* () {
  const settings = yield* s3Settings;
  if (Option.isNone(settings))
    return yield* Console.error("PEAL_S3_ENDPOINT is not set: there is no bucket to claim.");
  const layer = OwnershipLive.pipe(
    Layer.provideMerge(Layer.mergeAll(s3MarkerStore(settings.value), FolderRecordFromConfig)),
  );
  yield* Effect.gen(function* () {
    const before = yield* folderClaim;
    const summary = yield* showIndented({
      marker: Option.getOrNull(before.current),
      database: Option.getOrNull(before.self),
      cluster: before.cluster,
    });
    yield* Console.log(summary);
    if (!process.argv.includes("--yes"))
      return yield* Console.log(
        "Read only. Run again with --yes to write a marker naming this database.",
      );
    const written = yield* (yield* Ownership).claim;
    yield* Console.log(`The marker now names this database: ${yield* show(written)}`);
  }).pipe(Effect.provide(layer));
});

if (import.meta.main) NodeRuntime.runMain(main);
