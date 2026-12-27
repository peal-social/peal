import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { decodeJson, makeReviewServer, reviewWorkspaceId } from "./review-harness.ts";

const MediaList = Schema.Struct({
  mediaAssets: Schema.Array(Schema.Struct({ id: Schema.String })),
});

describe("media files looked up by ID", () => {
  it.live("finds a file that is older than the 200 in the media list", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      const save = (
        mediaAssetId: string,
        {
          createdAtIso,
          workspaceId,
        }: { readonly createdAtIso: string; readonly workspaceId: string },
      ) =>
        server.store.saveMediaAsset({
          byteSize: 10,
          contentType: "image/png",
          createdAtIso,
          fileName: `${mediaAssetId}.png`,
          mediaAssetId,
          objectKey: `workspaces/${workspaceId}/media/${mediaAssetId}/${mediaAssetId}.png`,
          publicUrl: `https://media.peal.example/${mediaAssetId}.png`,
          workspaceId,
        });
      yield* save("med_logo", {
        createdAtIso: "2026-01-01T00:00:00.000Z",
        workspaceId: reviewWorkspaceId,
      });
      yield* save("med_other", {
        createdAtIso: "2026-12-02T00:00:00.000Z",
        workspaceId: "ws_other",
      });
      for (let index = 0; index < 200; index += 1) {
        yield* save(`med_${String(index)}`, {
          createdAtIso: "2026-12-01T00:00:00.000Z",
          workspaceId: reviewWorkspaceId,
        });
      }

      const list = (query: string, token = "owner_token") =>
        server.request(`/api/media/${reviewWorkspaceId}${query}`, undefined, token);
      const ids = (query: string) =>
        Effect.gen(function* () {
          const response = yield* list(query);
          expect(response.status).toBe(200);

          return (yield* decodeJson(MediaList, response.text)).mediaAssets.map((asset) => asset.id);
        });

      const newest = yield* ids("");
      expect(newest).toHaveLength(200);
      expect(newest).not.toContain("med_logo");

      // Only this workspace's files, and only the ones asked for.
      const found = yield* ids("?ids=med_logo,med_3,med_other,med_gone,med_logo");
      expect(found).toEqual(["med_logo", "med_3"]);
      const none = yield* ids("?ids=");
      expect(none).toEqual([]);

      const tooMany = Array.from({ length: 101 }, (_, index) => `med_${String(index)}`).join(",");
      expect((yield* list(`?ids=${tooMany}`)).status).toBe(400);
      expect((yield* list("?ids=med_logo", "not_a_session")).status).toBe(401);
    }).pipe(Effect.scoped),
  );

  it.live("loads 20 requested media files in one store lookup", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      const ids = Array.from({ length: 20 }, (_, index) => `m${String(index + 1)}`);
      for (const mediaAssetId of ids) {
        yield* server.store.saveMediaAsset({
          byteSize: 10,
          contentType: "image/png",
          createdAtIso: "2026-12-01T00:00:00.000Z",
          fileName: `${mediaAssetId}.png`,
          mediaAssetId,
          objectKey: `workspaces/${reviewWorkspaceId}/media/${mediaAssetId}/${mediaAssetId}.png`,
          publicUrl: `https://media.peal.example/${mediaAssetId}.png`,
          workspaceId: reviewWorkspaceId,
        });
      }

      let singleLookups = 0;
      let batchLookups = 0;
      const originalGet = server.store.getMediaAsset;
      const originalListByIds = server.store.listMediaAssetsByIds;
      Object.assign(server.store, {
        getMediaAsset: (...args: Parameters<typeof originalGet>) => {
          singleLookups += 1;
          return originalGet(...args);
        },
        listMediaAssetsByIds: (...args: Parameters<typeof originalListByIds>) => {
          batchLookups += 1;
          return originalListByIds(...args);
        },
      });

      const response = yield* server.request(
        `/api/media/${reviewWorkspaceId}?ids=${ids.join(",")}`,
        undefined,
        "owner_token",
      );
      expect(response.status).toBe(200);
      const found = (yield* decodeJson(MediaList, response.text)).mediaAssets.map(
        (asset) => asset.id,
      );
      expect(found).toEqual(ids);
      expect(singleLookups).toBe(0);
      expect(batchLookups).toBe(1);
    }).pipe(Effect.scoped),
  );
});
