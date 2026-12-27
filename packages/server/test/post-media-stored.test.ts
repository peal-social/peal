import { describe, expect, it } from "@effect/vitest";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AuthService } from "../src/auth/AuthService.ts";
import { OperationalStore, OperationalStoreError } from "../src/db/OperationalStore.ts";
import {
  makeFakeS3,
  makeMediaServer,
  PNG_BYTES,
  seedWorkspaceWithKey,
  withoutS3,
  withS3,
} from "./media-harness.ts";

const PresignedSchema = Schema.Struct({
  mediaAssetId: Schema.String,
  objectKey: Schema.String,
  uploadUrl: Schema.String,
});

const RestUploadSchema = Schema.Struct({
  data: Schema.Struct({ mediaId: Schema.String, objectKey: Schema.String }),
});

const start = (input: {
  readonly config: typeof withS3 | typeof withoutS3;
  readonly workspaceId: string;
}) =>
  Effect.gen(function* () {
    const s3 = makeFakeS3();
    const outage = { value: false };
    const server = yield* makeMediaServer({
      config: input.config,
      outbound: (request) =>
        outage.value && request.method === "HEAD"
          ? { status: 503 }
          : (s3.handle(request) ?? { status: 404 }),
    });
    const { apiKey, wsId } = yield* seedWorkspaceWithKey({
      scopes: ["workspace:read", "workspace:write"],
      workspaceId: input.workspaceId,
    }).pipe(Effect.provide(server.services));
    const target = { platform: "linkedin", socialAccountId: "sa_li", targetId: "tgt_li" };
    const sendPost = (
      command: "CreatePost" | "UpdatePost",
      postId: string,
      mediaIds: readonly string[],
      options?: {
        readonly key?: string;
        readonly onlyOverride?: boolean;
        readonly thumbnail?: string;
      },
    ) =>
      server
        .request(`/v1/${command}`, {
          body: {
            commandId: `${command}_${postId}_${mediaIds.join("_")}_${String(Math.random())}`,
            consistency: "strong",
            input: {
              ...(command === "CreatePost" ? { idempotencyKey: `idem_${postId}` } : {}),
              parts: [{ mediaIds: options?.onlyOverride === true ? [] : mediaIds, text: "Hello" }],
              postId,
              targets: [
                options?.onlyOverride === true
                  ? { ...target, overrideParts: [{ mediaIds, text: "Hello" }] }
                  : target,
                ...(options?.thumbnail !== undefined
                  ? [
                      {
                        options: { platform: "youtube", thumbnailMediaId: options.thumbnail },
                        platform: "youtube",
                        socialAccountId: "sa_yt",
                        targetId: "tgt_yt",
                      },
                    ]
                  : []),
              ],
              workspaceId: wsId,
            },
          },
          key: options?.key ?? apiKey,
          method: "POST",
        })
        .pipe(
          Effect.flatMap((response) =>
            Effect.promise(async () => ({ body: await response.text(), status: response.status })),
          ),
        );
    const presign = server
      .request("/api/media/presign", {
        body: {
          byteSize: PNG_BYTES.byteLength,
          filename: "hero.png",
          mimeType: "image/png",
          workspaceId: wsId,
        },
        key: apiKey,
        method: "POST",
      })
      .pipe(
        Effect.flatMap((response) => Effect.promise(() => response.json())),
        Effect.map((body) => Schema.decodeUnknownSync(PresignedSchema)(body)),
      );
    const putInStorage = (objectKey: string) =>
      s3.objects.set(objectKey, { contentType: "image/png", size: PNG_BYTES.byteLength });

    return { apiKey, outage, presign, putInStorage, s3, sendPost, server, wsId };
  });

describe("a post names only files that are already uploaded", () => {
  it.live("refuses an id nobody registered and one whose file hasn't arrived", () =>
    Effect.gen(function* () {
      const { presign, putInStorage, sendPost } = yield* start({
        config: withS3,
        workspaceId: "ws_stored_post",
      });
      const unknown = yield* sendPost("CreatePost", "post_unknown", ["med_later"]);
      expect(unknown.status).toBe(422);
      expect(unknown.body).toContain("MediaFileMissing");
      expect(unknown.body).toContain("med_later");

      const upload = yield* presign;
      expect((yield* sendPost("CreatePost", "post_a", [upload.mediaAssetId])).status).toBe(422);
      expect(
        (yield* sendPost("CreatePost", "post_a", [upload.mediaAssetId], { onlyOverride: true }))
          .status,
      ).toBe(422);

      putInStorage(upload.objectKey);
      expect((yield* sendPost("CreatePost", "post_a", [upload.mediaAssetId])).status).toBe(200);

      const second = yield* presign;
      const both = [upload.mediaAssetId, second.mediaAssetId];
      expect((yield* sendPost("UpdatePost", "post_a", both)).status).toBe(422);
      putInStorage(second.objectKey);
      expect((yield* sendPost("UpdatePost", "post_a", both)).status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("checks the cover image of a video too", () =>
    Effect.gen(function* () {
      const { presign, putInStorage, sendPost } = yield* start({
        config: withS3,
        workspaceId: "ws_stored_cover",
      });
      const upload = yield* presign;
      const create = sendPost("CreatePost", "post_cover", [], { thumbnail: upload.mediaAssetId });
      const refused = yield* create;
      expect(refused.status).toBe(422);
      expect(refused.body).toContain(upload.mediaAssetId);

      putInStorage(upload.objectKey);
      expect((yield* create).status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("doesn't take a finished upload's word for it", () =>
    Effect.gen(function* () {
      const { apiKey, putInStorage, sendPost, server } = yield* start({
        config: withS3,
        workspaceId: "ws_stored_rest",
      });
      const { data: upload } = yield* server
        .request("/v1/media/uploads", {
          body: {
            byteSize: 512,
            fileName: "hero.png",
            mimeType: "image/png",
          },
          key: apiKey,
          method: "POST",
        })
        .pipe(
          Effect.flatMap((response) => Effect.promise(() => response.json())),
          Effect.map((body) => Schema.decodeUnknownSync(RestUploadSchema)(body)),
        );
      const completed = yield* server.request(`/v1/media/uploads/${upload.mediaId}/complete`, {
        body: {},
        key: apiKey,
        method: "POST",
      });
      expect(completed.status).toBe(200);
      expect((yield* sendPost("CreatePost", "post_rest", [upload.mediaId])).status).toBe(422);

      putInStorage(upload.objectKey);
      expect((yield* sendPost("CreatePost", "post_rest", [upload.mediaId])).status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("refuses a deleted file", () =>
    Effect.gen(function* () {
      const { presign, putInStorage, sendPost, server, wsId } = yield* start({
        config: withS3,
        workspaceId: "ws_stored_deleted",
      });
      const upload = yield* presign;
      putInStorage(upload.objectKey);
      yield* Effect.gen(function* () {
        const store = yield* OperationalStore;
        yield* store.deleteMediaAsset(wsId, upload.mediaAssetId);
      }).pipe(Effect.provide(server.services));
      expect((yield* sendPost("CreatePost", "post_deleted", [upload.mediaAssetId])).status).toBe(
        422,
      );
    }).pipe(Effect.scoped),
  );

  it.live(
    "asks to try again when storage doesn't answer",
    () =>
      Effect.gen(function* () {
        const { outage, presign, putInStorage, sendPost } = yield* start({
          config: withS3,
          workspaceId: "ws_stored_outage",
        });
        const upload = yield* presign;
        putInStorage(upload.objectKey);
        outage.value = true;
        const refused = yield* sendPost("CreatePost", "post_outage", [upload.mediaAssetId]);
        expect(refused.status).toBe(503);
        expect(refused.body).toContain("MediaCheckUnavailable");
        outage.value = false;
        expect((yield* sendPost("CreatePost", "post_outage", [upload.mediaAssetId])).status).toBe(
          200,
        );
      }).pipe(Effect.scoped),
    20_000,
  );

  it.live("checks files kept by the server itself", () =>
    Effect.gen(function* () {
      const { apiKey, presign, sendPost, server } = yield* start({
        config: withoutS3,
        workspaceId: "ws_stored_local",
      });
      const upload = yield* presign;
      expect((yield* sendPost("CreatePost", "post_local", [upload.mediaAssetId])).status).toBe(422);
      const put = yield* Effect.promise(() =>
        server.handler(
          new Request(new URL(upload.uploadUrl, "https://api.peal.example").href, {
            body: PNG_BYTES,
            headers: { authorization: `Bearer ${apiKey}`, "content-type": "image/png" },
            method: "PUT",
          }),
        ),
      );
      expect(put.status).toBe(200);
      expect((yield* sendPost("CreatePost", "post_local", [upload.mediaAssetId])).status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("doesn't tell another workspace which files exist", () =>
    Effect.gen(function* () {
      const { presign, putInStorage, sendPost, server } = yield* start({
        config: withS3,
        workspaceId: "ws_stored_private",
      });
      const upload = yield* presign;
      putInStorage(upload.objectKey);
      yield* Effect.gen(function* () {
        const auth = yield* AuthService;
        yield* auth.registerApiKey({
          apiKeyId: ApiKeyId.make("key_outsider"),
          revoked: false,
          role: "owner",
          scopes: ["workspace:read", "workspace:write"],
          secret: "peal_sk_outsider",
          userId: UserId.make("usr_outsider"),
          workspaceId: WorkspaceId.make("ws_outsider"),
        });
      }).pipe(Effect.provide(server.services));
      const key = "peal_sk_outsider";
      const known = yield* sendPost("CreatePost", "post_x", [upload.mediaAssetId], { key });
      const unknown = yield* sendPost("CreatePost", "post_x", ["med_none"], { key });
      expect(known.status).toBe(403);
      expect(unknown).toEqual(known);
    }).pipe(Effect.scoped),
  );

  it.live("loads all media files for a post in one batched store lookup", () =>
    Effect.gen(function* () {
      const { presign, putInStorage, sendPost, server } = yield* start({
        config: withS3,
        workspaceId: "ws_stored_batch",
      });
      const uploads = yield* Effect.forEach([0, 1, 2, 3], () => presign, { concurrency: 1 });
      for (const upload of uploads) {
        putInStorage(upload.objectKey);
      }

      const store = yield* OperationalStore.pipe(Effect.provide(server.services));
      let singleLookups = 0;
      let batchLookups = 0;
      const originalGet = store.getMediaAsset;
      const originalListByIds = store.listMediaAssetsByIds;
      Object.assign(store, {
        getMediaAsset: (...args: Parameters<typeof originalGet>) => {
          singleLookups += 1;
          return originalGet(...args);
        },
        listMediaAssetsByIds: (...args: Parameters<typeof originalListByIds>) => {
          batchLookups += 1;
          return originalListByIds(...args);
        },
      });

      const mediaIds = uploads.slice(0, 3).map((upload) => upload.mediaAssetId);
      const thumbnail = uploads[3]?.mediaAssetId;
      const created = yield* sendPost(
        "CreatePost",
        "post_batch",
        mediaIds,
        thumbnail !== undefined ? { thumbnail } : {},
      );
      expect(created.status).toBe(200);
      expect(singleLookups).toBe(0);
      expect(batchLookups).toBe(1);

      singleLookups = 0;
      batchLookups = 0;
      const updated = yield* sendPost(
        "UpdatePost",
        "post_batch",
        mediaIds,
        thumbnail !== undefined ? { thumbnail } : {},
      );
      expect(updated.status).toBe(200);
      expect(singleLookups).toBe(0);
      expect(batchLookups).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.live("asks to try again when the media catalog store fails", () =>
    Effect.gen(function* () {
      const { presign, putInStorage, sendPost, server } = yield* start({
        config: withS3,
        workspaceId: "ws_stored_store_outage",
      });
      const upload = yield* presign;
      putInStorage(upload.objectKey);

      const store = yield* OperationalStore.pipe(Effect.provide(server.services));
      const originalListByIds = store.listMediaAssetsByIds;
      Object.assign(store, {
        listMediaAssetsByIds: () =>
          Effect.fail(new OperationalStoreError({ reason: "database connection lost" })),
      });
      const refused = yield* sendPost("CreatePost", "post_store_outage", [upload.mediaAssetId]);
      expect(refused.status).toBe(503);
      expect(refused.body).toContain("MediaCheckUnavailable");

      Object.assign(store, { listMediaAssetsByIds: originalListByIds });
      expect(
        (yield* sendPost("CreatePost", "post_store_outage", [upload.mediaAssetId])).status,
      ).toBe(200);
    }).pipe(Effect.scoped),
  );
});
