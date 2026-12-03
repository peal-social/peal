import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import type { Content } from "../Post/Content.ts";
import { sha256 } from "../Post/Sha256.ts";

/**
 * How close two posts of the same content on one social account must be, by the
 * times they go out, for the second to be taken for a mistake: less than
 * 23 hours, the shortest day a zone has, so a post that repeats every day
 * at the same local time is never one.
 */
export const duplicateWindow = Duration.hours(23);

/**
 * What a social account receives of a post, the same whenever its public would
 * see the same post: each part's text without the spaces around it and in
 * one Unicode form, and its files, in order. Its SHA-256, never the text.
 */
export const digestOf = (content: Content): string =>
  sha256(
    JSON.stringify(
      content.parts.map((part) => ({ text: part.text.normalize("NFC").trim(), media: part.media })),
    ),
  );

/** Whether two posts' times are closer than the window. */
export const isWithinWindow = (left: DateTime.Utc, right: DateTime.Utc): boolean =>
  Duration.isLessThan(Duration.abs(DateTime.distance(left, right)), duplicateWindow);
