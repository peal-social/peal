import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { makeFakeS3, makeMediaServer, seedWorkspaceWithKey, withS3 } from "./media-harness.ts";

const MIB = 1024 * 1024;
/** Two 5 MiB parts and a 2 MiB one. */
const DECLARED_BYTES = 12 * MIB;

const PartsSchema = Schema.Array(
  Schema.Struct({ partNumber: Schema.Int, uploadUrl: Schema.String }),
);

const InitiatedSchema = Schema.Struct({
  data: Schema.Struct({ mediaId: Schema.String, objectKey: Schema.String, parts: PartsSchema }),
});

const ResignedSchema = Schema.Struct({ data: Schema.Struct({ parts: PartsSchema }) });

const readJson = (response: Response) => Effect.promise(() => response.json());

const allParts = [3, 1, 2].map((partNumber) => ({
  etag: `etag-${String(partNumber)}`,
  partNumber,
}));

const startUpload = (workspaceId: string) =>
  Effect.gen(function* () {
    const s3 = makeFakeS3();
    /** Methods storage fails on, before or after doing the work. */
    const failing = { after: "", before: "" };
    const server = yield* makeMediaServer({
      config: withS3,
      outbound: (request) => {
        if (request.method === failing.before) {
          return { status: 503 };
        }
        const reply = s3.handle(request) ?? { status: 404 };

        return request.method === failing.after ? { status: 503 } : reply;
      },
    });
    const { apiKey, wsId } = yield* seedWorkspaceWithKey({
      scopes: ["workspace:read", "workspace:write"],
      workspaceId,
    }).pipe(Effect.provide(server.services));
    const store = yield* OperationalStore.pipe(Effect.provide(server.services));
    const initiated = yield* server
      .request("/v1/media/uploads", {
        body: {
          byteSize: DECLARED_BYTES,
          fileName: "clip.mp4",
          mimeType: "video/mp4",
          multipart: true,
          partSizeBytes: 5 * MIB,
        },
        key: apiKey,
        method: "POST",
      })
      .pipe(Effect.flatMap(readJson));
    const upload = Schema.decodeUnknownSync(InitiatedSchema)(initiated).data;
    const post = (action: string, body: Schema.Json) =>
      server.request(`/v1/media/uploads/${upload.mediaId}/${action}`, {
        body,
        key: apiKey,
        method: "POST",
      });

    return { failing, post, s3, store, upload, wsId };
  });

const signedHeaders = (uploadUrl: string): readonly string[] =>
  (new URL(uploadUrl).searchParams.get("X-Amz-SignedHeaders") ?? "").split(";");

const signatureOf = (uploadUrl: string) => new URL(uploadUrl).searchParams.get("X-Amz-Signature");

describe("multipart upload sizes", () => {
  it.live("signs the length of every part, at the start and when an address is renewed", () =>
    Effect.gen(function* () {
      const { post, upload } = yield* startUpload("ws_parts_signed");
      expect(upload.parts.map((part) => part.partNumber)).toEqual([1, 2, 3]);
      for (const part of upload.parts) {
        expect(signedHeaders(part.uploadUrl)).toContain("content-length");
      }

      const resigned = yield* post("parts/resign", { partNumbers: [3, 1, 3, 1] }).pipe(
        Effect.flatMap(readJson),
      );
      const renewed = Schema.decodeUnknownSync(ResignedSchema)(resigned).data.parts;
      expect(renewed.map((part) => part.partNumber)).toEqual([3, 1]);
      for (const part of renewed) {
        expect(signedHeaders(part.uploadUrl)).toContain("content-length");
        expect(signatureOf(part.uploadUrl)).not.toBeNull();
      }
    }).pipe(Effect.scoped),
  );

  it.live("refuses to sign a part the file doesn't have", () =>
    Effect.gen(function* () {
      const { post } = yield* startUpload("ws_parts_bounded");
      expect((yield* post("parts/resign", { partNumbers: [4] })).status).toBe(400);
      expect((yield* post("parts/resign", { partNumbers: [10_000] })).status).toBe(400);
    }).pipe(Effect.scoped),
  );

  it.live("completes only with each part listed once", () =>
    Effect.gen(function* () {
      const { post, s3, store, upload, wsId } = yield* startUpload("ws_parts_complete");
      s3.nextMultipartSize.value = DECLARED_BYTES;
      const twice = [...allParts.slice(0, 2), { etag: "etag-again", partNumber: 1 }];
      expect((yield* post("complete", { parts: twice })).status).toBe(400);
      expect((yield* post("complete", { parts: allParts.slice(1) })).status).toBe(400);
      expect(
        (yield* post("complete", { parts: [...allParts, { etag: "x", partNumber: 4 }] })).status,
      ).toBe(400);
      expect(s3.completedUploads).toEqual([]);

      expect((yield* post("complete", { parts: allParts })).status).toBe(200);
      const saved = yield* store.getMediaAsset(wsId, upload.mediaId);
      expect(saved?.byteSize).toBe(DECLARED_BYTES);
      expect(s3.objects.has(upload.objectKey)).toBe(true);
    }).pipe(Effect.scoped),
  );

  for (const [label, size] of [
    ["larger", 3 * 1024 * MIB],
    ["smaller", 1 * MIB],
  ] as const) {
    it.live(`deletes an object ${label} than declared and never registers it`, () =>
      Effect.gen(function* () {
        const { post, s3, store, upload, wsId } = yield* startUpload(`ws_parts_${label}`);
        s3.nextMultipartSize.value = size;

        expect((yield* post("complete", { parts: allParts })).status).toBe(400);
        expect(s3.completedUploads).toEqual([upload.objectKey]);
        expect(s3.objects.has(upload.objectKey)).toBe(false);
        const asset = yield* store.getMediaAsset(wsId, upload.mediaId);
        expect(asset).toBeNull();

        // The upload is over: it can't be renewed or completed again.
        expect((yield* post("parts/resign", { partNumbers: [1] })).status).toBe(409);
        expect((yield* post("complete", { parts: allParts })).status).toBe(409);
      }).pipe(Effect.scoped),
    );
  }

  for (const [label, failure] of [
    ["the size can't be read", { after: "", before: "HEAD" }],
    ["the answer to joining the parts is lost", { after: "POST", before: "HEAD" }],
  ] as const) {
    it.live(
      `keeps a correct file when ${label}, and confirms it on the next try`,
      () =>
        Effect.gen(function* () {
          const { failing, post, s3, store, upload, wsId } = yield* startUpload(
            failure.after === "" ? "ws_parts_unread" : "ws_parts_unheard",
          );
          s3.nextMultipartSize.value = DECLARED_BYTES;
          Object.assign(failing, failure);
          const outage = yield* post("complete", { parts: allParts });
          expect(outage.status).toBe(503);
          const outageBody = yield* Effect.promise(() => outage.text());
          expect(outageBody).toContain('"retryable":true');
          expect(s3.objects.has(upload.objectKey)).toBe(true);
          const early = yield* store.getMediaAsset(wsId, upload.mediaId);
          expect(early).toBeNull();

          Object.assign(failing, { after: "", before: "" });
          expect((yield* post("complete", { parts: allParts })).status).toBe(200);
          expect(s3.completedUploads).toEqual([upload.objectKey]);
          const saved = yield* store.getMediaAsset(wsId, upload.mediaId);
          expect(saved?.byteSize).toBe(DECLARED_BYTES);
        }).pipe(Effect.scoped),
      30_000,
    );
  }

  it.live(
    "tries again to delete a wrong file that storage failed to delete",
    () =>
      Effect.gen(function* () {
        const { failing, post, s3, store, upload, wsId } = yield* startUpload("ws_parts_undeleted");
        s3.nextMultipartSize.value = 3 * 1024 * MIB;
        failing.before = "DELETE";
        expect((yield* post("complete", { parts: allParts })).status).toBe(503);
        const early = yield* store.getMediaAsset(wsId, upload.mediaId);
        expect(early).toBeNull();

        failing.before = "";
        expect((yield* post("complete", { parts: allParts })).status).toBe(400);
        expect(s3.objects.has(upload.objectKey)).toBe(false);
        const late = yield* store.getMediaAsset(wsId, upload.mediaId);
        expect(late).toBeNull();
      }).pipe(Effect.scoped),
    30_000,
  );
});
