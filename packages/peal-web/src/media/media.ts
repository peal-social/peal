import { DateTime } from "effect";
import type { AssetRow } from "peal-domain-media/Asset/AssetIndex";
import { kindOf } from "peal-domain-media/Asset/Format";
import type { ContentType, Kind } from "peal-domain-media/Asset/Format";
import type { Status } from "peal-domain-media/Asset/State";

/**
 * A file of the workspace's library as every screen reads it: a row of the
 * media model's `List`, and what its `Details` add once read (its name,
 * its description).
 */
export interface Media {
  readonly id: string;
  readonly contentType: ContentType;
  readonly kind: Kind;
  readonly byteSize: number;
  /** Declared and not sent yet, being checked, stored and probed, ready, or refused. */
  readonly status: Status;
  readonly createdAt: DateTime.Utc;
  /** The name it had on the device; never in a list's row, which keeps no personal data. */
  readonly fileName: string | null;
  readonly altText: string | null;
  /** Whether the file was made or changed by AI: what presets the platforms' AI labels. */
  readonly aiGenerated: boolean;
  /** What the probe read, once it did: as displayed, in pixels. */
  readonly dimensions: {
    readonly width: number;
    readonly height: number;
  } | null;
  readonly durationMs: number | null;
  readonly pageCount: number | null;
  /**
   * Where the browser reads the file, once known: a row or a file's
   * details carry none, as the media model signs an address only when
   * asked (`Download`, read by `AddressedThumbnail`), so none until then,
   * and the file shows as its kind's icon.
   */
  readonly url: string | null;
}

/**
 * Whether a file shows from its address in the bucket, which a member
 * reads signed (`Download`): a ready image or video whose address is not
 * known yet. A document or an audio file shows its kind's icon, and a file
 * not ready has nothing stored to show.
 */
export const readsAddress = (media: Media): boolean =>
  media.url === null &&
  media.status === "ready" &&
  (media.kind === "image" || media.kind === "video");

/** How early an address is read again before its signature lapses. */
const margin = 60_000;

/** The shortest wait before an address is read again, whatever it says. */
const shortest = 5000;

/**
 * How long to wait, in milliseconds, before reading again an address
 * signed until `expiresAt`: a minute before it stops working, and never
 * less than a few seconds, so a clock that runs ahead never loops.
 */
export const readAgainIn = (
  expiresAt: DateTime.Utc,
  now: DateTime.Utc
): number =>
  Math.max(
    DateTime.toEpochMillis(expiresAt) - DateTime.toEpochMillis(now) - margin,
    shortest
  );

/** A row of the library's list, as a file of the screens. */
export const mediaOfRow = (row: AssetRow): Media => ({
  aiGenerated: row.aiGenerated,
  altText: null,
  byteSize: row.byteSize,
  contentType: row.contentType,
  createdAt: row.createdAt,
  dimensions: null,
  durationMs: null,
  fileName: null,
  id: row.assetId,
  kind: kindOf(row.contentType),
  pageCount: null,
  status: row.status,
  url: null,
});

/** What a file's details add to it: its name, its description, whether AI made it, what the probe read. */
export const withDetails = (
  media: Media,
  details: {
    readonly fileName: string | null;
    readonly altText: string | null;
    /** Absent from a reader that does not say, which keeps what the file had. */
    readonly aiGenerated?: boolean;
    readonly metadata: {
      readonly width: number | null;
      readonly height: number | null;
      readonly durationMs: number | null;
      readonly pages: number | null;
    } | null;
  }
): Media => ({
  ...media,
  aiGenerated: details.aiGenerated ?? media.aiGenerated,
  altText: details.altText,
  dimensions:
    details.metadata?.width === null ||
    details.metadata?.width === undefined ||
    details.metadata.height === null
      ? null
      : { height: details.metadata.height, width: details.metadata.width },
  durationMs: details.metadata?.durationMs ?? null,
  fileName: details.fileName,
  pageCount: details.metadata?.pages ?? null,
});
