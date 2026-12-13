import * as Effect from "effect/Effect";
import { InternalApi as MediaInternalApi } from "peal-domain-media/InternalApi.api";
import { Files, FileUnavailable } from "peal-domain-publishing/Post/Files.external";

/**
 * The publishing model's `Files`, over the media model's internal Api: a
 * post holds a file with `HoldAsset` and lets it go with `ReleaseAsset`,
 * each under a command id named after the event that asked and the file,
 * so a second run of the policy asks once. A file media will not let the
 * post hold (gone, another workspace's, not ready, audio) is unavailable.
 */
export const FilesLive = Files.toLayer(
  Effect.gen(function* () {
    const media = yield* MediaInternalApi.Client;

    return {
      hold: ({ assetId, workspaceId, postId, occurrence }) =>
        media
          .HoldAsset(
            { assetId, workspaceId, holder: { type: "post", id: postId } },
            { commandId: `hold:${occurrence}:${assetId}` },
          )
          .pipe(
            Effect.asVoid,
            Effect.catchTag(["AssetNotFound", "NotPublishable"], () =>
              Effect.fail(FileUnavailable.make({ assetId })),
            ),
            // The id names the event, the post and the file, which are the whole input.
            Effect.catchTag(
              ["RpcClientError", "ConsistencyTimeout", "CommandIdReused"],
              Effect.die,
            ),
          ),
      release: ({ assetId, postId, occurrence }) =>
        media
          .ReleaseAsset(
            { assetId, holder: { type: "post", id: postId } },
            { commandId: `release:${occurrence}:${assetId}` },
          )
          .pipe(Effect.asVoid, Effect.orDie),
    };
  }),
);
