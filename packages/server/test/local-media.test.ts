import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import {
  deleteWorkspaceLocalMedia,
  getLocalMedia,
  MAX_LOCAL_MEDIA_TOTAL_BYTES,
  MAX_LOCAL_MEDIA_WORKSPACE_BYTES,
  putLocalMedia,
} from "../src/media/LocalMedia.ts";
import {
  makeMediaServer,
  PNG_BYTES,
  seedWorkspaceWithKey,
  withoutS3,
  withS3,
} from "./media-harness.ts";

const png = { byteSize: PNG_BYTES.byteLength, mimeType: "image/png" };
const InitiateBody = Schema.Struct({ data: Schema.Struct({ mediaId: Schema.String }) });
const PresignBody = Schema.Struct({ mediaAssetId: Schema.String });

const startServer = (workspaceId: string, config: typeof withS3 | typeof withoutS3) =>
  Effect.gen(function* () {
    const server = yield* makeMediaServer({ config });
    const { apiKey, wsId } = yield* seedWorkspaceWithKey({
      scopes: ["workspace:read", "workspace:write"],
      workspaceId,
    }).pipe(Effect.provide(server.services));
    const start = <S extends Schema.Decoder<unknown>>(path: string, body: Schema.Json, schema: S) =>
      server.request(path, { body, key: apiKey, method: "POST" }).pipe(
        Effect.flatMap((response) => Effect.promise(() => response.json())),
        Effect.flatMap(Schema.decodeUnknownEffect(schema)),
      );
    const put = (mediaId: string, body: ReadableStream<Uint8Array>) =>
      Effect.promise(() =>
        server.handler(
          new Request(`https://api.peal.example/api/media/local/${wsId}/${mediaId}`, {
            body,
            headers: { authorization: `Bearer ${apiKey}`, "content-type": "image/png" },
            method: "PUT",
          }),
        ),
      ).pipe(Effect.map((response) => response.status));

    return { put, start, wsId };
  });

/** A body that tells whether anyone read it, and ends when `end` is called. */
const watchedBody = () => {
  const reads = { count: 0 };
  const { promise: ended, resolve: end } = Promise.withResolvers<void>();
  const body = new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        reads.count += 1;
        controller.enqueue(PNG_BYTES);
        await ended;
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );

  return { body, end, reads };
};

describe("the upload address of a server without S3 storage", () => {
  it.live("isn't there when S3 is configured, and reads nothing of what is sent to it", () =>
    Effect.gen(function* () {
      const server = yield* startServer("ws_local_with_s3", withS3);
      const { data } = yield* server.start(
        "/v1/media/uploads",
        { ...png, fileName: "a.png" },
        InitiateBody,
      );
      const sent = watchedBody();
      sent.end();

      const status = yield* server.put(data.mediaId, sent.body);

      expect(status).toBe(404);
      expect(sent.reads.count).toBe(0);
      expect(getLocalMedia(server.wsId, data.mediaId)).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.live("reads one file at a time for a workspace", () =>
    Effect.gen(function* () {
      const server = yield* startServer("ws_local_together", withoutS3);
      const presign = server.start(
        "/api/media/presign",
        { ...png, filename: "a.png", workspaceId: server.wsId },
        PresignBody,
      );
      const first = { ...watchedBody(), id: (yield* presign).mediaAssetId };
      const second = { ...watchedBody(), id: (yield* presign).mediaAssetId };
      second.end();

      const sendingFirst = yield* Effect.forkChild(server.put(first.id, first.body));
      yield* Effect.sleep("100 millis");
      const sendingSecond = yield* Effect.forkChild(server.put(second.id, second.body));
      yield* Effect.sleep("100 millis");
      expect([first.reads.count, second.reads.count]).toEqual([1, 0]);

      first.end();
      const statuses = [yield* Fiber.join(sendingFirst), yield* Fiber.join(sendingSecond)];
      expect(statuses).toEqual([200, 200]);
    }).pipe(Effect.scoped),
  );
});

describe("a production server without S3 storage", () => {
  it.live("takes no file it would lose at the next restart, and says what to set", () =>
    Effect.gen(function* () {
      const workspaceId = "ws_local_production";
      const server = yield* makeMediaServer({ config: { ...withoutS3, nodeEnv: "production" } });
      const { apiKey } = yield* seedWorkspaceWithKey({
        scopes: ["workspace:read", "workspace:write"],
        workspaceId,
      }).pipe(Effect.provide(server.services));
      const refused = [
        {
          body: { ...png, filename: "a.png", workspaceId },
          method: "POST",
          path: "/api/media/presign",
        },
        { body: { ...png, fileName: "a.png" }, method: "POST", path: "/v1/media/uploads" },
        {
          body: { ...png, fileName: "a.png", multipart: true },
          method: "POST",
          path: "/v1/media/uploads",
        },
        {
          body: { fileName: "a.png", sourceUrl: "https://files.example.com/a.png" },
          method: "POST",
          path: "/v1/media/from-url",
        },
        { body: {}, method: "PUT", path: `/api/media/local/${workspaceId}/med_1` },
      ];
      for (const { body, method, path } of refused) {
        const response = yield* server.request(path, { body, key: apiKey, method });
        const text = yield* Effect.promise(() => response.text());
        expect({ path, status: response.status }).toEqual({ path, status: 503 });
        expect(text).toContain("S3_ACCESS_KEY_ID");
      }
    }).pipe(Effect.scoped),
  );
});

describe("the files kept in the server's memory", () => {
  // Only the size counts, and these buffers take no memory until something is written to them.
  const file = (byteLength: number) => ({
    bytes: new Uint8Array(byteLength),
    contentType: "video/mp4",
  });
  const isKept = (workspaceId: string) => (id: string) =>
    getLocalMedia(workspaceId, id) !== undefined;

  it("make room for a workspace's next file by dropping its own oldest ones", () => {
    const half = MAX_LOCAL_MEDIA_WORKSPACE_BYTES / 2;
    putLocalMedia({ workspaceId: "ws_quiet", mediaAssetId: "med_1", entry: file(1) });
    for (const id of ["med_1", "med_2", "med_3"]) {
      putLocalMedia({ workspaceId: "ws_busy", mediaAssetId: id, entry: file(half) });
    }

    expect(["med_1", "med_2", "med_3"].filter(isKept("ws_busy"))).toEqual(["med_2", "med_3"]);
    expect(getLocalMedia("ws_quiet", "med_1")).toBeDefined();
    deleteWorkspaceLocalMedia("ws_busy");
    deleteWorkspaceLocalMedia("ws_quiet");
  });

  it("never take more than the limit for all workspaces together", () => {
    const perWorkspace = MAX_LOCAL_MEDIA_WORKSPACE_BYTES;
    const full = Math.floor(MAX_LOCAL_MEDIA_TOTAL_BYTES / perWorkspace);
    const workspaces = Array.from({ length: full + 1 }, (_, index) => `ws_full_${String(index)}`);
    for (const workspaceId of workspaces) {
      putLocalMedia({ workspaceId, mediaAssetId: "med_1", entry: file(perWorkspace) });
    }

    const kept = workspaces.filter((id) => getLocalMedia(id, "med_1") !== undefined);
    expect(kept).toEqual(workspaces.slice(1));
    for (const workspaceId of workspaces) {
      deleteWorkspaceLocalMedia(workspaceId);
    }
  });
});
