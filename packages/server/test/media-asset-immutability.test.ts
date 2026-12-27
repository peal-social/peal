import { describe, expect, it } from "@effect/vitest";
import { mediaUploadHeaders } from "@peal/shared/Platforms";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import type { MediaAssetRecord } from "../src/db/OperationalStore.ts";
import {
  makeMediaServer,
  PNG_BYTES,
  seedWorkspaceWithKey,
  withoutS3,
  withS3,
} from "./media-harness.ts";

const PresignedSchema = Schema.Struct({
  headers: Schema.Record(Schema.String, Schema.String),
  mediaAssetId: Schema.String,
  objectKey: Schema.String,
  publicUrl: Schema.String,
  uploadUrl: Schema.String,
});

const readPresigned = (response: Response) =>
  Effect.promise(() => response.json()).pipe(
    Effect.map((body) => Schema.decodeUnknownSync(PresignedSchema)(body)),
  );

const approvedAsset = (workspaceId: string): MediaAssetRecord => ({
  byteSize: 2048,
  contentType: "image/png",
  createdAtIso: "2026-12-20T00:00:00.000Z",
  fileName: "approved.png",
  mediaAssetId: "med_approved",
  objectKey: `workspaces/${workspaceId}/media/med_approved/approved.png`,
  publicUrl: `https://cdn.peal.example/workspaces/${workspaceId}/media/med_approved/approved.png`,
  workspaceId,
});

const draftScopes = ["workspace:read", "workspace:write"] as const;

describe("uploaded media can't be replaced", () => {
  it.live("presigning with the id of an existing file leaves that file as it was", () =>
    Effect.gen(function* () {
      const server = yield* makeMediaServer({ config: withS3 });
      yield* Effect.gen(function* () {
        const store = yield* OperationalStore;
        const { apiKey, wsId } = yield* seedWorkspaceWithKey({
          scopes: draftScopes,
          workspaceId: "ws_immutable_presign",
        });
        yield* store.saveMediaAsset(approvedAsset(wsId));

        const response = yield* server.request("/api/media/presign", {
          body: {
            byteSize: 512,
            filename: "other.png",
            mediaAssetId: "med_approved",
            mimeType: "image/png",
            workspaceId: wsId,
          },
          key: apiKey,
          method: "POST",
        });
        expect(response.status).toBe(200);
        const presigned = yield* readPresigned(response);

        expect(presigned.mediaAssetId).not.toBe("med_approved");
        expect(presigned.objectKey).toContain(`/media/${presigned.mediaAssetId}/`);
        const kept = yield* store.getMediaAsset(wsId, "med_approved");
        expect(kept).toEqual(approvedAsset(wsId));
      }).pipe(Effect.provide(server.services));
    }).pipe(Effect.scoped),
  );

  it.live("an upload address can create the object but never overwrite it", () =>
    Effect.gen(function* () {
      const server = yield* makeMediaServer({ config: withS3 });
      yield* Effect.gen(function* () {
        const { apiKey, wsId } = yield* seedWorkspaceWithKey({
          scopes: draftScopes,
          workspaceId: "ws_immutable_put",
        });
        const web = yield* server
          .request("/api/media/presign", {
            body: {
              byteSize: 512,
              filename: "hero.png",
              mimeType: "image/png",
              workspaceId: wsId,
            },
            key: apiKey,
            method: "POST",
          })
          .pipe(Effect.flatMap(readPresigned));
        const rest = yield* server
          .request("/v1/media/uploads", {
            body: {
              byteSize: 512,
              fileName: "hero.png",
              mimeType: "image/png",
            },
            key: apiKey,
            method: "POST",
          })
          .pipe(Effect.flatMap((response) => Effect.promise(() => response.json())));
        const restUpload = Schema.decodeUnknownSync(
          Schema.Struct({
            data: Schema.Struct({
              headers: Schema.Record(Schema.String, Schema.String),
              uploadUrl: Schema.String,
            }),
          }),
        )(rest).data;

        for (const upload of [web, restUpload]) {
          expect(upload.headers["if-none-match"]).toBe("*");
          // The bucket's CORS rule allows exactly these.
          expect(Object.keys(upload.headers).toSorted()).toEqual(
            [...mediaUploadHeaders].toSorted(),
          );
          // Signed, so storage refuses the upload when the sender leaves the header out.
          const signed = new URL(upload.uploadUrl).searchParams.get("X-Amz-SignedHeaders") ?? "";
          expect(signed.split(";")).toContain("if-none-match");
          expect(signed.split(";")).toContain("content-length");
        }
      }).pipe(Effect.provide(server.services));
    }).pipe(Effect.scoped),
  );

  it.live("local uploads accept one file per presigned id, once, even when sent together", () =>
    Effect.gen(function* () {
      const server = yield* makeMediaServer({ config: withoutS3 });
      yield* Effect.gen(function* () {
        const { apiKey, wsId } = yield* seedWorkspaceWithKey({
          scopes: draftScopes,
          workspaceId: "ws_immutable_local",
        });
        const reserve = server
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
          .pipe(Effect.flatMap(readPresigned));
        const put = (url: string, lastByte: number) =>
          Effect.promise(() =>
            server.handler(
              new Request(new URL(url, "https://api.peal.example").href, {
                body: Uint8Array.from([...PNG_BYTES.slice(0, -1), lastByte]),
                headers: { authorization: `Bearer ${apiKey}`, "content-type": "image/png" },
                method: "PUT",
              }),
            ),
          ).pipe(Effect.map((response) => response.status));
        const lastByteOf = (url: string) =>
          Effect.promise(async () => {
            const response = await server.handler(
              new Request(new URL(url, "https://api.peal.example").href),
            );
            return new Uint8Array(await response.arrayBuffer()).at(-1);
          });

        const first = yield* reserve;
        const plainUrl = `/api/media/local/${wsId}/${first.mediaAssetId}`;
        const together = yield* Effect.forEach(
          [1, 2, 3, 4],
          (lastByte) => put(first.uploadUrl, lastByte),
          { concurrency: "unbounded" },
        );
        expect(together.toSorted((left, right) => left - right)).toEqual([200, 409, 409, 409]);
        const kept = yield* lastByteOf(first.publicUrl);
        expect(kept).toBe(together.indexOf(200) + 1);

        // Neither the signed address nor a member's own credentials can write again.
        const again = yield* Effect.forEach([first.uploadUrl, plainUrl], (url) => put(url, 9), {
          concurrency: 1,
        });
        expect(again).toEqual([409, 409]);
        const afterRetry = yield* lastByteOf(first.publicUrl);
        expect(afterRetry).toBe(kept);

        // An id nobody reserved can't be written either.
        const unreserved = yield* put(`/api/media/local/${wsId}/med_never_reserved`, 9);
        expect(unreserved).toBe(404);

        // Pushing the file out of the in-memory store doesn't free its id.
        for (let index = 0; index < 64; index += 1) {
          const filler = yield* reserve;
          const stored = yield* put(filler.uploadUrl, 5);
          expect(stored).toBe(200);
        }
        const afterEviction = yield* put(first.uploadUrl, 9);
        expect(afterEviction).toBe(409);
      }).pipe(Effect.provide(server.services));
    }).pipe(Effect.scoped),
  );

  it.live("ReserveMediaUpload can't point an existing file at another object", () =>
    Effect.gen(function* () {
      const server = yield* makeMediaServer({ config: withS3 });
      yield* Effect.gen(function* () {
        const store = yield* OperationalStore;
        const { apiKey, wsId } = yield* seedWorkspaceWithKey({
          scopes: draftScopes,
          workspaceId: "ws_immutable_reserve",
        });
        yield* store.saveMediaAsset(approvedAsset(wsId));

        const response = yield* server.request("/v1/ReserveMediaUpload", {
          body: {
            commandId: "cmd_reserve_taken",
            consistency: "strong",
            input: {
              byteSize: 9,
              contentType: "video/mp4",
              fileName: "swapped.mp4",
              mediaId: "med_approved",
              storageKey: `workspaces/${wsId}/media/med_other/swapped.mp4`,
              workspaceId: wsId,
            },
          },
          key: apiKey,
          method: "POST",
        });

        expect(response.status).toBe(403);
        const kept = yield* store.getMediaAsset(wsId, "med_approved");
        expect(kept).toEqual(approvedAsset(wsId));
      }).pipe(Effect.provide(server.services));
    }).pipe(Effect.scoped),
  );
});
