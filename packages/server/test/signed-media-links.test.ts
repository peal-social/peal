import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { ServerConfig, ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { normalizeHttpRoute } from "../src/http/PealHttpServer.ts";
import {
  isSignedMediaLinkValid,
  SIGNED_MEDIA_TTL_SECONDS,
  signedMediaBaseUrl,
  signMediaLink,
} from "../src/media/SignedMediaLinks.ts";
import { JPEG_BYTES, makeMediaServer, S3_ORIGIN, withoutS3, withS3 } from "./media-harness.ts";

const API = "https://api.peal.example";
const privateBucket = { ...withS3, apiUrl: API, s3PublicBaseUrl: Option.none() };
const file = { mediaAssetId: "med_1", workspaceId: "ws_1" };

const configOf = (overrides: Parameters<typeof ServerConfigTest>[0]) =>
  ServerConfig.pipe(Effect.provide(ServerConfigTest(overrides)));

const linkParts = (url: string | null) => {
  const [workspaceId = "", mediaAssetId = "", expiresAt = "", signature = ""] = (url ?? "")
    .replace(`${API}/api/media/signed/`, "")
    .split("/");
  return { expiresAt, mediaAssetId, signature, workspaceId };
};

describe("signed media links", () => {
  it.effect("exist only when storage has no address TikTok would read from", () =>
    Effect.gen(function* () {
      const base = `${API}/api/media/signed`;
      for (const [overrides, expected] of [
        [{}, base],
        [{ apiUrl: `${API}/` }, base],
        [{ s3PublicBaseUrl: Option.some("https://pub-1.r2.dev") }, base],
        [{ s3PublicBaseUrl: Option.some(" ") }, base],
        [{ s3PublicBaseUrl: Option.some("https://media.peal.example") }, null],
        [{ apiUrl: "http://localhost:3001" }, null],
        [withoutS3, null],
      ] as const) {
        const config = yield* configOf({ ...privateBucket, ...overrides });
        expect(signedMediaBaseUrl(config)).toBe(expected);
        const link = yield* signMediaLink(config, file);
        expect(link === null).toBe(expected === null);
      }
    }),
  );

  it.effect("open one file, until they expire", () =>
    Effect.gen(function* () {
      const config = yield* configOf(privateBucket);
      const url = yield* signMediaLink(config, file);
      const link = linkParts(url);
      expect(link).toMatchObject({ ...file, expiresAt: String(SIGNED_MEDIA_TTL_SECONDS) });
      const valid = yield* isSignedMediaLinkValid(config, link);
      expect(valid).toBe(true);

      const otherServer = { authSecret: Redacted.make("another-secret-0123456789abcdef012345") };
      const validElsewhere = yield* isSignedMediaLinkValid(otherServer, link);
      expect(validElsewhere).toBe(false);
      for (const change of [
        { mediaAssetId: "med_2" },
        { workspaceId: "ws_2" },
        { expiresAt: String(SIGNED_MEDIA_TTL_SECONDS + 1) },
        { expiresAt: `${link.expiresAt}.0` },
        { expiresAt: "0" },
        { signature: "" },
        { signature: link.signature.slice(1) },
      ]) {
        const changed = yield* isSignedMediaLinkValid(config, { ...link, ...change });
        expect(changed).toBe(false);
      }
    }),
  );

  it.live("hand the photo over without a redirect, and nothing else", () =>
    Effect.gen(function* () {
      const reads: string[] = [];
      const storage = { status: 200 };
      const server = yield* makeMediaServer({
        config: privateBucket,
        outbound: (request) => {
          reads.push(request.url);
          return { body: JPEG_BYTES, status: storage.status };
        },
      });
      const config = yield* configOf(privateBucket);
      const store = yield* OperationalStore.pipe(Effect.provide(server.services));
      const save = (mediaAssetId: string, contentType: string, objectKey: string) =>
        store.saveMediaAsset({
          byteSize: JPEG_BYTES.byteLength,
          contentType,
          createdAtIso: "2026-12-25T00:00:00.000Z",
          fileName: "menu.jpg",
          mediaAssetId,
          objectKey,
          publicUrl: "https://attacker.example/swapped.jpg",
          workspaceId: "ws_1",
        });
      yield* save("med_1", "image/jpeg", "workspaces/ws_1/media/med_1/menu.jpg");
      yield* save("med_video", "video/mp4", "workspaces/ws_1/media/med_video/clip.mp4");
      yield* save("med_foreign", "image/jpeg", "workspaces/ws_2/media/med_1/menu.jpg");
      const read = (url: string | null, method = "GET") =>
        Effect.promise(() => server.handler(new Request(url ?? API, { method })));
      const linkTo = (mediaAssetId: string) =>
        signMediaLink(config, { mediaAssetId, workspaceId: "ws_1" });

      const link = yield* linkTo("med_1");
      const photo = yield* read(link);
      expect(photo.status).toBe(200);
      expect(photo.headers.get("content-type")).toBe("image/jpeg");
      expect(photo.headers.get("cache-control")).toBe("private, no-store");
      const body = yield* Effect.promise(() => photo.arrayBuffer());
      expect(new Uint8Array(body)).toEqual(JPEG_BYTES);
      expect(reads).toHaveLength(1);
      expect(reads[0]).toContain(`${S3_ORIGIN}/`);
      expect((yield* read(link, "HEAD")).status).toBe(200);

      reads.length = 0;
      for (const url of [
        `${link ?? ""}0`,
        yield* linkTo("med_video"),
        yield* linkTo("med_foreign"),
        yield* linkTo("med_gone"),
      ]) {
        expect((yield* read(url)).status).toBe(404);
      }
      expect(reads).toEqual([]);

      storage.status = 500;
      const failed = yield* read(link);
      expect(failed.status).toBe(503);
      const reason = yield* Effect.promise(() => failed.text());
      expect(reason).not.toContain(S3_ORIGIN);
    }).pipe(Effect.scoped),
  );

  it("keep their secrets out of the metrics", () => {
    expect(normalizeHttpRoute("/api/media/signed/ws_1/med_1/1798200000/ab12")).toBe(
      "/api/media/signed/:workspaceId/:assetId/:expiresAt/:signature",
    );
  });
});
