import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Schedule from "effect/Schedule";
import {
  AltTextTooLong,
  ImportFailed,
  IdempotencyKeyReused,
  InvalidCursor,
  MediaInUse,
  MediaNotFound,
  MediaRejected,
  MediaTooLarge,
  PartsNotOpen,
  StorageFull,
  UnsupportedMediaType,
  UploadExpired,
  UploadNotPending,
} from "peal-contract/Errors";
import type { MediaSchema, UploadSchema } from "peal-contract/MediaGroup";
import { PublicApi } from "peal-contract/PublicApi";
import { keyOf } from "peal-domain-media/Asset/Key";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { fetchForImport } from "../Media/Import.ts";
import { StoredFiles } from "../Media/StoredFiles.ts";
import { PublicHttp } from "../Outbound/PublicHttp.ts";
import { MediaAnswers } from "./Answering.ts";
import { answer, atSurface, idempotency, workspaceOf } from "./Domain.ts";

type PublicMedia = typeof MediaSchema.Type;
type PublicUpload = typeof UploadSchema.Type;

const notFound = (rejection: { readonly assetId: string }) =>
  MediaNotFound.make({ mediaId: rejection.assetId });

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

    const details = Effect.fn(function* (
      id: string,
      headers: Parameters<typeof atSurface>[1],
      from: typeof media = media,
    ) {
      const file = yield* from.Details.get(MediaAssetId.make(id), {
        headers: atSurface("api", headers),
      }).pipe(answer({ AssetNotFound: notFound }));
      if (
        file === null ||
        file.status === null ||
        file.contentType === null ||
        file.kind === null ||
        file.createdAt === null
      ) {
        return yield* MediaNotFound.make({ mediaId: id });
      }
      const failure = file.probe === null || file.probe === "pending" ? null : file.probe;
      return {
        id,
        status: file.status,
        contentType: file.contentType,
        kind: file.kind,
        byteSize: file.byteSize,
        fileName: file.fileName,
        altText: file.altText,
        createdAt: file.createdAt,
        metadata: file.metadata === null ? null : { ...file.metadata },
        probeFailure: failure,
        rejection: file.rejection,
        usedBy: file.holders.map((holder) => ({ ...holder })),
      } satisfies PublicMedia;
    });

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

    const commandOptions = (
      workspaceId: string,
      operation: string,
      key: string | undefined,
      requestHeaders: Parameters<typeof atSurface>[1],
      body: unknown,
    ) => {
      const { commandId } = idempotency(workspaceId, operation, key, body);
      return {
        headers: atSurface("api", requestHeaders),
        consistency: "strong" as const,
        ...(commandId === undefined ? {} : { commandId }),
      };
    };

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
          const keys = idempotency(
            workspaceId,
            "media.import",
            headers["idempotency-key"],
            payload,
          );
          const assetId = MediaAssetId.make(keys.idOf("media"));
          // A retry under the same key, once stored: the file as it is now.
          const before = yield* details(assetId, request.headers, answers).pipe(Effect.option);
          if (before._tag === "Some") return before.value;
          const fetched = yield* fetchForImport(payload.url).pipe(
            Effect.provideService(PublicHttp, http),
            Effect.catchTag(
              "ImportRefused",
              (refused): Effect.Effect<never, ImportFailed | UnsupportedMediaType> =>
                refused.reason === "unsupportedType"
                  ? Effect.fail(
                      UnsupportedMediaType.make(
                        refused.contentType === undefined
                          ? {}
                          : { contentType: refused.contentType },
                      ),
                    )
                  : Effect.fail(ImportFailed.make({ reason: refused.reason })),
            ),
          );
          const options = {
            headers: atSurface("api", request.headers),
            consistency: "strong" as const,
          };
          yield* media
            .CreateUpload(
              {
                assetId,
                workspaceId,
                contentType: fetched.contentType,
                byteSize: fetched.bytes.byteLength,
                ...(payload.fileName === undefined ? {} : { fileName: payload.fileName }),
                ...(payload.altText === undefined ? {} : { altText: payload.altText }),
              },
              {
                ...options,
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
              }),
            );
          // The bytes go where a client's upload would send them, then the upload is completed and probed.
          yield* files.write(
            keyOf(workspaceId, assetId, fetched.contentType),
            fetched.contentType,
            fetched.bytes,
          );
          yield* media.CompleteUpload({ assetId, workspaceId }, options).pipe(
            answer({
              AssetNotFound: notFound,
              AssetExpired: UploadExpired,
              AssetRejected: MediaRejected,
            }),
            Effect.orDie,
          );
          return yield* details(assetId, request.headers, answers).pipe(Effect.orDie);
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const keys = idempotency(
            workspaceId,
            "media.create",
            headers["idempotency-key"],
            payload,
          );
          const assetId = MediaAssetId.make(keys.idOf("media"));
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
              UploadNotPending: () => Effect.succeed(undefined),
              PartsNotOpen: () => Effect.succeed(undefined),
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
              commandOptions(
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
        "describe",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          yield* media
            .DescribeAsset(
              { assetId: MediaAssetId.make(params.mediaId), workspaceId, altText: payload.altText },
              commandOptions(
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
              commandOptions(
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
