import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { SqlClient } from "effect/sql/SqlClient";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreLive } from "../src/db/PlatformStore.ts";
import { ensurePlatformTables } from "../src/db/PlatformStoreDdl.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

const withStores = <A, E>(
  effect: Effect.Effect<A, E, OperationalStore | PlatformStore | SqlClient>,
): Promise<A> => {
  const sqlLayer = makePostgresSqlLayer(Redacted.make(postgresUrl ?? ""), 4);

  return Effect.runPromise(
    effect.pipe(
      Effect.provide([
        sqlLayer,
        PlatformStoreLive.pipe(Layer.provide(sqlLayer)),
        OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
      ]),
      Effect.scoped,
    ),
  );
};

describe.skipIf(postgresUrl === undefined || postgresUrl.length === 0)(
  "PostgreSQL media rows",
  () => {
    const suffix = `${String(Date.now())}_${Math.random().toString(36).slice(2, 8)}`;

    test("one of several concurrent writes creates a media row and none replaces it", async () => {
      const workspaceId = `ws_media_${suffix}`;
      await withStores(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const asset = (index: number) => ({
            byteSize: index + 1,
            contentType: "image/png",
            createdAtIso: "2026-12-20T00:00:00.000Z",
            fileName: `file-${String(index)}.png`,
            mediaAssetId: "med_same",
            objectKey: `workspaces/${workspaceId}/media/med_same/file-${String(index)}.png`,
            publicUrl: `https://cdn.peal.example/file-${String(index)}.png`,
            workspaceId,
          });
          const outcomes = yield* Effect.forEach(
            [0, 1, 2, 3],
            (i) => store.saveMediaAsset(asset(i)),
            {
              concurrency: "unbounded",
            },
          );
          expect(outcomes.toSorted()).toEqual(["exists", "exists", "exists", "saved"]);
          const winner = asset(outcomes.indexOf("saved"));
          const stored = store.getMediaAsset(workspaceId, "med_same");
          const afterRace = yield* stored;
          expect(afterRace).toEqual(winner);

          const late = yield* store.saveMediaAsset(asset(9));
          const afterLate = yield* stored;
          expect(late).toBe("exists");
          expect(afterLate).toEqual(winner);

          yield* store.setMediaAssetByteSize(workspaceId, "med_same", 4096);
          const resized = yield* stored;
          expect(resized).toEqual({ ...winner, byteSize: 4096 });
          yield* store.deleteMediaAsset(workspaceId, "med_same");
        }),
      );
    });

    test("an install without part sizes gains the column and keeps its open uploads", async () => {
      await withStores(
        Effect.gen(function* () {
          const sql = yield* SqlClient;
          const platform = yield* PlatformStore;
          const schema = `media_upgrade_${suffix}`;
          const workspaceId = `ws_upgrade_${suffix}`;
          const upgraded = yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`CREATE SCHEMA ${sql(schema)}`;
              yield* sql`SET LOCAL search_path TO ${sql(schema)}`;
              yield* ensurePlatformTables(sql);
              yield* sql`ALTER TABLE peal_upload_sessions DROP COLUMN part_size_bytes`;
              yield* sql`
                INSERT INTO peal_upload_sessions (
                  media_id, workspace_id, object_key, public_url, upload_id, byte_size
                ) VALUES ('med_old', ${workspaceId}, 'k', 'https://cdn.peal.example/k', 'mpu', 10)
              `;

              yield* ensurePlatformTables(sql);
              yield* platform.createUploadSession({
                byteSize: 20,
                mediaId: "med_new",
                objectKey: "k2",
                partSizeBytes: 5 * 1024 * 1024,
                publicUrl: "https://cdn.peal.example/k2",
                uploadId: "mpu2",
                workspaceId,
              });
              const sessions = {
                before: yield* platform.getUploadSession(workspaceId, "med_old"),
                claimed: yield* platform.claimUploadSessionTransition({
                  mediaId: "med_new",
                  targetStatus: "completing",
                  workspaceId,
                }),
              };
              yield* sql`DROP SCHEMA ${sql(schema)} CASCADE`;

              return sessions;
            }),
          );

          expect(Option.getOrThrow(upgraded.before).byteSize).toBe(10);
          expect(Option.getOrThrow(upgraded.before).partSizeBytes).toBeUndefined();
          expect(upgraded.claimed.kind).toBe("claimed");
          if (upgraded.claimed.kind === "claimed") {
            expect(upgraded.claimed.session.partSizeBytes).toBe(5 * 1024 * 1024);
          }
        }),
      );
    });
  },
);
