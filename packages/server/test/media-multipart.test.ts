import { describe, expect, it } from "bun:test";
import { InitiateMediaUploadDto, MediaReadyDto } from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import {
  isSafeMediaObjectKey,
  MediaStorage,
  MediaStorageMemory,
  sanitizeFilename,
} from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { JPEG_BYTES } from "./media-harness.ts";

const wsId = WorkspaceId.make("ws_media_1");
const ownerId = UserId.make("usr_media_owner");

const InitResponseSchema = Schema.Struct({ data: InitiateMediaUploadDto });

const ResignResponseSchema = Schema.Struct({
  data: Schema.Struct({
    parts: Schema.Array(Schema.Struct({ partNumber: Schema.Int, uploadUrl: Schema.String })),
  }),
});

const ReadyResponseSchema = Schema.Struct({ data: MediaReadyDto });

const FromUrlResponseSchema = Schema.Struct({
  data: Schema.Struct({
    mediaId: Schema.String,
    objectKey: Schema.String,
    publicUrl: Schema.String,
    status: Schema.Literal("ready"),
  }),
});

const makeServerLayer = (onOpStore?: (store: OperationalStore["Service"]) => void) => {
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory();

  const infra = Layer.mergeAll(
    AuthServiceMemory,
    MailerMemory,
    OperationalStoreMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    PublicHttpFake(() => ({ body: JPEG_BYTES, status: 200 })),
    ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
  );

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    payments.layer,
    dispatcher.layer,
    executor.layer,
  ).pipe(Layer.provide(infra));

  const runtimeWithAuth = Layer.mergeAll(
    infra,
    externals,
    runtime.layer.pipe(Layer.provide(externals)),
  );

  const seed = Layer.effectDiscard(
    Effect.gen(function* () {
      const auth = yield* AuthService;
      if (onOpStore !== undefined) {
        const opStore = yield* OperationalStore;
        onOpStore(opStore);
      }
      yield* auth.registerApiKey({
        apiKeyId: ApiKeyId.make("key_media_1"),
        revoked: false,
        role: "owner",
        scopes: ["workspace:read", "workspace:write"],
        secret: "sk_media_1",
        userId: ownerId,
        workspaceId: wsId,
      });
    }),
  ).pipe(Layer.provide(runtimeWithAuth));

  return Layer.mergeAll(PealServerRoutes, seed).pipe(Layer.provide(runtimeWithAuth));
};

describe("PR #4 Zero-buffering S3 multipart & URL media uploads", () => {
  it("handles single PUT, >90 MiB S3 multipart upload, part re-signing, completion, abort, and SSRF protection", async () => {
    const { dispose, handler } = HttpRouter.toWebHandler(makeServerLayer());

    try {
      // Single PUT for <= 90 MiB image
      const single = await handler(
        new Request("https://api.peal.example/v1/media/uploads", {
          body: JSON.stringify({
            byteSize: 2 * 1024 * 1024,
            fileName: "hero.jpg",
            mimeType: "image/jpeg",
          }),
          headers: { authorization: "Bearer sk_media_1", "content-type": "application/json" },
          method: "POST",
        }),
      );
      expect(single.status).toBe(200);
      const singleBody = Schema.decodeUnknownSync(InitResponseSchema)(await single.json());
      expect(singleBody.data.uploadMode).toBe("single_put");
      expect(singleBody.data.uploadUrl).toContain("workspaces/ws_media_1/media/");
      expect(isSafeMediaObjectKey(singleBody.data.objectKey, "ws_media_1")).toBe(true);

      // Multipart for > 90 MiB video (140 MiB @ 64 MiB parts -> 3 parts)
      const multi = await handler(
        new Request("https://api.peal.example/v1/media/uploads", {
          body: JSON.stringify({
            byteSize: 140 * 1024 * 1024,
            fileName: "launch-reel.mp4",
            mimeType: "video/mp4",
            partSizeBytes: 64 * 1024 * 1024,
          }),
          headers: { authorization: "Bearer sk_media_1", "content-type": "application/json" },
          method: "POST",
        }),
      );
      expect(multi.status).toBe(200);
      const multiBody = Schema.decodeUnknownSync(InitResponseSchema)(await multi.json());
      expect(multiBody.data.uploadMode).toBe("s3_multipart");
      expect(multiBody.data.parts?.length).toBe(3);

      // Re-sign part 2
      const resigned = await handler(
        new Request(
          `https://api.peal.example/v1/media/uploads/${multiBody.data.mediaId}/parts/resign`,
          {
            body: JSON.stringify({ partNumbers: [2] }),
            headers: { authorization: "Bearer sk_media_1", "content-type": "application/json" },
            method: "POST",
          },
        ),
      );
      expect(resigned.status).toBe(200);
      const resignedBody = Schema.decodeUnknownSync(ResignResponseSchema)(await resigned.json());
      expect(resignedBody.data.parts[0]?.partNumber).toBe(2);
      expect(resignedBody.data.parts[0]?.uploadUrl).toContain("partNumber=2");

      // Complete multipart with part ETags
      const completed = await handler(
        new Request(
          `https://api.peal.example/v1/media/uploads/${multiBody.data.mediaId}/complete`,
          {
            body: JSON.stringify({
              parts: [
                { etag: '"etag-1"', partNumber: 1 },
                { etag: '"etag-2"', partNumber: 2 },
                { etag: '"etag-3"', partNumber: 3 },
              ],
            }),
            headers: { authorization: "Bearer sk_media_1", "content-type": "application/json" },
            method: "POST",
          },
        ),
      );
      expect(completed.status).toBe(200);
      const completedBody = Schema.decodeUnknownSync(ReadyResponseSchema)(await completed.json());
      expect(completedBody.data.status).toBe("ready");

      // Abort a pending multipart upload
      const abortInit = await handler(
        new Request("https://api.peal.example/v1/media/uploads", {
          body: JSON.stringify({
            byteSize: 10 * 1024 * 1024,
            fileName: "draft.mp4",
            mimeType: "video/mp4",
            multipart: true,
          }),
          headers: { authorization: "Bearer sk_media_1", "content-type": "application/json" },
          method: "POST",
        }),
      );
      const abortInitBody = Schema.decodeUnknownSync(InitResponseSchema)(await abortInit.json());
      const aborted = await handler(
        new Request(`https://api.peal.example/v1/media/uploads/${abortInitBody.data.mediaId}`, {
          headers: { authorization: "Bearer sk_media_1" },
          method: "DELETE",
        }),
      );
      expect(aborted.status).toBe(200);
      const abortedBody = Schema.decodeUnknownSync(ReadyResponseSchema)(await aborted.json());
      expect(abortedBody.data.status).toBe("aborted");

      // From-URL rejects cloud metadata SSRF endpoint
      const ssrf = await handler(
        new Request("https://api.peal.example/v1/media/from-url", {
          body: JSON.stringify({
            fileName: "stolen.jpg",
            sourceUrl: "http://169.254.169.254/latest/meta-data/",
          }),
          headers: { authorization: "Bearer sk_media_1", "content-type": "application/json" },
          method: "POST",
        }),
      );
      expect(ssrf.status).toBe(400);

      // Path traversal rejected by MediaStorage.presignUploadParts
      const traversalExit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const storage = yield* MediaStorage;
          return yield* storage.presignUploadParts({
            byteSize: 1024,
            objectKey: "workspaces/ws_media_1/../ws_victim/media/secret.mp4",
            partNumbers: [1],
            partSizeBytes: 5 * 1024 * 1024,
            uploadId: "mpu_1",
          });
        }).pipe(Effect.provide(MediaStorageMemory)),
      );
      expect(traversalExit._tag).toBe("Failure");
    } finally {
      await dispose();
    }
  });

  it("sanitizes /v1/media/from-url filenames consistently with presigned uploads and preserves raw MIME inference", async () => {
    let opStore: OperationalStore["Service"] | undefined;
    const { dispose, handler } = HttpRouter.toWebHandler(
      makeServerLayer((store) => {
        opStore = store;
      }),
    );

    const authHeaders = {
      authorization: "Bearer sk_media_1",
      "content-type": "application/json",
    };

    try {
      const cases = [
        { expected: "asset.bin", fileName: ".." },
        { expected: "asset.bin", fileName: "." },
        { expected: "asset.bin", fileName: "..." },
        { expected: "a.b.jpg", fileName: "a..b.jpg" },
        { expected: "hidden.png", fileName: "...hidden.png" },
        { expected: "-.-etc-passwd", fileName: "../../etc/passwd" },
      ] as const;

      for (const testCase of cases) {
        const expectedSuffix = sanitizeFilename(testCase.fileName);
        expect(expectedSuffix).toBe(testCase.expected);

        const fromUrlRes = await handler(
          new Request("https://api.peal.example/v1/media/from-url", {
            body: JSON.stringify({
              fileName: testCase.fileName,
              mimeType: "image/jpeg",
              sourceUrl: "https://cdn.peal.example/assets/opaque-item",
            }),
            headers: authHeaders,
            method: "POST",
          }),
        );
        expect(fromUrlRes.status).toBe(200);
        const fromUrlBody = Schema.decodeUnknownSync(FromUrlResponseSchema)(
          await fromUrlRes.json(),
        );

        const presignRes = await handler(
          new Request("https://api.peal.example/v1/media/uploads", {
            body: JSON.stringify({
              byteSize: 1024,
              fileName: testCase.fileName,
              mimeType: "image/jpeg",
            }),
            headers: authHeaders,
            method: "POST",
          }),
        );
        expect(presignRes.status).toBe(200);
        const presignBody = Schema.decodeUnknownSync(InitResponseSchema)(await presignRes.json());

        const fromUrlSuffix = fromUrlBody.data.objectKey.split("/").pop();
        const presignSuffix = presignBody.data.objectKey.split("/").pop();

        expect(fromUrlSuffix).toBe(expectedSuffix);
        expect(fromUrlSuffix).toBe(presignSuffix);
        expect(fromUrlBody.data.objectKey).toBe(
          `workspaces/${wsId}/media/${fromUrlBody.data.mediaId}/${expectedSuffix}`,
        );
        expect(isSafeMediaObjectKey(fromUrlBody.data.objectKey, wsId)).toBe(true);

        expect(opStore).toBeDefined();
        if (opStore !== undefined) {
          const saved = await Effect.runPromise(
            opStore.getMediaAsset(wsId, fromUrlBody.data.mediaId),
          );
          expect(saved?.fileName).toBe(expectedSuffix);
          expect(saved?.objectKey).toBe(fromUrlBody.data.objectKey);
          expect(saved?.contentType).toBe("image/jpeg");
        }
      }

      // Raw uppercase extension without explicit mimeType still infers image/jpeg
      const upperRes = await handler(
        new Request("https://api.peal.example/v1/media/from-url", {
          body: JSON.stringify({
            fileName: "photo.JPG",
            sourceUrl: "https://cdn.peal.example/assets/opaque-photo",
          }),
          headers: authHeaders,
          method: "POST",
        }),
      );
      expect(upperRes.status).toBe(200);
      const upperBody = Schema.decodeUnknownSync(FromUrlResponseSchema)(await upperRes.json());
      expect(upperBody.data.objectKey).toBe(
        `workspaces/${wsId}/media/${upperBody.data.mediaId}/photo.JPG`,
      );
      expect(isSafeMediaObjectKey(upperBody.data.objectKey, wsId)).toBe(true);

      // Leading-dot filename infers MIME from the raw name before sanitization strips leading dots
      const dotExtRes = await handler(
        new Request("https://api.peal.example/v1/media/from-url", {
          body: JSON.stringify({
            fileName: ".jpg",
            sourceUrl: "https://cdn.peal.example/assets/opaque-dot-ext",
          }),
          headers: authHeaders,
          method: "POST",
        }),
      );
      expect(dotExtRes.status).toBe(200);
      const dotExtBody = Schema.decodeUnknownSync(FromUrlResponseSchema)(await dotExtRes.json());
      expect(dotExtBody.data.objectKey).toBe(
        `workspaces/${wsId}/media/${dotExtBody.data.mediaId}/jpg`,
      );
      expect(isSafeMediaObjectKey(dotExtBody.data.objectKey, wsId)).toBe(true);

      if (opStore !== undefined) {
        const savedUpper = await Effect.runPromise(
          opStore.getMediaAsset(wsId, upperBody.data.mediaId),
        );
        expect(savedUpper?.contentType).toBe("image/jpeg");
        expect(savedUpper?.fileName).toBe("photo.JPG");

        const savedDotExt = await Effect.runPromise(
          opStore.getMediaAsset(wsId, dotExtBody.data.mediaId),
        );
        expect(savedDotExt?.contentType).toBe("image/jpeg");
        expect(savedDotExt?.fileName).toBe("jpg");
      }
    } finally {
      await dispose();
    }
  });
});
