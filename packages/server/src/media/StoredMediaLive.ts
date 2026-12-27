import type { Actor } from "@peal/domain";
import {
  CreatePost,
  CurrentActor,
  MediaCheckUnavailable,
  MediaFileMissing,
  requireWorkspaceAccess,
  StoredMedia,
} from "@peal/domain";
import type { MediaAssetId, WorkspaceId } from "@peal/shared/Ids";
import { coverMediaIdOf } from "@peal/shared/TargetOptions";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { hasLocalMediaFile } from "../adapters/social/MediaFetch.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { isMediaFileStored, makeStorageHttpClient, MediaStorage } from "./MediaStorage.ts";

const PostContentRequest = Schema.Struct({
  input: Schema.toType(
    Schema.Struct({
      parts: CreatePost.fields.parts,
      targets: CreatePost.fields.targets,
      workspaceId: CreatePost.fields.workspaceId,
    }),
  ),
});

const decodePostContentRequest = Schema.decodeUnknownOption(PostContentRequest);

const mediaIdsOf = (input: typeof PostContentRequest.Type.input): ReadonlySet<MediaAssetId> =>
  new Set([
    ...[...input.parts, ...input.targets.flatMap((target) => target.overrideParts ?? [])].flatMap(
      (part) => part.mediaIds,
    ),
    ...input.targets.flatMap(({ options }) => coverMediaIdOf(options) ?? []),
  ]);

/** The check tells whether a file exists, so only someone who may write the post gets an answer. */
const mayWritePosts = (actor: Actor, workspaceId: WorkspaceId): Effect.Effect<boolean> =>
  requireWorkspaceAccess(workspaceId, "workspace:write", "workspace:write").pipe(
    Effect.provideService(CurrentActor, actor),
    Effect.option,
    Effect.map(Option.isSome),
  );

/** `StoredMedia` middleware backed by the workspace's media rows and storage. */
export const StoredMediaLive: Layer.Layer<StoredMedia> = Layer.effect(
  StoredMedia,
  Effect.gen(function* () {
    // Without a store there are no media rows, and nothing can be published either.
    const maybeLibrary = Option.all({
      config: yield* Effect.serviceOption(ServerConfig),
      store: yield* Effect.serviceOption(OperationalStore),
    });
    const maybeMediaStorage = yield* Effect.serviceOption(MediaStorage);
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    const httpClient = Option.getOrUndefined(Option.map(maybePublicHttp, makeStorageHttpClient));

    const requireFiles = (workspaceId: WorkspaceId, mediaIds: ReadonlySet<MediaAssetId>) =>
      Effect.gen(function* () {
        if (Option.isNone(maybeLibrary)) {
          return;
        }
        const { config, store } = maybeLibrary.value;
        const uniqueIds = [...mediaIds];
        const assets = yield* store.listMediaAssetsByIds(workspaceId, uniqueIds).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not check that a post's media is stored").pipe(
              Effect.annotateLogs({ mediaIds: uniqueIds, reason: error.reason, workspaceId }),
              Effect.andThen(
                new MediaCheckUnavailable({
                  reason: "Peal can't reach media storage right now. Try again in a moment.",
                }),
              ),
            ),
          ),
        );
        const assetsById = new Map(assets.map((asset) => [asset.mediaAssetId, asset]));
        const checks: {
          readonly asset: (typeof assets)[number];
          readonly mediaId: MediaAssetId;
        }[] = [];

        for (const mediaId of uniqueIds) {
          const asset = assetsById.get(mediaId);
          if (asset === undefined) {
            return yield* new MediaFileMissing({
              mediaId,
              reason: `Media "${mediaId}" has no uploaded file. Upload it first, or remove it from the post.`,
            });
          }
          checks.push({ asset, mediaId });
        }

        yield* Effect.forEach(
          checks,
          ({ asset, mediaId }) =>
            Effect.gen(function* () {
              const stored = yield* isMediaFileStored({
                asset,
                config,
                hasLocalFile: hasLocalMediaFile,
                httpClient,
                maybeMediaStorage,
              });
              if (!stored) {
                return yield* new MediaFileMissing({
                  mediaId,
                  reason: `Media "${mediaId}" has no uploaded file. Upload it first, or remove it from the post.`,
                });
              }
            }).pipe(
              Effect.catchIf(
                (error) => error._tag !== "MediaFileMissing",
                (error) =>
                  Effect.logWarning("Could not check that a post's media is stored").pipe(
                    Effect.annotateLogs({ mediaId, reason: error.reason, workspaceId }),
                    Effect.andThen(
                      new MediaCheckUnavailable({
                        reason: "Peal can't reach media storage right now. Try again in a moment.",
                      }),
                    ),
                  ),
              ),
            ),
          { concurrency: 4, discard: true },
        );
      });

    return (effect, options) =>
      Effect.gen(function* () {
        const request = decodePostContentRequest(options.payload);
        if (Option.isNone(request)) {
          return yield* Effect.die("StoredMedia guards a command that carries no post content");
        }

        const { workspaceId } = request.value.input;
        const actor = yield* CurrentActor;
        const mediaIds = mediaIdsOf(request.value.input);
        if (mediaIds.size > 0 && (yield* mayWritePosts(actor, workspaceId))) {
          yield* requireFiles(workspaceId, mediaIds);
        }

        return yield* effect;
      });
  }),
);
