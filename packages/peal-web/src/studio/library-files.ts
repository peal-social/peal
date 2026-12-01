"use client";

import { useAtomValue } from "@effect/atom-react";
import { Effect, Option, Schedule } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { GenerationId } from "peal-domain-assistant/Generation/Generation.id";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";

import { domainRuntime } from "#api/atoms.ts";
import { AssistantApi, inWorkspace, MediaApi } from "#api/domain.ts";
import type { Media } from "#media/media.ts";
import { mediaOfDetails } from "#posts/attached-media.ts";
import { FileNotReady } from "#studio/file-not-ready.ts";
import { FileRejected } from "#studio/file-rejected.ts";
import { GenerationFailed } from "#studio/generation-failed.ts";

// The library's files as the editor reads them: each one's details and its
// address in the bucket, which the media model's `Download` signs for the
// member, so the preview shows it.

/** One file, its details and its signed address; none when it is gone or not ready. */
const fileOf = (workspaceId: string, mediaId: string) =>
  MediaApi.Client.pipe(
    Effect.flatMap((media) =>
      Effect.gen(function* read() {
        const assetId = MediaAssetId.make(mediaId);

        const details = yield* media.Details.get(
          assetId,
          inWorkspace(workspaceId)
        );

        const found = mediaOfDetails(mediaId, details);

        if (Option.isNone(found) || found.value.status !== "ready") {
          return found;
        }

        const { download } = yield* media.Download(
          { assetId },
          inWorkspace(workspaceId)
        );

        return Option.some<Media>({ ...found.value, url: download.url });
      })
    )
  );

// Media ids are UUIDs: neither a slash nor a comma appears in one.
const files = Atom.family((key: string) => {
  const [workspaceId = "", ids = ""] = key.split("/");
  const mediaIds = ids === "" ? [] : ids.split(",");

  return domainRuntime.atom(
    Effect.all(
      mediaIds.map((mediaId) =>
        fileOf(workspaceId, mediaId).pipe(
          Effect.orElseSucceed(() => Option.none<Media>())
        )
      )
    ).pipe(
      Effect.map((each) =>
        each.flatMap((one) => (Option.isSome(one) ? [one.value] : []))
      )
    )
  );
});

/** The library files a document names, once every one has answered. */
export interface LibraryFiles {
  /** Whether the files are still being read. */
  readonly loading: boolean;
  /** Each file read, by id; one the library no longer has is missing. */
  readonly byId: ReadonlyMap<string, Media>;
}

/** Reads the library's files by id, with addresses the preview shows them from. */
export const useLibraryFiles = (
  workspaceId: string,
  mediaIds: readonly string[]
): LibraryFiles => {
  const result = useAtomValue(files(`${workspaceId}/${mediaIds.join(",")}`));

  return {
    byId: new Map(
      AsyncResult.isSuccess(result)
        ? result.value.map((media) => [media.id, media])
        : []
    ),
    loading: !AsyncResult.isSuccess(result) && !AsyncResult.isFailure(result),
  };
};

/**
 * A file just made, once the media model probed it ready, with its
 * address: read every two seconds, for ten minutes at most (a video is
 * probed before it is ready).
 */
export const readyFile = domainRuntime.fn(
  (input: { readonly mediaId: string; readonly workspaceId: string }) =>
    fileOf(input.workspaceId, input.mediaId).pipe(
      Effect.flatMap(
        (found): Effect.Effect<Media, FileNotReady | FileRejected> => {
          if (Option.isNone(found) || found.value.status === "rejected") {
            return Effect.fail(new FileRejected({ mediaId: input.mediaId }));
          }

          return found.value.status === "ready" && found.value.url !== null
            ? Effect.succeed(found.value)
            : Effect.fail(new FileNotReady({ mediaId: input.mediaId }));
        }
      ),
      Effect.retry({
        schedule: Schedule.spaced("2 seconds"),
        times: 300,
        while: (failure) => failure instanceof FileNotReady,
      })
    )
);

/**
 * A video or slideshow the assistant made, once its job ended: its file's
 * id, or why it failed. Read every five seconds, for 45 minutes at most
 * (past its deadline, the model ends it interrupted).
 */
export const generatedFile = domainRuntime.fn(
  (input: { readonly generationId: string; readonly workspaceId: string }) =>
    AssistantApi.Client.pipe(
      Effect.flatMap((assistant) =>
        assistant.Progress.get(
          GenerationId.make(input.generationId),
          inWorkspace(input.workspaceId)
        )
      ),
      Effect.flatMap(
        (progress): Effect.Effect<string, FileNotReady | GenerationFailed> => {
          const ending = progress?.ending;

          if (ending === null || ending === undefined) {
            return Effect.fail(
              new FileNotReady({ mediaId: input.generationId })
            );
          }

          return ending._tag === "Succeeded"
            ? Effect.succeed<string>(ending.assetId)
            : Effect.fail(new GenerationFailed({ reason: ending.reason }));
        }
      ),
      Effect.retry({
        schedule: Schedule.spaced("5 seconds"),
        times: 540,
        while: (failure) => failure instanceof FileNotReady,
      })
    )
);
