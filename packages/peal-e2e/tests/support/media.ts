import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";

import type { Browser } from "@e2e-dev/web";
import { Effect, Schedule } from "effect";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { clientAt, memberOptions } from "./domain.ts";
import { cookieOf } from "./session.ts";

// A PNG's chunk: its length, type, data and CRC-32.
const chunk = (type: string, data: Buffer): Buffer => {
  const length = Buffer.alloc(4);
  const crc = Buffer.alloc(4);
  const typed = Buffer.concat([Buffer.from(type, "ascii"), data]);

  length.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(typed));

  return Buffer.concat([length, typed, crc]);
};

/** A plain PNG of one colour, `width` × `height`: a file a probe reads. */
export const pngOf = (width: number, height: number): Buffer => {
  const header = Buffer.alloc(13);

  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // 8 bits, truecolour, deflate, no filter, no interlace.
  header.set([8, 2, 0, 0, 0], 8);

  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.alloc(width * 3, Buffer.from([0x33, 0x55, 0xaa])),
  ]);

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk(
      "IDAT",
      deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))
    ),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

/** A one-second synthetic video (320 × 180, H.264), committed beside the tests. */
export const syntheticVideo = (): Buffer =>
  readFileSync(
    path.join(import.meta.dirname, "..", "fixtures", "synthetic-video.mp4")
  );

/**
 * Adds a file to the workspace's media library as the member the browser
 * is signed in as, the way the library's uploader does: declared to the
 * media model, sent to the signed request it answers (the run's in-memory
 * bucket), completed, described, and waited for until the server's probe
 * has read it and it is ready. Answers its id.
 */
export const seedMedia = async (
  browser: Browser,
  baseUrl: string,
  workspaceId: string,
  file: {
    readonly bytes: Buffer;
    readonly contentType: string;
    readonly description: string;
    readonly fileName: string;
  }
): Promise<string> => {
  const assetId = MediaAssetId.make(`e2e-${randomUUID()}`);
  const workspace = WorkspaceId.make(workspaceId);
  const options = memberOptions(baseUrl, await cookieOf(browser), workspaceId);

  await Effect.runPromise(
    Effect.gen(function* seeded() {
      const media = yield* MediaApi.Client;

      yield* media.CreateUpload(
        {
          altText: file.description,
          assetId,
          byteSize: file.bytes.length,
          contentType: file.contentType,
          fileName: file.fileName,
          workspaceId: workspace,
        },
        { ...options, consistency: "strong" }
      );

      const target = yield* media.Target({ assetId }, options);

      // A file this small is sent in one request.
      const request = yield* target._tag === "Single"
        ? Effect.succeed(target.request)
        : Effect.die(new Error(`Upload target ${target._tag}`));

      yield* Effect.tryPromise(async () => {
        const sent = await fetch(request.url, {
          body: new Uint8Array(file.bytes),
          headers: request.headers,
          method: request.method,
        });

        if (!sent.ok) {
          throw new Error(`The bucket answered ${String(sent.status)}`);
        }
      });

      yield* media.CompleteUpload(
        { assetId, workspaceId: workspace },
        { ...options, consistency: "strong" }
      );

      // The probe reads the file outside the command.
      yield* media.Details.get(assetId, options).pipe(
        Effect.filterOrFail((details) => details?.status === "ready"),
        Effect.retry({ schedule: Schedule.spaced("250 millis"), times: 80 })
      );

      // The library's index follows a moment later, and a page opened anew
      // reads it without this write's receipt: wait until it lists the
      // file as ready.
      yield* media.List({ status: "ready" }, options).pipe(
        Effect.filterOrFail((page) =>
          page.entries.some((row) => row.assetId === assetId)
        ),
        Effect.retry({ schedule: Schedule.spaced("250 millis"), times: 80 })
      );
    }).pipe(Effect.provide(clientAt(MediaApi.layerClient, baseUrl, "media")))
  );

  return assetId;
};

/**
 * A tall image (1080 × 1920) named `fileName` and described as
 * `description`, so its preview has to fit a phone.
 */
export const seedImage = async (
  browser: Browser,
  baseUrl: string,
  workspaceId: string,
  fileName: string,
  description: string
): Promise<string> =>
  await seedMedia(browser, baseUrl, workspaceId, {
    bytes: pngOf(1080, 1920),
    contentType: "image/png",
    description,
    fileName,
  });

/** A ready synthetic video described as `description`, named `fileName`. */
export const seedVideo = async (
  browser: Browser,
  baseUrl: string,
  workspaceId: string,
  description: string,
  fileName = "field-video.mp4"
): Promise<string> =>
  await seedMedia(browser, baseUrl, workspaceId, {
    bytes: syntheticVideo(),
    contentType: "video/mp4",
    description,
    fileName,
  });
