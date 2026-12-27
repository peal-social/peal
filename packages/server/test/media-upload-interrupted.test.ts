import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { makeFakeS3, makeMediaServer, seedWorkspaceWithKey, withS3 } from "./media-harness.ts";

const MIB = 1024 * 1024;
/** One 5 MiB part and a 1 MiB one. */
const DECLARED_BYTES = 6 * MIB;
const PARTS = { parts: [1, 2].map((partNumber) => ({ etag: `etag-${partNumber}`, partNumber })) };

const InitiatedSchema = Schema.Struct({
  data: Schema.Struct({ mediaId: Schema.String, objectKey: Schema.String }),
});

/** Which storage call never answers, and whether storage did the work first. */
interface StalledCall {
  readonly method: "DELETE" | "HEAD" | "POST";
  readonly workDone: boolean;
}

const startUpload = (workspaceId: string) =>
  Effect.gen(function* () {
    const s3 = makeFakeS3();
    s3.nextMultipartSize.value = DECLARED_BYTES;
    const stalled = new Map<string, StalledCall>();
    const reached = yield* Deferred.make<void>();
    const server = yield* makeMediaServer({
      config: withS3,
      outbound: (request) => {
        const call = stalled.get(request.method);
        if (call === undefined) {
          return s3.handle(request) ?? { status: 404 };
        }
        if (call.workDone) {
          s3.handle(request);
        }

        return Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never));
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
      .pipe(Effect.flatMap((response) => Effect.promise(() => response.json())));
    const upload = Schema.decodeUnknownSync(InitiatedSchema)(initiated).data;
    const path = `/v1/media/uploads/${upload.mediaId}`;
    const complete = server.request(`${path}/complete`, {
      body: PARTS,
      key: apiKey,
      method: "POST",
    });
    const abort = server.request(path, { key: apiKey, method: "DELETE" });

    /** Sends a request and has the client give up while storage still hasn't answered. */
    const giveUpDuring = (call: StalledCall, method: "DELETE" | "POST") =>
      Effect.gen(function* () {
        stalled.set(call.method, call);
        const { answered } = yield* Effect.gen(function* () {
          const signal = yield* Effect.abortSignal;
          const answer = server.handler(
            new Request(
              `https://api.peal.example${method === "POST" ? `${path}/complete` : path}`,
              {
                ...(method === "POST" ? { body: JSON.stringify(PARTS) } : {}),
                headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
                method,
                signal,
              },
            ),
          );
          yield* Deferred.await(reached);

          return { answered: Effect.promise(() => answer) };
        }).pipe(Effect.scoped);
        const { status } = yield* answered;
        expect(status).toBe(499);
        stalled.clear();
      });

    return { abort, complete, giveUpDuring, s3, store, upload, wsId };
  });

describe("uploads whose client gives up", () => {
  for (const [label, call] of [
    ["the parts are being joined", { method: "POST", workDone: false }],
    ["storage has joined the parts but not answered", { method: "POST", workDone: true }],
    ["the size is being read", { method: "HEAD", workDone: false }],
  ] as const) {
    it.live(`completes on the next request when the client left while ${label}`, () =>
      Effect.gen(function* () {
        const { complete, giveUpDuring, s3, store, upload, wsId } = yield* startUpload(
          `ws_left_${call.method.toLowerCase()}_${String(call.workDone)}`,
        );
        yield* giveUpDuring(call, "POST");
        const early = yield* store.getMediaAsset(wsId, upload.mediaId);
        expect(early).toBeNull();

        expect((yield* complete).status).toBe(200);
        expect(s3.completedUploads).toEqual([upload.objectKey]);
        const saved = yield* store.getMediaAsset(wsId, upload.mediaId);
        expect(saved?.byteSize).toBe(DECLARED_BYTES);
      }).pipe(Effect.scoped),
    );
  }

  it.live("still deletes a wrong file when the client left before its size was read", () =>
    Effect.gen(function* () {
      const { complete, giveUpDuring, s3, store, upload, wsId } =
        yield* startUpload("ws_left_wrong_size");
      s3.nextMultipartSize.value = 3 * 1024 * MIB;
      yield* giveUpDuring({ method: "HEAD", workDone: false }, "POST");

      expect((yield* complete).status).toBe(400);
      expect(s3.objects.has(upload.objectKey)).toBe(false);
      const saved = yield* store.getMediaAsset(wsId, upload.mediaId);
      expect(saved).toBeNull();
    }).pipe(Effect.scoped),
  );

  for (const workDone of [false, true]) {
    it.live(
      `aborts on the next request when the client left ${workDone ? "after" : "before"} storage dropped the parts`,
      () =>
        Effect.gen(function* () {
          const { abort, complete, giveUpDuring, s3 } = yield* startUpload(
            `ws_left_abort_${String(workDone)}`,
          );
          yield* giveUpDuring({ method: "DELETE", workDone }, "DELETE");

          expect((yield* abort).status).toBe(200);
          expect(s3.openUploads.size).toBe(0);
          expect((yield* complete).status).toBe(409);
        }).pipe(Effect.scoped),
    );
  }

  it.live("doesn't abort an upload whose parts are already joined", () =>
    Effect.gen(function* () {
      const { abort, complete, giveUpDuring, s3, upload } =
        yield* startUpload("ws_left_then_abort");
      yield* giveUpDuring({ method: "HEAD", workDone: false }, "POST");

      const refused = yield* abort;
      expect(refused.status).toBe(400);
      expect(s3.objects.has(upload.objectKey)).toBe(true);
      expect((yield* complete).status).toBe(200);
    }).pipe(Effect.scoped),
  );
});
