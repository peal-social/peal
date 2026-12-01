"use client";

import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";

import { addressKey, mediaAddress } from "#media/atoms.ts";
import { readsAddress } from "#media/media.ts";
import type { Media } from "#media/media.ts";

import { MediaThumbnail } from "./media-thumbnail.tsx";

// A ready image or video, shown from its address in the bucket, which the
// media model signs for the member (`Download`); its kind's icon until then.
const Signed = ({
  media,
  sizes,
  workspaceId,
}: {
  readonly media: Media;
  readonly sizes: string;
  readonly workspaceId: string;
}) => {
  const address = useAtomValue(mediaAddress(addressKey(workspaceId, media.id)));

  return (
    <MediaThumbnail
      media={{
        ...media,
        url: AsyncResult.isSuccess(address) ? address.value : null,
      }}
      sizes={sizes}
    />
  );
};

/**
 * A member's file, shown small as `MediaThumbnail` shows it, from the
 * address the media model signs for them when it is a ready image or
 * video (`readsAddress`); any other file reads no address and shows its
 * kind's icon.
 */
export const AddressedThumbnail = ({
  media,
  sizes,
  workspaceId,
}: {
  readonly media: Media;
  readonly sizes: string;
  readonly workspaceId: string;
}) =>
  readsAddress(media) ? (
    <Signed media={media} sizes={sizes} workspaceId={workspaceId} />
  ) : (
    <MediaThumbnail media={media} sizes={sizes} />
  );
