import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

const mebibyte = 1024 * 1024;

/** The rules every S3-compatible store keeps: parts of at least 5 MiB but the last, at most 10,000. */
export const minPartSize = 5 * mebibyte;
export const maxParts = 10_000;

/** Files up to 16 MiB go in one signed request; larger ones in parts of 8 MiB. */
export const singleUpTo = 16 * mebibyte;
export const partSize = 8 * mebibyte;

/**
 * How a file travels from the client to the bucket: one signed PUT, or one
 * signed PUT per part, every part `partSize` bytes but the last, which the
 * bucket joins once each has arrived.
 */
export const Plan = Schema.Union([
  Schema.TaggedStruct("Single", {}),
  Schema.TaggedStruct("Multipart", { partSize: Schema.Int, parts: Schema.Int }),
]);
export type Plan = typeof Plan.Type;

/** The plan for a file of `byteSize` bytes. Parts grow by whole mebibytes past 10,000 of them. */
export const planOf = (byteSize: number): Plan => {
  if (byteSize <= singleUpTo) return { _tag: "Single" };
  const fewest = Math.ceil(Math.ceil(byteSize / maxParts) / mebibyte) * mebibyte;
  const size = Math.max(minPartSize, partSize, fewest);
  return { _tag: "Multipart", partSize: size, parts: Math.ceil(byteSize / size) };
};

/** One part of a multipart upload, from 1, with its exact size. */
export interface PlannedPart {
  readonly partNumber: number;
  readonly byteSize: number;
}

/** Every part of a file split into parts of `size` bytes, in order. */
export const partsOf = (byteSize: number, size: number): ReadonlyArray<PlannedPart> =>
  Array.from({ length: Math.ceil(byteSize / size) }, (_, index) => ({
    partNumber: index + 1,
    byteSize: Math.min(size, byteSize - index * size),
  }));

/**
 * How long a signed request for one PUT can be started: nothing revokes it,
 * so it is short. The bucket checks only that a request starts in time, so a
 * slow line still finishes 16 MiB.
 */
export const singleUrlLife = Duration.minutes(10);

/** How long a part's signed request can be started: covers 1 GiB at about 0.4 Mbit/s. */
export const partUrlLife = Duration.hours(6);

/**
 * How long an upload may stay unfinished: the part URLs' six hours and one
 * more. Until then its declared size counts against the workspace's storage;
 * then it expires, and whatever reached the bucket under its key goes.
 */
export const window = Duration.hours(7);

/**
 * No signed request outlives the window less an hour, so nothing lands in
 * the bucket after the window closed and its key was cleared.
 */
export const lastSignature = (windowEndsAt: DateTime.Utc): DateTime.Utc =>
  DateTime.subtractDuration(windowEndsAt, Duration.hours(1));

/** How long a signed request made now for this plan works, within the window. */
export const signedUntil = (
  plan: Plan,
  now: DateTime.Utc,
  windowEndsAt: DateTime.Utc,
): DateTime.Utc =>
  DateTime.min(
    DateTime.addDuration(now, plan._tag === "Single" ? singleUrlLife : partUrlLife),
    lastSignature(windowEndsAt),
  );
