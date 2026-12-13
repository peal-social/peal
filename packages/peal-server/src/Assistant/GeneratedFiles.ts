import * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import { type ContentType, formats, type Kind } from "peal-domain-media/Asset/Format";
import { keyOf } from "peal-domain-media/Asset/Key";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import type { Actor } from "peal-domain-shared/Actor";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { StoredFiles } from "../Media/StoredFiles.ts";
import { randomUuid } from "../RandomIds.ts";
import { ActingSession, actingAs } from "./ActingAs.ts";
import type { Made } from "./Makers.ts";

/** Why a file could not be kept or read, in the assistant's failure reasons. */
export type FileFailure = "storageFull" | "notStored" | "unusableAnswer" | "mediaUnavailable";

/** A ready file of the workspace, as a generation reads it. */
export interface ReadyFile {
  readonly assetId: MediaAssetId;
  readonly contentType: ContentType;
  readonly kind: Kind;
  readonly byteSize: number;
  readonly aiGenerated: boolean;
}

/**
 * The workspace's media as the assistant reaches it, as the member who
 * asked: what a provider made kept as a file of theirs (declared, its
 * bytes stored where an upload would send them, completed, then probed by
 * media), a ready file read, a short-lived link the composer fetches one
 * from, and a transcript kept as a description. Every call goes through
 * the media model's own commands and reads, its storage room and its
 * permissions checked as for the member's own upload.
 */
export class GeneratedFiles extends Context.Service<
  GeneratedFiles,
  {
    /** Keeps what was made as the member's file; `aiGenerated` unless it is only the member's own files put together. */
    readonly keep: (
      actor: Actor,
      made: Made,
      fileName: string,
      aiGenerated?: boolean,
    ) => Effect.Effect<MediaAssetId, FileFailure>;
    readonly ready: (actor: Actor, assetId: MediaAssetId) => Effect.Effect<ReadyFile, FileFailure>;
    readonly read: (
      actor: Actor,
      file: ReadyFile,
      limit: number,
    ) => Effect.Effect<Uint8Array, FileFailure>;
    readonly linkOf: (actor: Actor, assetId: MediaAssetId) => Effect.Effect<string, FileFailure>;
    readonly describe: (
      actor: Actor,
      assetId: MediaAssetId,
      text: string,
    ) => Effect.Effect<boolean>;
  }
>()("Peal/Assistant/GeneratedFiles") {}

const workspaceOf = (actor: Actor): WorkspaceId | undefined =>
  actor._tag === "Member" ? actor.workspaceId : undefined;

const tagOf = (cause: unknown): string | undefined =>
  Predicate.hasProperty(cause, "_tag") ? String(cause._tag) : undefined;

/** The files over media's member client (in process, its actor named per call) and the bucket's {@link StoredFiles}. */
export const GeneratedFilesLive = Layer.effect(
  GeneratedFiles,
  Effect.gen(function* () {
    const media = yield* MediaApi.client;
    const stored = yield* StoredFiles;
    const optionsOf = (actor: Actor) =>
      actingAs(actor).pipe(Effect.map((headers) => ({ headers, consistency: "strong" as const })));

    const ready = (actor: Actor, assetId: MediaAssetId) =>
      Effect.gen(function* () {
        const options = yield* optionsOf(actor);
        const details = yield* media.Details.get(assetId, options).pipe(
          Effect.mapError(() => "mediaUnavailable" as const),
        );
        if (
          details === null ||
          details.workspaceId !== workspaceOf(actor) ||
          details.status !== "ready" ||
          details.contentType === null ||
          details.kind === null
        ) {
          return yield* Effect.fail("mediaUnavailable" as const);
        }

        return {
          assetId,
          contentType: details.contentType,
          kind: details.kind,
          byteSize: details.byteSize,
          aiGenerated: details.aiGenerated,
        } satisfies ReadyFile;
      });

    return GeneratedFiles.of({
      keep: (actor, made, fileName, aiGenerated = true) =>
        Effect.gen(function* () {
          const workspaceId = workspaceOf(actor);
          if (workspaceId === undefined) return yield* Effect.fail("notStored" as const);
          const rawAssetId = yield* randomUuid;
          const assetId = MediaAssetId.make(rawAssetId);
          const createOptions = yield* optionsOf(actor);
          yield* media
            .CreateUpload(
              {
                assetId,
                workspaceId,
                contentType: made.contentType,
                byteSize: made.bytes.byteLength,
                fileName: `${fileName}.${formats[made.contentType].extension}`,
                aiGenerated,
              },
              createOptions,
            )
            .pipe(
              Effect.mapError((rejection): FileFailure => {
                const tag = tagOf(rejection);
                if (tag === "StorageFull") return "storageFull";
                return tag === "TooLarge" || tag === "UnsupportedType"
                  ? "unusableAnswer"
                  : "notStored";
              }),
            );
          const written = yield* stored.write(
            keyOf(workspaceId, assetId, made.contentType),
            made.contentType,
            made.bytes,
          );
          if (!written) return yield* Effect.fail("notStored" as const);
          const completeOptions = yield* optionsOf(actor);
          yield* media
            .CompleteUpload({ assetId, workspaceId }, completeOptions)
            .pipe(Effect.mapError(() => "notStored" as const));

          return assetId;
        }),
      ready,
      read: (actor, file, limit) =>
        Effect.gen(function* () {
          const workspaceId = workspaceOf(actor);
          if (workspaceId === undefined) return yield* Effect.fail("mediaUnavailable" as const);
          const fetched = yield* stored.read(keyOf(workspaceId, file.assetId, file.contentType), {
            limit,
          });

          return fetched._tag === "Bytes"
            ? fetched.bytes
            : yield* Effect.fail("mediaUnavailable" as const);
        }),
      linkOf: (actor, assetId) =>
        actingAs(actor).pipe(
          Effect.flatMap((headers) => media.Download({ assetId }, { headers })),
          Effect.mapBoth({
            onFailure: () => "mediaUnavailable" as const,
            onSuccess: ({ download }) => download.url,
          }),
        ),
      describe: (actor, assetId, text) =>
        Effect.gen(function* () {
          const workspaceId = workspaceOf(actor);
          if (workspaceId === undefined) return false;
          const options = yield* optionsOf(actor);

          return yield* media.DescribeAsset({ assetId, workspaceId, altText: text }, options).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
        }),
    });
  }),
);

/**
 * The files over the media model hosted in `media` (the same Layer value
 * the server built, so built once with it), called in process through
 * {@link ActingSession}, which names each call's actor.
 */
export const generatedFilesOver = <A, E, R>(media: Layer.Layer<A, E, R>) =>
  GeneratedFilesLive.pipe(
    Layer.provide(Domain.protocolInProcess(MediaApi)),
    Layer.provide(Layer.merge(media, ActingSession)),
  );
