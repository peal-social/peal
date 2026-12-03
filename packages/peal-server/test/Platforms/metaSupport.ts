import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { Key } from "peal-domain-media/Asset/Key";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MediaFiles } from "../../src/Platforms/MediaFiles.ts";
import type { MetaApp, Polling } from "../../src/Platforms/Meta/Graph.ts";
import { MediaRefused } from "../../src/Platforms/Refusal/MediaRefused.ts";
import { app as fakeApp } from "./metaFake.ts";
import { png, workspaceId } from "./support.ts";

// What the Meta adapters' tests share: the main app as the fakes know it,
// no wait between reads, and a library of three files, a JPEG, a second
// one and an MP4, each fetched by Meta from its signed address.

export const app: MetaApp = { appId: fakeApp.appId, appSecret: Redacted.make(fakeApp.appSecret) };

/** No wait between two reads of a status, and a few reads at most. */
export const quick: Polling = { every: Duration.zero, times: 5 };

export const jpeg = MediaAssetId.make("asset-meta-jpeg");
export const jpegToo = MediaAssetId.make("asset-meta-jpeg-2");
export const video = MediaAssetId.make("asset-meta-video");

const delivered = (assetId: MediaAssetId) => {
  const isVideo = assetId === video;
  return {
    assetId,
    contentType: isVideo ? ("video/mp4" as const) : ("image/jpeg" as const),
    kind: isVideo ? ("video" as const) : ("image" as const),
    byteSize: png.byteLength,
    metadata: {
      width: 1080,
      height: 1920,
      durationMs: isVideo ? 8000 : null,
      codec: null,
      pages: null,
    },
    altText: null,
    fileName: `${assetId}.${isVideo ? "mp4" : "jpg"}`,
    key: Key.make(`media/${workspaceId}/${assetId}`),
    download: {
      method: "GET" as const,
      url: `https://bucket.test/synthetic/${assetId}`,
      headers: {},
      expiresAt: DateTime.makeUnsafe(0),
    },
  };
};

/** The library the tests publish from. */
export const MetaFiles = Layer.succeed(MediaFiles, {
  hold: () => Effect.void,
  deliver: ({ assetId }) =>
    assetId === jpeg || assetId === jpegToo || assetId === video
      ? Effect.succeed(delivered(assetId))
      : Effect.fail(MediaRefused.make({ code: "mediaUnavailable" })),
  bytes: () => Effect.succeed(png),
  slice: (_, { start, end }) => Effect.succeed(png.subarray(start, end)),
});
