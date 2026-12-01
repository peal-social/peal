"use client";

import { useAtomValue } from "@effect/atom-react";
import { Option } from "effect";
import type { DateTime } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { kindOf } from "peal-domain-media/Asset/Format";
import type { ContentType } from "peal-domain-media/Asset/Format";
import type { Status } from "peal-domain-media/Asset/State";

import { detailsKey, mediaDetails } from "#media/atoms.ts";
import { withDetails } from "#media/media.ts";
import type { Media } from "#media/media.ts";
import type { AttachedMedia } from "#posts/media-fit.ts";
import type { MediaAttachment } from "#posts/shapes.ts";

/** What the composer reads of a file's details. */
type Details = Parameters<typeof withDetails>[1] & {
  readonly contentType: ContentType | null;
  readonly status: Status | null;
  readonly createdAt: DateTime.Utc | null;
  readonly byteSize: number;
};

/**
 * A file of the library as the composer reads it, from its details: none
 * while they are read, for a file gone, or one never declared.
 */
export const mediaOfDetails = (
  mediaId: string,
  details: Details | null
): Option.Option<Media> =>
  details === null ||
  details.contentType === null ||
  details.status === null ||
  details.createdAt === null
    ? Option.none()
    : Option.some(
        withDetails(
          {
            aiGenerated: false,
            altText: null,
            byteSize: details.byteSize,
            contentType: details.contentType,
            createdAt: details.createdAt,
            dimensions: null,
            durationMs: null,
            fileName: null,
            id: mediaId,
            kind: kindOf(details.contentType),
            pageCount: null,
            status: details.status,
            url: null,
          },
          details
        )
      );

/**
 * Whether a file was made by AI, which presets the platforms' AI labels:
 * as the media model keeps it (`aiGenerated`, given when the file is
 * declared or marked since).
 */
export const isMadeByAi = (media: Media): boolean => media.aiGenerated;

// Media ids are UUIDs: neither a slash nor a comma appears in one.
const lists = Atom.family((key: string) => {
  const [workspaceId = "", ids = ""] = key.split("/");
  const mediaIds = ids === "" ? [] : ids.split(",");

  return Atom.make((get) =>
    mediaIds.map((mediaId) => {
      const read = get(mediaDetails(detailsKey(workspaceId, mediaId)));

      return AsyncResult.isSuccess(read)
        ? mediaOfDetails(mediaId, read.value)
        : Option.none<Media>();
    })
  );
});

/**
 * The post's attachments, each with its file once read. A reordered list
 * reads the same files again from the atoms each row already holds.
 */
export const useAttachedMedia = (
  workspaceId: string,
  attachments: readonly MediaAttachment[]
): readonly AttachedMedia[] => {
  const media = useAtomValue(
    lists(
      `${workspaceId}/${attachments.map(({ mediaId }) => mediaId).join(",")}`
    )
  );

  return attachments.map(({ altText, mediaId }, index) => ({
    altText,
    media: media[index] ?? Option.none(),
    mediaId,
  }));
};
