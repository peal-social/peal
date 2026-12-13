import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import { ChildProcessSpawner } from "effect/process";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { type ContentType, kindOf, maxByteSize, maxPages } from "peal-domain-media/Asset/Format";
import type { Key } from "peal-domain-media/Asset/Key";
import type { Reading } from "peal-domain-media/Asset/RecordProbe.command";
import type { ProbeFailure } from "peal-domain-media/Asset/State";
import { Probe } from "peal-domain-media/Systems/Probe.external";
import type Sharp from "sharp";
import { type MediaProbeEngine, recordMediaProbe } from "../DomainMetrics.ts";
import { decodeOutput, ffprobeArguments, metadataFromFfprobe, runFfprobe } from "./Ffprobe.ts";
import { countPdfPages, isPdf } from "./PdfPages.ts";
import { agrees, signatureLength } from "./Signature.ts";
import { StoredFiles } from "./StoredFiles.ts";

type SharpModule = typeof Sharp;

/**
 * The image library's name, held in a variable so that no bundler follows
 * the import: sharp is native and cannot be bundled. The Api's and the
 * runners' bundles (`/app/*.mjs`) leave it to Node, which finds it in
 * `/app/node_modules`, where the runtime image installs it
 * (`packages/peal-docker/runtime.Dockerfile`).
 */
const imageLibrary: string = "sharp";

/** The image library's module, as it loads. */
const importImageLibrary = (): Promise<{ readonly default: SharpModule }> => import(imageLibrary);

/** The image library did not load, or could not read an image: what it threw is its cause. */
export class ImageLibraryFailed extends Schema.TaggedError<
  ImageLibraryFailed,
  { readonly brand: unique symbol }
>()("ImageLibraryFailed", { cause: Schema.Unknown }) {}

/**
 * Loads the image library, which loads libvips built for the platform.
 * Where it cannot (no prebuilt binary, no C++ runtime, an image that
 * lacks it), images are probed as `unavailable` rather than the server
 * failing to start.
 */
export const loadSharp: Effect.Effect<Option.Option<SharpModule>> = Effect.tryPromise({
  try: async () => (await importImageLibrary()).default,
  catch: (cause) => ImageLibraryFailed.make({ cause }),
}).pipe(
  Effect.tapError((failure) =>
    Effect.logWarning("The image library did not load: images are not probed", failure.cause),
  ),
  Effect.option,
);

/** How long one file's probe may take, its reading included. */
export const probeTimeout = Duration.minutes(1);

// The formats Peal takes, as the image library names them.
const sharpFormats: ReadonlyMap<string, ContentType> = new Map([
  ["gif", "image/gif"],
  ["jpeg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
]);

const nothingKnown = { width: null, height: null, durationMs: null, codec: null, pages: null };

const failed = (reason: ProbeFailure): Reading => ({ _tag: "Failed", reason });
const contradicted: Reading = { _tag: "Contradicted" };
const positive = (value: number | undefined): number | null =>
  value !== undefined && Number.isInteger(value) && value > 0 ? value : null;

/** The settings of the probe: where the media prober is, and how many files one process reads at once. */
export interface ProbeSettings {
  /** `PEAL_FFPROBE_PATH`: `ffprobe` on the PATH by default; the base image sets `/usr/local/bin/ffprobe`. */
  readonly ffprobe: string;
  /** `PEAL_PROBES_AT_ONCE`: how many files this process reads at once, whatever their assets (2). */
  readonly atOnce: number;
}

export const probeSettings = Effect.gen(function* () {
  return {
    ffprobe: yield* Config.String("PEAL_FFPROBE_PATH").pipe(Config.withDefault("ffprobe")),
    atOnce: yield* Config.Int("PEAL_PROBES_AT_ONCE").pipe(Config.withDefault(2)),
  } satisfies ProbeSettings;
});

/**
 * The media model's `Probe`, on the bucket's files ({@link StoredFiles}):
 *
 * - images with the image library, once their first bytes agree with the
 *   declared type, and only in the four formats Peal takes (any other
 *   format the library reads, such as SVG or TIFF, is refused before it
 *   parses it); the orientation a photo records is applied;
 * - documents with Peal's own PDF reader (`PdfPages.ts`), never rendered;
 * - videos and audio with the media prober, run on a signed address with
 *   its type's demuxer and the protocols that address needs.
 *
 * Every reader is bounded in memory (the kind's largest file), linear and
 * interruptible, and the whole probe of one file has `probeTimeout`. A
 * bucket that cannot serve the file is a defect, so the `Probing` policy
 * runs again; a file no longer there reads as `unreadable`.
 *
 * The cap: `atOnce` files at once per process, whatever their assets, on a
 * semaphore built with this Layer. Probing runs in the `Probing` policy, on
 * the cluster's runners, so the whole server reads at most `atOnce` times
 * its runners' count at once; the policy itself reads one file of an asset
 * at a time.
 */
export const fileProbe = (settings: ProbeSettings) =>
  Probe.toLayer(
    Effect.gen(function* () {
      const files = yield* StoredFiles;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const sharp = yield* loadSharp;
      const slots = yield* Semaphore.make(settings.atOnce);

      const image = Effect.fn("FileProbe.image")(function* (key: Key, declared: ContentType) {
        const fetched = yield* files.read(key, { limit: maxByteSize.image });
        if (fetched._tag === "Missing") return failed("unreadable");
        if (fetched._tag === "TooLarge") return failed("tooLarge");
        if (!agrees(declared, fetched.bytes)) return contradicted;
        if (Option.isNone(sharp)) return failed("unavailable");
        const metadata = yield* Effect.tryPromise({
          try: () => sharp.value(fetched.bytes).metadata(),
          catch: (cause) => ImageLibraryFailed.make({ cause }),
        }).pipe(Effect.option);

        if (Option.isNone(metadata)) return failed("unreadable");
        if (sharpFormats.get(metadata.value.format) !== declared) return contradicted;
        const { width, height } = metadata.value.autoOrient;
        const known = positive(width) !== null && positive(height) !== null;
        return {
          _tag: "Read" as const,
          metadata: { ...nothingKnown, width: known ? width : null, height: known ? height : null },
        };
      });

      const document = Effect.fn("FileProbe.document")(function* (key: Key) {
        const fetched = yield* files.read(key, { limit: maxByteSize.document });
        if (fetched._tag === "Missing") return failed("unreadable");
        if (fetched._tag === "TooLarge") return failed("tooLarge");
        if (!isPdf(fetched.bytes)) return contradicted;
        const pages = yield* countPdfPages(fetched.bytes);

        if (Option.exists(pages, (count) => count > maxPages)) return failed("tooManyPages");
        return {
          _tag: "Read" as const,
          metadata: { ...nothingKnown, pages: Option.getOrNull(pages) },
        };
      });

      const media = Effect.fn("FileProbe.media")(function* (
        key: Key,
        declared: ContentType,
        kind: "video" | "audio",
      ) {
        // The first bytes first: a file that is not the container declared never reaches the prober.
        const head = yield* files.read(key, { limit: maxByteSize[kind], first: signatureLength });
        if (head._tag === "Missing") return failed("unreadable");
        if (head._tag === "TooLarge") return failed("tooLarge");
        if (!agrees(declared, head.bytes)) return contradicted;
        const ran = yield* Effect.scoped(
          Effect.flatMap(files.address(key), (address) =>
            runFfprobe(settings.ffprobe, ffprobeArguments(address, declared)).pipe(
              Effect.map((outcome) => ({ outcome, address })),
            ),
          ),
        ).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.option,
        );
        if (Option.isNone(ran)) return failed("toolFailed");
        const { outcome, address } = ran.value;
        if (outcome === undefined) return failed("unavailable");
        if (outcome.exitCode !== 0) {
          // The address is a signed URL: kept out of the log.
          yield* Effect.logWarning("The media prober could not read a file").pipe(
            Effect.annotateLogs({
              exitCode: outcome.exitCode,
              stderr: outcome.stderr.replaceAll(address.input, "<address>").trim().slice(0, 2000),
            }),
          );
          return failed("unreadable");
        }
        const output = yield* decodeOutput(outcome.stdout).pipe(Effect.option);

        return Option.isNone(output)
          ? failed("toolFailed")
          : { _tag: "Read" as const, metadata: metadataFromFfprobe(output.value, kind) };
      });

      const probe = (key: Key, contentType: ContentType): Effect.Effect<Reading> =>
        Match.value(kindOf(contentType)).pipe(
          Match.literalsExhaustive({
            image: () => image(key, contentType),
            document: () => document(key),
            video: (kind) => media(key, contentType, kind),
            audio: (kind) => media(key, contentType, kind),
          }),
        );

      const engineOf = (contentType: ContentType): MediaProbeEngine => {
        const kind = kindOf(contentType);
        if (kind === "image") return "sharp";
        if (kind === "document") return "pdf";
        return "ffprobe";
      };

      const outcomeOfReading = (reading: Reading) => {
        if (reading._tag === "Read") return "read" as const;
        if (reading._tag === "Contradicted") return "contradicted" as const;
        return "failed" as const;
      };

      return {
        read: ({ key, contentType }) =>
          Effect.gen(function* () {
            const engine = engineOf(contentType);
            const started = yield* Clock.currentTimeMillis;
            const reading = yield* probe(key, contentType).pipe(
              Effect.timeoutOrElse({
                duration: probeTimeout,
                orElse: () => Effect.succeed(failed("timedOut")),
              }),
              Effect.tapCause(() =>
                Effect.flatMap(Clock.currentTimeMillis, (ended) =>
                  recordMediaProbe(engine, "error", Math.max(0, ended - started)),
                ),
              ),
            );
            const ended = yield* Clock.currentTimeMillis;
            yield* recordMediaProbe(
              engine,
              outcomeOfReading(reading),
              Math.max(0, ended - started),
            );

            return reading;
          }).pipe(slots.withPermits(1)),
      };
    }),
  ).pipe(
    // Node's child processes: the runners run on Node, the tests too, and Bun implements them.
    Layer.provide(NodeServices.layer),
  );

/** The probe with the settings from the environment (`PEAL_FFPROBE_PATH`, `PEAL_PROBES_AT_ONCE`). */
export const FileProbeFromConfig = Layer.unwrap(Effect.map(probeSettings, fileProbe));
