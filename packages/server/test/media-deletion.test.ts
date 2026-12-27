import { describe, expect, it } from "@effect/vitest";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { getLocalMedia, putLocalMedia } from "../src/media/LocalMedia.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { eraseWorkspaceCascade } from "../src/workers/ErasureWorker.ts";
import { workspaceMediaDeletionJobId } from "../src/workers/JobIds.ts";
import { runMediaDeletionOnce } from "../src/workers/MediaDeletionWorker.ts";
import {
  CDN_ORIGIN,
  makeFakeS3,
  makeMediaServer,
  PNG_BYTES,
  seedWorkspaceWithKey,
  withoutS3,
  withS3,
} from "./media-harness.ts";

const pngUpload = { byteSize: PNG_BYTES.byteLength, fileName: "leak.png", mimeType: "image/png" };

const PresignBody = Schema.Struct({
  mediaAssetId: Schema.String,
  objectKey: Schema.String,
  publicUrl: Schema.String,
  uploadUrl: Schema.String,
});

const InitiateBody = Schema.Struct({
  data: Schema.Struct({ mediaId: Schema.String, objectKey: Schema.String }),
});

const FromUrlBody = Schema.Struct({ data: Schema.Struct({ mediaId: Schema.String }) });

const LibraryBody = Schema.Struct({
  mediaAssets: Schema.Array(Schema.Struct({ id: Schema.String })),
});

const SOURCE_URL = "https://files.example.com/leak.png";

const bodyOf = <S extends Schema.Decoder<unknown>>(response: Response, schema: S) =>
  Effect.flatMap(
    Effect.promise(() => response.json()),
    Schema.decodeUnknownEffect(schema),
  );

/** A workspace of its own on a server whose storage can be made to fail. */
const startServer = (name: string, config: typeof withS3 | typeof withoutS3 = withS3) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.now());
    const s3 = makeFakeS3();
    const outage = { value: false };
    const server = yield* makeMediaServer({
      config,
      outbound: (request): FakeHttpReply =>
        outage.value
          ? { body: "", status: 503 }
          : (s3.handle(request) ??
            (request.url === SOURCE_URL ? { body: PNG_BYTES, status: 200 } : { status: 404 })),
    });
    const { apiKey, wsId } = yield* seedWorkspaceWithKey({
      scopes: ["workspace:read", "workspace:write"],
      workspaceId: `ws_${name}`,
    }).pipe(Effect.provide(server.services));

    const store = yield* OperationalStore.pipe(Effect.provide(server.services));
    const post = (path: string, body: Schema.Json) =>
      server.request(path, { body, key: apiKey, method: "POST" });
    const send = (command: string, input: Record<string, string | number>) =>
      post(`/v1/${command}`, {
        consistency: "strong",
        input: { ...input, workspaceId: wsId },
      }).pipe(
        Effect.map((response) => {
          expect(response.status).toBe(200);
        }),
      );
    /** Uploads and registers a file as the web app does. */
    const upload = Effect.gen(function* () {
      const response = yield* post("/api/media/presign", {
        byteSize: pngUpload.byteSize,
        filename: pngUpload.fileName,
        mimeType: pngUpload.mimeType,
        workspaceId: wsId,
      });
      const presigned = yield* bodyOf(response, PresignBody);
      yield* send("ReserveMediaUpload", {
        byteSize: pngUpload.byteSize,
        contentType: "image/png",
        fileName: pngUpload.fileName,
        mediaId: presigned.mediaAssetId,
        storageKey: presigned.objectKey,
      });

      return presigned;
    });
    const putInStorage = (objectKey: string) =>
      Effect.sync(() => {
        s3.objects.set(objectKey, { contentType: "image/png", size: pngUpload.byteSize });
      });

    return {
      ...server,
      apiKey,
      deleteMedia: (mediaId: string) => send("DeleteMediaAsset", { mediaId }),
      outage,
      post,
      putInStorage,
      // Requests are handled on the real clock, a moment ahead of the test's.
      runWorker: Effect.andThen(TestClock.adjust("1 minute"), runMediaDeletionOnce()).pipe(
        Effect.provide(server.services),
      ),
      s3,
      store,
      upload,
      wsId,
    };
  });

describe("erasing a workspace", () => {
  it.effect("drops the files it kept in the server's memory, and no other workspace's", () =>
    Effect.gen(function* () {
      const file = { bytes: PNG_BYTES, contentType: "image/png" };
      putLocalMedia({ workspaceId: "ws_erased", mediaAssetId: "med_1", entry: file });
      putLocalMedia({ workspaceId: "ws_erased_not", mediaAssetId: "med_1", entry: file });

      yield* eraseWorkspaceCascade({
        actorUserId: "usr_1",
        workspaceId: WorkspaceId.make("ws_erased"),
      }).pipe(Effect.provide([OperationalStoreMemory, PostHogServiceMemory, MediaStorageMemory]));

      expect(getLocalMedia("ws_erased", "med_1")).toBeUndefined();
      expect(getLocalMedia("ws_erased_not", "med_1")).toEqual(file);
    }),
  );
});

describe("erasing a workspace with an upload address in use", () => {
  it.effect("deletes what the address stored after the erasure, then forgets the workspace", () =>
    Effect.gen(function* () {
      const server = yield* startServer("erased_late");
      const removed = yield* server.upload;
      yield* server.deleteMedia(removed.mediaAssetId);
      const used = yield* server.upload;
      yield* server.putInStorage(used.objectKey);
      yield* eraseWorkspaceCascade({ actorUserId: "usr_1", workspaceId: server.wsId }).pipe(
        Effect.provide(server.services),
      );
      expect(server.s3.objects.size).toBe(0);

      // Both addresses still work for a while, and storage asks nobody.
      yield* server.putInStorage(used.objectKey);
      yield* server.putInStorage(removed.objectKey);
      yield* server.putInStorage("workspaces/ws_other/media/med_1/a.png");
      yield* TestClock.adjust("1 hour");
      const summary = yield* server.runWorker;

      expect(summary).toEqual({ deletedFiles: 2, failedDeletions: 0 });
      expect([...server.s3.objects.keys()]).toEqual(["workspaces/ws_other/media/med_1/a.png"]);
      yield* TestClock.adjust("1 day");
      const due = yield* server.store.claimDueJobs("mediaDeletion");
      expect(due).toEqual([]);
      const lateJob = yield* server.store.getJob(workspaceMediaDeletionJobId(server.wsId));
      expect(lateJob).toBeNull();
    }).pipe(Effect.scoped),
  );
});

describe("deleting a media file", () => {
  it.effect("removes it from storage, and no other file", () =>
    Effect.gen(function* () {
      const server = yield* startServer("delete_one");
      const deleted = yield* server.upload;
      const kept = yield* server.upload;
      yield* server.putInStorage(deleted.objectKey);
      yield* server.putInStorage(kept.objectKey);
      expect(deleted.publicUrl).toBe(`${CDN_ORIGIN}/${deleted.objectKey}`);

      yield* server.deleteMedia(deleted.mediaAssetId);
      const summary = yield* server.runWorker;

      expect([...server.s3.objects.keys()]).toEqual([kept.objectKey]);
      expect(summary).toEqual({ deletedFiles: 1, failedDeletions: 0 });
    }).pipe(Effect.scoped),
  );

  it.effect("is tried again after storage was down", () =>
    Effect.gen(function* () {
      const server = yield* startServer("delete_outage");
      const file = yield* server.upload;
      yield* server.putInStorage(file.objectKey);
      yield* server.deleteMedia(file.mediaAssetId);

      server.outage.value = true;
      const worker = yield* Effect.forkChild(server.runWorker);
      // The storage client itself tries a few times before it gives up.
      while (worker.pollUnsafe() === undefined) {
        yield* TestClock.adjust("10 seconds");
        yield* Effect.promise(() => Bun.sleep(1));
      }
      const failed = yield* Fiber.join(worker);
      expect(failed).toEqual({ deletedFiles: 0, failedDeletions: 1 });
      expect(server.s3.objects.size).toBe(1);

      server.outage.value = false;
      yield* server.runWorker;
      expect(server.s3.objects.size).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect("also removes what an upload address stored after the deletion", () =>
    Effect.gen(function* () {
      const server = yield* startServer("delete_late");
      const file = yield* server.upload;
      yield* server.deleteMedia(file.mediaAssetId);
      yield* server.runWorker;

      yield* server.putInStorage(file.objectKey);
      yield* TestClock.adjust("1 hour");
      yield* server.runWorker;

      expect(server.s3.objects.size).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect("ends the signed link of a file kept in the server's memory", () =>
    Effect.gen(function* () {
      const server = yield* startServer("delete_local", withoutS3);
      const uploadTo = (url: string) =>
        Effect.promise(() =>
          server.handler(
            new Request(`https://api.peal.example${url}`, {
              body: PNG_BYTES,
              headers: { "content-type": "image/png" },
              method: "PUT",
            }),
          ),
        );
      const read = (url: string) =>
        Effect.promise(() => server.handler(new Request(`https://api.peal.example${url}`)));
      const deleted = yield* server.upload;
      const kept = yield* server.upload;
      const unused = yield* server.upload;
      yield* uploadTo(deleted.uploadUrl);
      yield* uploadTo(kept.uploadUrl);
      expect((yield* read(deleted.publicUrl)).status).toBe(200);

      yield* server.deleteMedia(deleted.mediaAssetId);
      yield* server.deleteMedia(unused.mediaAssetId);
      yield* server.runWorker;

      expect((yield* read(deleted.publicUrl)).status).toBe(404);
      expect((yield* read(kept.publicUrl)).status).toBe(200);
      expect((yield* uploadTo(unused.uploadUrl)).status).toBe(409);
    }).pipe(Effect.scoped),
  );
});

const initiate = (server: Effect.Success<ReturnType<typeof startServer>>) =>
  server.post("/v1/media/uploads", pngUpload).pipe(
    Effect.flatMap((response) => bodyOf(response, InitiateBody)),
    Effect.map(({ data }) => data),
  );

/** Uploads a file through the REST API, which registers it without a domain command. */
const uploadOverRest = (server: Effect.Success<ReturnType<typeof startServer>>) =>
  Effect.gen(function* () {
    const upload = yield* initiate(server);
    yield* server.putInStorage(upload.objectKey);
    const completed = yield* server.post(`/v1/media/uploads/${upload.mediaId}/complete`, {});
    expect(completed.status).toBe(200);

    return upload;
  });

describe("deleting a file that no domain command registered", () => {
  const libraryOf = (server: Effect.Success<ReturnType<typeof startServer>>) =>
    server.request(`/api/media/${server.wsId}`, { key: server.apiKey, method: "GET" }).pipe(
      Effect.flatMap((response) => bodyOf(response, LibraryBody)),
      Effect.map(({ mediaAssets }) => mediaAssets.map((asset) => asset.id)),
    );

  it.effect("removes it from the library and from storage, however it was added", () =>
    Effect.gen(function* () {
      const server = yield* startServer("delete_rest");
      const uploaded = yield* uploadOverRest(server);
      const fromUrl = yield* server
        .post("/v1/media/from-url", { fileName: pngUpload.fileName, sourceUrl: SOURCE_URL })
        .pipe(Effect.flatMap((response) => bodyOf(response, FromUrlBody)));
      const cutOff = yield* server
        .post("/api/media/presign", {
          byteSize: pngUpload.byteSize,
          filename: pngUpload.fileName,
          mimeType: pngUpload.mimeType,
          workspaceId: server.wsId,
        })
        .pipe(Effect.flatMap((response) => bodyOf(response, PresignBody)));
      yield* server.putInStorage(cutOff.objectKey);
      const added = [uploaded.mediaId, fromUrl.data.mediaId, cutOff.mediaAssetId];
      const listed = yield* libraryOf(server);
      expect(listed.toSorted()).toEqual(added.toSorted());
      expect(server.s3.objects.size).toBe(3);

      yield* Effect.forEach(added, server.deleteMedia, { concurrency: 1, discard: true });
      const summary = yield* server.runWorker;

      const left = yield* libraryOf(server);
      expect(left).toEqual([]);
      expect(server.s3.objects.size).toBe(0);
      expect(summary).toEqual({ deletedFiles: 3, failedDeletions: 0 });
    }).pipe(Effect.scoped),
  );

  it.effect("answers the same when the deletion is sent again", () =>
    Effect.gen(function* () {
      const server = yield* startServer("delete_rest_again");
      const { mediaId } = yield* uploadOverRest(server);
      const remove = server
        .post("/v1/DeleteMediaAsset", {
          commandId: "delete-once",
          input: { mediaId, workspaceId: server.wsId },
        })
        .pipe(Effect.map((response) => response.status));

      const first = yield* remove;
      const resent = yield* remove;
      yield* server.deleteMedia(mediaId);

      expect([first, resent]).toEqual([200, 200]);
    }).pipe(Effect.scoped),
  );

  it.effect("is only up to the workspace that has the file, whoever used its id", () =>
    Effect.gen(function* () {
      const server = yield* startServer("delete_rest_owner");
      const { mediaId, objectKey } = yield* uploadOverRest(server);
      const other = yield* seedWorkspaceWithKey({
        scopes: ["workspace:read", "workspace:write"],
        workspaceId: "ws_delete_rest_other",
      }).pipe(Effect.provide(server.services));
      const sendAsOther = (command: string, input: Record<string, string | number>) =>
        server
          .request(`/v1/${command}`, {
            body: {
              input: { mediaId, workspaceId: other.wsId, ...input },
            },
            key: other.apiKey,
            method: "POST",
          })
          .pipe(Effect.map((response) => response.status));

      const notTheirs = yield* sendAsOther("DeleteMediaAsset", {});
      const notAllowed = yield* sendAsOther("DeleteMediaAsset", { workspaceId: server.wsId });
      expect([notTheirs, notAllowed]).toEqual([422, 403]);
      const afterRefusals = yield* libraryOf(server);
      expect(afterRefusals).toEqual([mediaId]);

      // Anyone can read the id in the file's public address, and use it in their own workspace.
      const theirKey = `workspaces/${other.wsId}/media/${mediaId}/a.png`;
      const reserved = yield* sendAsOther("ReserveMediaUpload", {
        byteSize: 9,
        contentType: "image/png",
        fileName: "a.png",
        storageKey: theirKey,
      });
      expect(reserved).toBe(200);
      yield* server.putInStorage(theirKey);
      yield* server.deleteMedia(mediaId);
      yield* server.runWorker;

      expect([...server.s3.objects.keys()]).toEqual([theirKey]);
      expect(objectKey).not.toBe(theirKey);
      const theirs = yield* sendAsOther("DeleteMediaAsset", {});
      yield* server.runWorker;
      expect(theirs).toBe(200);
      expect(server.s3.objects.size).toBe(0);
    }).pipe(Effect.scoped),
  );
});

describe("aborting an upload", () => {
  const abort = (server: Effect.Success<ReturnType<typeof startServer>>, mediaId: string) =>
    server.request(`/v1/media/uploads/${mediaId}`, { key: server.apiKey, method: "DELETE" });

  it.effect("removes a file that was already sent", () =>
    Effect.gen(function* () {
      const server = yield* startServer("abort_sent");
      const upload = yield* initiate(server);
      yield* server.putInStorage(upload.objectKey);

      const response = yield* abort(server, upload.mediaId);
      yield* server.runWorker;

      expect(response.status).toBe(200);
      expect(server.s3.objects.size).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a file the library already lists", () =>
    Effect.gen(function* () {
      const server = yield* startServer("abort_listed");
      const upload = yield* initiate(server);
      yield* server.putInStorage(upload.objectKey);
      yield* server.store.saveMediaAsset({
        byteSize: pngUpload.byteSize,
        contentType: "image/png",
        createdAtIso: "2026-12-20T00:00:00.000Z",
        fileName: pngUpload.fileName,
        mediaAssetId: upload.mediaId,
        objectKey: upload.objectKey,
        publicUrl: `${CDN_ORIGIN}/${upload.objectKey}`,
        workspaceId: server.wsId,
      });

      yield* abort(server, upload.mediaId);
      yield* server.runWorker;

      expect([...server.s3.objects.keys()]).toEqual([upload.objectKey]);
    }).pipe(Effect.scoped),
  );
});
