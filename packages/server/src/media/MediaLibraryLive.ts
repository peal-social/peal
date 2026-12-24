import { DeleteMediaAsset, LibraryFile, MediaLibrary } from "@peal/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { OperationalStore } from "../db/OperationalStore.ts";

const decodeRequest = Schema.decodeUnknownOption(
  Schema.Struct({
    input: Schema.Struct({
      mediaId: Schema.toType(DeleteMediaAsset.fields.mediaId),
      workspaceId: Schema.toType(DeleteMediaAsset.fields.workspaceId),
    }),
  }),
);

/** `MediaLibrary` middleware backed by the workspace's media rows. */
export const MediaLibraryLive: Layer.Layer<MediaLibrary> = Layer.effect(
  MediaLibrary,
  Effect.gen(function* () {
    const maybeStore = yield* Effect.serviceOption(OperationalStore);

    return (effect, options) =>
      Effect.gen(function* () {
        const request = decodeRequest(options.payload);
        if (Option.isNone(request)) {
          return yield* Effect.die("MediaLibrary guards a command that names no media");
        }

        const { mediaId, workspaceId } = request.value.input;
        const asset = Option.isSome(maybeStore)
          ? yield* maybeStore.value.getMediaAsset(workspaceId, mediaId).pipe(Effect.orDie)
          : null;

        return yield* Effect.provideService(effect, LibraryFile, { listed: asset !== null });
      });
  }),
);
