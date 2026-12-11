import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import {
  AltTextTooLong,
  IdempotencyKeyReused,
  InvalidCursor,
  MediaInUse,
  MediaRejected,
  MediaTooLarge,
  PartsNotOpen,
  StorageFull,
  UnsupportedMediaType,
  UploadExpired,
  UploadNotPending,
} from "peal-contract/Errors";
import type { UploadSchema } from "peal-contract/MediaGroup";
import { PublicApi } from "peal-contract/PublicApi";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { validateMediaFile } from "peal-domain-publishing/Rules/Check";
import { MediaType } from "peal-domain-publishing/Rules/MediaType";
import { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { StoredFiles } from "../Media/StoredFiles.ts";
import { PublicHttp } from "../Outbound/PublicHttp.ts";
import { MediaAnswers } from "./Answering.ts";
import { answer, atSurface, idempotency, workspaceOf } from "./Domain.ts";
import { importMediaFromUrl, mediaNotFound, readPublicMedia, waitForProbe } from "./MediaImport.ts";

type PublicUpload = typeof UploadSchema.Type;
const notFound = mediaNotFound;

const transcodeViolationTags: ReadonlySet<string> = new Set([
  "mediaTypeUnsupported",
  "mediaTooLarge",
  "mediaTooSmall",
  "videoTooLong",
  "videoTooShort",
  "tooManyPixels",
  "sideOutOfRange",
  "sideSumTooLarge",
  "aspectRatioUnsupported",
]);

/** The upload target the model signs, as the contract shows it. */
const uploadOf = (
  target:
    | { readonly _tag: "Single"; readonly request: PublicUpload["requests"][number]["request"] }
    | {
        readonly _tag: "Multipart";
        readonly parts: ReadonlyArray<{
          readonly partNumber: number;
          readonly byteSize: number;
          readonly request: PublicUpload["requests"][number]["request"];
        }>;
      },
  byteSize: number,
  completeBy: PublicUpload["completeBy"],
): PublicUpload => ({
  requests:
    target._tag === "Single"
      ? [
          {
            partNumber: null,
            byteSize,
            request: { ...target.request, headers: { ...target.request.headers } },
          },
        ]
      : target.parts.map((part) => ({
          partNumber: part.partNumber,
          byteSize: part.byteSize,
          request: { ...part.request, headers: { ...part.request.headers } },
        })),
  completeBy,
});

/** The media group: the media Api, in process, as the request's caller, in the contract's shapes. */
export const MediaGroupLive = HttpApiBuilder.group(PublicApi, "media", (handlers) =>
  Effect.gen(function* () {
    const media = yield* MediaApi.Client;
    // What an import fetches with and stores into, as the server holds them.
    const files = yield* StoredFiles;
    const http = yield* PublicHttp;

    // An upload's answer is read through `answers` (`Answering.ts`).
    const answers = yield* MediaAnswers;

    const details = (
      id: string,
      headers: Parameters<typeof atSurface>[1],
      from: typeof media = media,
    ) => readPublicMedia(id, headers, from);

    /** The signed requests of a pending file; a large file's parts may take a moment to open. */
    const target = (id: string, headers: Parameters<typeof atSurface>[1]) =>
      media.Target({ assetId: MediaAssetId.make(id) }, { headers: atSurface("api", headers) }).pipe(
        Effect.retry({
          while: (error) => (error as { readonly _tag?: string })._tag === "PartsNotOpen",
          schedule: Schedule.spaced("200 millis"),
          times: 10,
        }),
        answer({
          AssetNotFound: notFound,
          AssetExpired: UploadExpired,
          NotPending: UploadNotPending,
          PartsNotOpen,
        }),
      );

    const commandOptions = Effect.fn("commandOptions")(function* (
      workspaceId: string,
      operation: string,
      key: string | undefined,
      requestHeaders: Parameters<typeof atSurface>[1],
      body: unknown,
    ) {
      const { commandId } = yield* idempotency(workspaceId, operation, key, body);
      return {
        headers: atSurface("api", requestHeaders),
        consistency: "strong" as const,
        ...(commandId === undefined ? {} : { commandId }),
      };
    });

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const page = yield* media
            .List(query.status === undefined ? {} : { status: query.status }, {
              headers: atSurface("api", request.headers),
              ...(query.limit === undefined ? {} : { take: query.limit }),
              ...(query.cursor === undefined ? {} : { after: query.cursor }),
            })
            .pipe(answer({ InvalidCursor }));
          return {
            items: page.entries.map((row) => ({
              id: row.assetId,
              status: row.status,
              contentType: row.contentType,
              byteSize: row.byteSize,
              createdAt: row.createdAt,
            })),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "import",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const keys = yield* idempotency(
            workspaceId,
            "media.import",
            headers["idempotency-key"],
            payload,
          );
          return yield* importMediaFromUrl({
            workspaceId,
            assetId: MediaAssetId.make(yield* keys.idOf("media")),
            url: payload.url,
            ...(payload.fileName === undefined ? {} : { fileName: payload.fileName }),
            ...(payload.altText === undefined ? {} : { altText: payload.altText }),
            ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
            headers: request.headers,
          }).pipe(
            Effect.provideService(MediaApi.Client, media),
            Effect.provideService(MediaAnswers, answers),
            Effect.provideService(StoredFiles, files),
            Effect.provideService(PublicHttp, http),
            Effect.catchTag("MediaRejected", Effect.die),
          );
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const keys = yield* idempotency(
            workspaceId,
            "media.create",
            headers["idempotency-key"],
            payload,
          );
          const assetId = MediaAssetId.make(yield* keys.idOf("media"));
          const receipt = yield* media
            .CreateUpload(
              {
                assetId,
                workspaceId,
                contentType: payload.contentType,
                byteSize: payload.byteSize,
                ...(payload.fileName === undefined ? {} : { fileName: payload.fileName }),
                ...(payload.altText === undefined ? {} : { altText: payload.altText }),
              },
              {
                headers: atSurface("api", request.headers),
                consistency: "strong",
                ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
              },
            )
            .pipe(
              answer({
                AssetExists: IdempotencyKeyReused,
                UnsupportedType: UnsupportedMediaType,
                TooLarge: MediaTooLarge,
                AltTextTooLong,
                StorageFull,
                // InvalidAssetId is left a defect: the id is the server's own.
              }),
            );
          const file = yield* details(assetId, request.headers, answers).pipe(
            Effect.catchTag("MediaNotFound", Effect.die),
          );
          const signed = yield* target(assetId, request.headers).pipe(
            Effect.catchTags({
              MediaNotFound: Effect.die,
              UploadExpired: Effect.die,
              // A retry under the same key, after the bytes were sent: nothing is left to sign.
              UploadNotPending: () => Effect.undefined,
              PartsNotOpen: () => Effect.undefined,
            }),
          );
          return {
            media: file,
            upload:
              signed === undefined
                ? { requests: [], completeBy: receipt.reply.windowEndsAt }
                : uploadOf(signed, payload.byteSize, receipt.reply.windowEndsAt),
          };
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          return yield* details(params.mediaId, request.headers);
        }),
      )
      .handle(
        "upload",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const signed = yield* target(params.mediaId, request.headers);
          const file = yield* details(params.mediaId, request.headers, answers);
          return uploadOf(signed, file.byteSize, null);
        }),
      )
      .handle(
        "complete",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          yield* media
            .CompleteUpload(
              { assetId: MediaAssetId.make(params.mediaId), workspaceId },
              yield* commandOptions(
                workspaceId,
                "media.complete",
                headers["idempotency-key"],
                request.headers,
                params,
              ),
            )
            .pipe(
              answer({
                AssetNotFound: notFound,
                AssetExpired: UploadExpired,
                AssetRejected: MediaRejected,
              }),
            );
          return yield* details(params.mediaId, request.headers, answers);
        }),
      )
      .handle(
        "prepare",
        Effect.fn(function* ({ headers, params, payload, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const file = payload.waitForProbe
            ? yield* waitForProbe(params.mediaId, request.headers, media)
            : yield* details(params.mediaId, request.headers, media);
          if (file.status === "rejected") {
            return yield* MediaRejected.make(
              file.rejection === null ? {} : { reason: file.rejection },
            );
          }
          const platforms = payload.platforms ?? PlatformName.literals;
          const decodedType = Schema.decodeOption(MediaType)(file.contentType);
          const assetId = MediaAssetId.make(file.id);

          const results = platforms.map((platform) => {
            if (file.status !== "ready") {
              return {
                platform,
                ready: false,
                transcodeRequired: false,
                reasons: [file.status === "pending" ? "uploadPending" : "probePending"],
                violations: [],
              };
            }
            if (decodedType._tag === "None") {
              return {
                platform,
                ready: false,
                transcodeRequired: true,
                reasons: ["mediaTypeUnsupported"],
                violations: [
                  {
                    _tag: "mediaTypeUnsupported",
                    platform,
                    assetId: file.id,
                    contentType: file.contentType,
                  },
                ],
              };
            }
            const rawViolations = validateMediaFile(
              platform,
              {
                assetId,
                type: decodedType.value,
                byteSize: file.byteSize,
                width: file.metadata?.width ?? null,
                height: file.metadata?.height ?? null,
                durationMs: file.metadata?.durationMs ?? null,
              },
              {
                ...(payload.format === undefined ? {} : { format: payload.format }),
                altText: file.altText ?? "",
              },
            );
            const violations = rawViolations.map((violation) => {
              const { socialAccountId: _ignored, ...rest } = violation as Record<string, unknown>;
              return rest;
            });
            const reasons = [...new Set(rawViolations.map((violation) => violation._tag))];
            const transcodeRequired = rawViolations.some((violation) =>
              transcodeViolationTags.has(violation._tag),
            );
            return {
              platform,
              ready: violations.length === 0,
              transcodeRequired,
              reasons,
              violations,
            };
          });

          return {
            media: file,
            ready: file.status === "ready" && results.every((entry) => entry.ready),
            transcodeRequired: results.some((entry) => entry.transcodeRequired),
            platforms: results,
          };
        }),
      )
      .handle(
        "describe",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          yield* media
            .DescribeAsset(
              { assetId: MediaAssetId.make(params.mediaId), workspaceId, altText: payload.altText },
              yield* commandOptions(
                workspaceId,
                "media.describe",
                headers["idempotency-key"],
                request.headers,
                { params, payload },
              ),
            )
            .pipe(answer({ AssetNotFound: notFound, AltTextTooLong }));
          return yield* details(params.mediaId, request.headers, answers);
        }),
      )
      .handle(
        "delete",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          yield* media
            .DeleteAsset(
              { assetId: MediaAssetId.make(params.mediaId), workspaceId },
              yield* commandOptions(
                workspaceId,
                "media.delete",
                headers["idempotency-key"],
                request.headers,
                params,
              ),
            )
            .pipe(answer({ AssetNotFound: notFound, InUse: MediaInUse }));
        }),
      );
  }),
);
