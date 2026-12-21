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
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import {
  isSafeMediaObjectKey,
  MediaStorage,
  MediaStorageMemory,
} from "../src/media/MediaStorage.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";

const wsId = WorkspaceId.make("ws_media_1");
const ownerId = UserId.make("usr_media_owner");

const InitResponseSchema = Schema.Struct({ data: InitiateMediaUploadDto });
const ResignResponseSchema = Schema.Struct({
  data: Schema.Struct({
    parts: Schema.Array(Schema.Struct({ partNumber: Schema.Int, uploadUrl: Schema.String })),
  }),
});
const ReadyResponseSchema = Schema.Struct({ data: MediaReadyDto });

const makeServerLayer = () => {
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory();

  const infra = Layer.mergeAll(
    AuthServiceMemory,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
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
            objectKey: "workspaces/ws_media_1/../ws_victim/media/secret.mp4",
            partNumbers: [1],
            uploadId: "mpu_1",
          });
        }).pipe(Effect.provide(MediaStorageMemory)),
      );
      expect(traversalExit._tag).toBe("Failure");
    } finally {
      await dispose();
    }
  });
});
