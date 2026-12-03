import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Delivered } from "peal-domain-media/Asset/Delivery.query";
import { Key } from "peal-domain-media/Asset/Key";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MediaFiles } from "../../src/Platforms/MediaFiles.ts";
import { MediaRefused } from "../../src/Platforms/Refusal/MediaRefused.ts";
import { image, png, workspaceId } from "./support.ts";

// The media model's files for the adapters that send videos and documents:
// the PNG of `support.ts`, a synthetic MP4 of five megabytes (its bytes
// numbered, so a chunk's place shows), a GIF and a PDF. Each `slice` read
// is counted, so a test sees a chunked upload never read the whole file.

export const video = MediaAssetId.make("asset-platforms-video");
export const gif = MediaAssetId.make("asset-platforms-gif");
export const pdf = MediaAssetId.make("asset-platforms-pdf");

export const videoBytes = new Uint8Array(5 * 1024 * 1024 + 123).map((_, index) => index % 251);
const gifBytes = new TextEncoder().encode("GIF89a synthetic");
const pdfBytes = new TextEncoder().encode("%PDF-1.7 synthetic document");

const delivered = (
  assetId: MediaAssetId,
  contentType: Delivered["contentType"],
  kind: Delivered["kind"],
  byteSize: number,
  extension: string,
): Delivered => ({
  assetId,
  contentType,
  kind,
  byteSize,
  metadata: {
    width: kind === "document" ? null : 1,
    height: kind === "document" ? null : 1,
    durationMs: kind === "video" ? 4000 : null,
    codec: null,
    pages: kind === "document" ? 1 : null,
  },
  altText: null,
  fileName: `${assetId}.${extension}`,
  key: Key.make(`media/${workspaceId}/${assetId}.${extension}`),
  download: {
    method: "GET",
    url: `https://bucket.invalid/synthetic/${assetId}`,
    headers: {},
    expiresAt: DateTime.makeUnsafe(0),
  },
});

const byId = new Map<string, { readonly file: Delivered; readonly bytes: Uint8Array }>([
  [image, { file: delivered(image, "image/png", "image", png.byteLength, "png"), bytes: png }],
  [
    video,
    {
      file: delivered(video, "video/mp4", "video", videoBytes.byteLength, "mp4"),
      bytes: videoBytes,
    },
  ],
  [
    gif,
    { file: delivered(gif, "image/gif", "image", gifBytes.byteLength, "gif"), bytes: gifBytes },
  ],
  [
    pdf,
    {
      file: delivered(pdf, "application/pdf", "document", pdfBytes.byteLength, "pdf"),
      bytes: pdfBytes,
    },
  ],
]);

/** The files, and the largest read one call made of them. */
export const manyFiles = () => {
  let largestRead = 0;
  const held: Array<string> = [];
  const bytesOf = (file: Delivered) => byId.get(file.assetId)?.bytes ?? new Uint8Array();
  const layer = Layer.succeed(MediaFiles, {
    hold: (file) => Effect.sync(() => void held.push(file.assetId)),
    deliver: ({ assetId }) => {
      const found = byId.get(assetId);
      return found === undefined
        ? Effect.fail(MediaRefused.make({ code: "mediaUnavailable" }))
        : Effect.succeed(found.file);
    },
    bytes: (file) =>
      Effect.sync(() => {
        const bytes = bytesOf(file);
        largestRead = Math.max(largestRead, bytes.byteLength);
        return bytes;
      }),
    slice: (file, { start, end }) =>
      Effect.sync(() => {
        const bytes = bytesOf(file).subarray(start, end);
        largestRead = Math.max(largestRead, bytes.byteLength);
        return bytes;
      }),
  });
  return { layer, largestRead: () => largestRead, held: () => [...held] };
};
