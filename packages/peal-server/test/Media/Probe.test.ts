import { assert, describe, expect, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ContentType } from "peal-domain-media/Asset/Format";
import { Key } from "peal-domain-media/Asset/Key";
import { Probe } from "peal-domain-media/Systems/Probe.external";
import { metadataFromFfprobe } from "../../src/Media/Ffprobe.ts";
import { fileProbe } from "../../src/Media/FileProbe.ts";
import { MemoryFiles, MemoryFilesLive } from "../../src/Media/MemoryBucket.ts";
import { agrees, containerOf } from "../../src/Media/Signature.ts";
import { MemoryStoredFiles } from "../../src/Media/StoredFiles.ts";
import {
  damagedPng,
  hasFfmpeg,
  syntheticAudio,
  syntheticBytes,
  syntheticImage,
  syntheticSvg,
  syntheticVideo,
} from "./files.ts";
import { compressedPdf, syntheticPdf } from "./pdf.ts";

// A call to an external system outside a model asks for Alchemy's runtime context, which a test has none of.
const probeWith = (ffprobe = "ffprobe") =>
  Layer.mergeAll(
    fileProbe({ ffprobe, atOnce: 2 }).pipe(
      Layer.provide(MemoryStoredFiles),
      Layer.provideMerge(MemoryFilesLive),
    ),
    RuntimeContext.phantom,
  );

/** Stores `bytes` under a key of their type, then probes them as `declared`. */
const probed = (bytes: Uint8Array, declared: ContentType) =>
  Effect.gen(function* () {
    const key = Key.make(`media/ws-probe/asset-${Math.random().toString(36).slice(2)}`);
    yield* (yield* MemoryFiles).put(key, { bytes, contentType: declared });
    return yield* (yield* Probe).read({ key, contentType: declared });
  });

const nothing = { width: null, height: null, durationMs: null, codec: null, pages: null };

describe("a file's first bytes", () => {
  it.effect("tell the container of every format Peal stores", () =>
    Effect.gen(function* () {
      const png = yield* Effect.promise(() => syntheticImage("png"));
      assert.strictEqual(containerOf(png), "png");
      const jpeg = yield* Effect.promise(() => syntheticImage("jpeg"));
      assert.strictEqual(containerOf(jpeg), "jpeg");
      const gif = yield* Effect.promise(() => syntheticImage("gif"));
      assert.strictEqual(containerOf(gif), "gif");
      const webp = yield* Effect.promise(() => syntheticImage("webp"));
      assert.strictEqual(containerOf(webp), "webp");
      assert.strictEqual(containerOf(syntheticPdf(1)), "pdf");
      assert.strictEqual(containerOf(new TextEncoder().encode("ID3\u0004\u0000")), "mp3");
      assert.strictEqual(containerOf(Uint8Array.of(0xff, 0xfb, 0x90, 0x00)), "mp3");
      assert.strictEqual(
        containerOf(new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WAVE")),
        "wav",
      );
      assert.strictEqual(
        containerOf(new TextEncoder().encode("\u0000\u0000\u0000\u0018ftypisom")),
        "iso",
      );
    }),
  );

  it("take no still image in the ISO box, nor an SVG, a TIFF or nothing", () => {
    expect(
      containerOf(new TextEncoder().encode("\u0000\u0000\u0000\u0018ftypheic")),
    ).toBeUndefined();
    expect(containerOf(syntheticSvg())).toBeUndefined();
    expect(containerOf(Uint8Array.of(0x49, 0x49, 0x2a, 0, 0, 0, 0, 0))).toBeUndefined();
    expect(containerOf(new Uint8Array(0))).toBeUndefined();
  });

  it("agree with an ISO box declared as either video or as M4A, and nothing else", () => {
    const iso = new TextEncoder().encode("\u0000\u0000\u0000\u0018ftypmp42");
    expect(agrees("video/mp4", iso)).toBe(true);
    expect(agrees("video/quicktime", iso)).toBe(true);
    expect(agrees("audio/mp4", iso)).toBe(true);
    expect(agrees("audio/mpeg", iso)).toBe(false);
    expect(agrees("image/png", iso)).toBe(false);
  });
});

describe("the media prober's output", () => {
  it("gives the first video stream's size and codec, and the container's duration", () => {
    expect(
      metadataFromFfprobe(
        {
          format: { duration: 12.3456 },
          streams: [
            { codec_name: "aac", codec_type: "audio" },
            { codec_name: "h264", codec_type: "video", height: 1080, width: 1920 },
          ],
        },
        "video",
      ),
    ).toStrictEqual({ width: 1920, height: 1080, durationMs: 12_346, codec: "h264", pages: null });
  });

  it.each([90, -90, 270])("swaps width and height for a rotation of %i degrees", (rotation) => {
    const metadata = metadataFromFfprobe(
      {
        streams: [
          { codec_type: "video", height: 1080, width: 1920, side_data_list: [{ rotation }] },
        ],
      },
      "video",
    );
    expect([metadata.width, metadata.height]).toStrictEqual([1080, 1920]);
  });

  it.each([
    { duration: 86_400, known: true },
    { duration: 86_400.001, known: false },
    { duration: 0, known: false },
    { duration: Number.MAX_VALUE, known: false },
  ])("believes a container's duration of $duration s: $known", ({ duration, known }) => {
    expect(metadataFromFfprobe({ format: { duration } }, "video").durationMs !== null).toBe(known);
  });

  it("gives an audio file its duration only", () => {
    expect(
      metadataFromFfprobe(
        { format: { duration: 2 }, streams: [{ codec_name: "mp3", codec_type: "audio" }] },
        "audio",
      ),
    ).toStrictEqual({ ...nothing, durationMs: 2000 });
  });

  it("keeps a codec's name to one short word", () => {
    const metadata = metadataFromFfprobe(
      { streams: [{ codec_type: "video", codec_name: "h264\n<script>", width: 2, height: 2 }] },
      "video",
    );
    expect(metadata.codec).toBe("h264script");
  });
});

describe("the probe", () => {
  it.effect("reads each image format's size", () =>
    Effect.gen(function* () {
      for (const format of ["png", "jpeg", "gif", "webp"] as const) {
        const bytes = yield* Effect.promise(() => syntheticImage(format, 3, 2));
        const reading = yield* probed(bytes, `image/${format}`);
        assert.deepStrictEqual(reading, {
          _tag: "Read",
          metadata: { ...nothing, width: 3, height: 2 },
        });
      }
    }).pipe(Effect.provide(probeWith())),
  );

  it.effect("applies the orientation a photo records", () =>
    Effect.gen(function* () {
      // Orientation 6: stored sideways, shown turned a quarter.
      const bytes = yield* Effect.promise(() => syntheticImage("jpeg", 4, 2, 6));
      const reading = yield* probed(bytes, "image/jpeg");
      assert.deepStrictEqual(reading, {
        _tag: "Read",
        metadata: { ...nothing, width: 2, height: 4 },
      });
    }).pipe(Effect.provide(probeWith())),
  );

  it.effect(
    "contradicts an image of another format than declared, and anything that is no image Peal takes",
    () =>
      Effect.gen(function* () {
        const jpeg = yield* Effect.promise(() => syntheticImage("jpeg"));
        const jpegAsPng = yield* probed(jpeg, "image/png");
        assert.deepStrictEqual(jpegAsPng, { _tag: "Contradicted" });
        const svgAsPng = yield* probed(syntheticSvg(), "image/png");
        assert.deepStrictEqual(svgAsPng, {
          _tag: "Contradicted",
        });
        const pdfAsWebp = yield* probed(syntheticPdf(1), "image/webp");
        assert.deepStrictEqual(pdfAsWebp, {
          _tag: "Contradicted",
        });
      }).pipe(Effect.provide(probeWith())),
  );

  it.effect(
    "finds a damaged image unreadable, and one larger than any image too large, unread",
    () =>
      Effect.gen(function* () {
        const damaged = yield* probed(damagedPng(64), "image/png");
        assert.deepStrictEqual(damaged, {
          _tag: "Failed",
          reason: "unreadable",
        });
        const oversized = yield* probed(damagedPng(16 * 1024 * 1024 + 1), "image/png");
        assert.deepStrictEqual(oversized, {
          _tag: "Failed",
          reason: "tooLarge",
        });
      }).pipe(Effect.provide(probeWith())),
  );

  it.effect("finds a file no longer in the bucket unreadable", () =>
    Effect.gen(function* () {
      const probe = yield* Probe;
      const reading = yield* probe.read({
        key: Key.make("media/ws-probe/gone.png"),
        contentType: "image/png",
      });
      assert.deepStrictEqual(reading, {
        _tag: "Failed",
        reason: "unreadable",
      });
    }).pipe(Effect.provide(probeWith())),
  );

  it.effect("counts a document's pages, and fails one of more pages than a platform shows", () =>
    Effect.gen(function* () {
      const valid = yield* probed(compressedPdf(7), "application/pdf");
      assert.deepStrictEqual(valid, {
        _tag: "Read",
        metadata: { ...nothing, pages: 7 },
      });
      const tooManyPages = yield* probed(syntheticPdf(301), "application/pdf");
      assert.deepStrictEqual(tooManyPages, {
        _tag: "Failed",
        reason: "tooManyPages",
      });
      const nonPdf = yield* probed(syntheticBytes(64), "application/pdf");
      assert.deepStrictEqual(nonPdf, {
        _tag: "Contradicted",
      });
      // Pages that cannot be told are none, not a refusal.
      const unknownPages = yield* probed(
        new TextEncoder().encode("%PDF-1.4\n%%EOF\n"),
        "application/pdf",
      );
      assert.deepStrictEqual(unknownPages, {
        _tag: "Read",
        metadata: nothing,
      });
    }).pipe(Effect.provide(probeWith())),
  );

  it.effect(
    "contradicts a video or an audio file whose first bytes are another container's, before the prober runs",
    () =>
      Effect.gen(function* () {
        const png = yield* Effect.promise(() => syntheticImage("png"));
        const pngAsMp4 = yield* probed(png, "video/mp4");
        assert.deepStrictEqual(pngAsMp4, { _tag: "Contradicted" });
        const pngAsMp3 = yield* probed(png, "audio/mpeg");
        assert.deepStrictEqual(pngAsMp3, { _tag: "Contradicted" });
      }).pipe(Effect.provide(probeWith("/nonexistent/ffprobe"))),
  );

  it.effect("calls a video unavailable on a server without the media prober", () =>
    Effect.gen(function* () {
      const iso = new TextEncoder().encode(
        "\u0000\u0000\u0000\u0018ftypisom\u0000\u0000\u0000\u0000",
      );
      const reading = yield* probed(iso, "video/mp4");
      assert.deepStrictEqual(reading, {
        _tag: "Failed",
        reason: "unavailable",
      });
    }).pipe(Effect.provide(probeWith("/nonexistent/ffprobe"))),
  );

  describe.skipIf(!hasFfmpeg)("with FFmpeg installed", () => {
    it.effect("reads a video's size, duration and codec, as MP4 and as QuickTime", () =>
      Effect.gen(function* () {
        for (const [extension, declared] of [
          ["mp4", "video/mp4"],
          ["mov", "video/quicktime"],
        ] as const) {
          const reading = yield* probed(syntheticVideo(extension), declared);
          assert.strictEqual(reading._tag, "Read");
          if (reading._tag !== "Read") return;
          assert.deepInclude(reading.metadata, {
            width: 320,
            height: 240,
            codec: "mpeg4",
            pages: null,
          });
          assert.isTrue(
            (reading.metadata.durationMs ?? 0) >= 900 && (reading.metadata.durationMs ?? 0) <= 1100,
          );
        }
      }).pipe(Effect.provide(probeWith())),
    );

    it.effect("reads each audio type's duration", () =>
      Effect.gen(function* () {
        for (const [extension, declared] of [
          ["wav", "audio/wav"],
          ["mp3", "audio/mpeg"],
          ["m4a", "audio/mp4"],
        ] as const) {
          const reading = yield* probed(syntheticAudio(extension), declared);
          assert.strictEqual(reading._tag, "Read", declared);
          if (reading._tag !== "Read") return;
          assert.isTrue(
            (reading.metadata.durationMs ?? 0) >= 900 && (reading.metadata.durationMs ?? 0) <= 1200,
            declared,
          );
          assert.isNull(reading.metadata.width);
        }
      }).pipe(Effect.provide(probeWith())),
    );

    it.effect("finds a video that only starts like one unreadable", () =>
      Effect.gen(function* () {
        const start = new TextEncoder().encode(
          "\u0000\u0000\u0000\u0018ftypisom\u0000\u0000\u0002\u0000isomiso2",
        );
        const bytes = new Uint8Array([...start, ...syntheticBytes(4096)]);
        const reading = yield* probed(bytes, "video/mp4");
        assert.deepStrictEqual(reading, {
          _tag: "Failed",
          reason: "unreadable",
        });
      }).pipe(Effect.provide(probeWith())),
    );
  });
});
