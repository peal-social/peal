import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import {
  CDN_ORIGIN,
  makeFakeS3,
  makeMediaServer,
  PNG_BYTES,
  seedWorkspaceWithKey,
  withS3,
} from "./media-harness.ts";

const SOURCE = "https://files.example.com/hero.png";

const ReadySchema = Schema.Struct({
  data: Schema.Struct({
    mediaId: Schema.String,
    objectKey: Schema.String,
    publicUrl: Schema.String,
    status: Schema.Literal("ready"),
  }),
});

const ErrorSchema = Schema.Struct({
  error: Schema.Struct({ message: Schema.String, retryable: Schema.Boolean }),
});

const makeIngest = (
  workspaceId: string,
  source: (request: HttpClientRequest.HttpClientRequest) => FakeHttpReply,
) =>
  Effect.gen(function* () {
    const s3 = makeFakeS3();
    const server = yield* makeMediaServer({
      config: withS3,
      outbound: (request) => s3.handle(request) ?? source(request),
    });
    const { apiKey, wsId } = yield* seedWorkspaceWithKey({
      scopes: ["workspace:read", "workspace:write"],
      workspaceId,
    }).pipe(Effect.provide(server.services));
    const store = yield* OperationalStore.pipe(Effect.provide(server.services));
    const fromUrl = (body: Readonly<Record<string, string>>) =>
      server.request("/v1/media/from-url", {
        body: {
          fileName: "hero.png",
          sourceUrl: SOURCE,
          ...body,
        },
        key: apiKey,
        method: "POST",
      });

    return { fromUrl, s3, store, wsId };
  });

const readReady = (response: Response) =>
  Effect.promise(() => response.json()).pipe(
    Effect.map((body) => Schema.decodeUnknownSync(ReadySchema)(body)),
  );

const messageOf = (response: Response) =>
  Effect.promise(() => response.json()).pipe(
    Effect.map((body) => Schema.decodeUnknownSync(ErrorSchema)(body).error.message),
  );

describe("media added by URL", () => {
  it.live("is copied to the workspace's own storage, whatever the address serves later", () =>
    Effect.gen(function* () {
      const { fromUrl, s3, store, wsId } = yield* makeIngest("ws_url_copy", () => ({
        body: PNG_BYTES,
        headers: { "content-type": "application/octet-stream" },
        status: 200,
      }));

      const response = yield* fromUrl({});
      expect(response.status).toBe(200);
      const { data } = yield* readReady(response);
      expect(data.objectKey).toBe(`workspaces/${wsId}/media/${data.mediaId}/hero.png`);
      expect(data.publicUrl).toBe(`${CDN_ORIGIN}/${data.objectKey}`);
      expect(s3.objects.get(data.objectKey)).toEqual({
        contentType: "image/png",
        size: PNG_BYTES.byteLength,
      });

      const saved = yield* store.getMediaAsset(wsId, data.mediaId);
      expect(saved?.publicUrl).toBe(data.publicUrl);
      expect(saved?.byteSize).toBe(PNG_BYTES.byteLength);
    }).pipe(Effect.scoped),
  );

  it.live("takes the type from the file itself", () =>
    Effect.gen(function* () {
      const { fromUrl, s3, store, wsId } = yield* makeIngest("ws_url_type", () => ({
        body: PNG_BYTES,
        headers: { "content-type": "image/jpeg" },
        status: 200,
      }));

      const response = yield* fromUrl({ fileName: "hero.jpg", mimeType: "image/jpeg" });
      const { data } = yield* readReady(response);
      const saved = yield* store.getMediaAsset(wsId, data.mediaId);
      expect(saved?.contentType).toBe("image/png");
      expect(s3.objects.get(data.objectKey)?.contentType).toBe("image/png");
    }).pipe(Effect.scoped),
  );

  const refusals: readonly {
    readonly body: Readonly<Record<string, string>>;
    readonly label: string;
    readonly message: string;
    readonly reply: FakeHttpReply;
  }[] = [
    {
      body: {},
      label: "a web page behind an image name",
      message: "isn't an image, video or PDF",
      reply: {
        body: "<html>Sign in</html>",
        headers: { "content-type": "image/png" },
        status: 200,
      },
    },
    {
      body: { mimeType: "video/mp4" },
      label: "an image sent as a video",
      message: "is image/png, not video/mp4",
      reply: { body: PNG_BYTES, status: 200 },
    },
    {
      body: {},
      label: "a file over the size limit",
      message: "larger than 50 MB",
      reply: {
        body: PNG_BYTES,
        headers: { "content-length": String(50 * 1024 * 1024 + 1) },
        status: 200,
      },
    },
    {
      body: {},
      label: "a missing file",
      message: "HTTP 404",
      reply: { body: "gone", status: 404 },
    },
    {
      body: {},
      label: "an empty file",
      message: "isn't an image, video or PDF",
      reply: { body: "", status: 200 },
    },
  ];

  for (const { body, label, message, reply } of refusals) {
    it.live(`refuses ${label} and stores nothing`, () =>
      Effect.gen(function* () {
        const { fromUrl, s3, store, wsId } = yield* makeIngest("ws_url_refuse", () => reply);

        const response = yield* fromUrl(body);
        expect(response.status).toBe(400);
        const answered = yield* messageOf(response);
        const assets = yield* store.listMediaAssets(wsId);
        expect(answered).toContain(message);
        expect(s3.objects.size).toBe(0);
        expect(assets).toEqual([]);
      }).pipe(Effect.scoped),
    );
  }

  it.live("answers 503 and registers nothing when storage refuses the copy", () =>
    Effect.gen(function* () {
      const server = yield* makeMediaServer({
        config: withS3,
        outbound: (request) =>
          request.url.startsWith(SOURCE)
            ? { body: PNG_BYTES, status: 200 }
            : { body: "<Error><Code>AccessDenied</Code></Error>", status: 403 },
      });
      yield* Effect.gen(function* () {
        const store = yield* OperationalStore;
        const { apiKey, wsId } = yield* seedWorkspaceWithKey({
          scopes: ["workspace:read", "workspace:write"],
          workspaceId: "ws_url_storage_down",
        });
        const response = yield* server.request("/v1/media/from-url", {
          body: {
            fileName: "hero.png",
            sourceUrl: SOURCE,
          },
          key: apiKey,
          method: "POST",
        });
        const assets = yield* store.listMediaAssets(wsId);
        expect(response.status).toBe(503);
        expect(assets).toEqual([]);
      }).pipe(Effect.provide(server.services));
    }).pipe(Effect.scoped),
  );

  it.live(
    "reaches a customer while one person's Free workspaces download from slow servers",
    () =>
      Effect.gen(function* () {
        const finish = yield* Deferred.make<void>();
        const arrived = yield* Queue.unbounded<true>();
        const s3 = makeFakeS3();
        const server = yield* makeMediaServer({
          config: withS3,
          outbound: (request) => {
            const image = { body: PNG_BYTES, status: 200 };

            return (
              s3.handle(request) ??
              (new URL(request.url).origin === "https://slow.example.com"
                ? Queue.offer(arrived, true).pipe(
                    Effect.andThen(Deferred.await(finish)),
                    Effect.as(image),
                  )
                : image)
            );
          },
        });
        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const prepare = (
            sourceUrl: string,
            { owner, workspaceId }: { readonly owner: string; readonly workspaceId: string },
          ) =>
            Effect.gen(function* () {
              const { apiKey, ownerId, wsId } = yield* seedWorkspaceWithKey({
                owner,
                scopes: ["workspace:read", "workspace:write"],
                workspaceId,
              });
              yield* store.upsertMembership({
                email: "owner@peal.example",
                mfaEnabled: false,
                name: "Owner",
                role: "owner",
                userId: ownerId,
                workspaceId: wsId,
              });
              yield* store.upsertWorkspaceBilling({
                billingEnabled: true,
                byoXAppConfigured: false,
                stripeCustomerId: null,
                stripeSubscriptionId: null,
                tier: "free",
                workspaceId: wsId,
              });

              return {
                send: server.request("/v1/media/from-url", {
                  body: {
                    fileName: "clip.png",
                    sourceUrl,
                  },
                  key: apiKey,
                  method: "POST",
                }),
              };
            });

          const slow = yield* Effect.forEach(
            [1, 2, 3, 4],
            (index) =>
              prepare("https://slow.example.com/a.png", {
                owner: "usr_slow",
                workspaceId: `ws_slow_${String(index)}`,
              }).pipe(Effect.flatMap(({ send }) => Effect.forkScoped(send))),
            { concurrency: 1 },
          );
          yield* Queue.take(arrived);
          const customer = yield* prepare(SOURCE, {
            owner: "usr_customer",
            workspaceId: "ws_url_customer",
          });
          const answer = yield* customer.send;
          expect(answer.status).toBe(200);

          yield* Deferred.succeed(finish, undefined);
          yield* Effect.forEach(slow, Fiber.join, { concurrency: 1 });
        }).pipe(Effect.provide(server.services));
      }).pipe(Effect.scoped),
    20_000,
  );
});
