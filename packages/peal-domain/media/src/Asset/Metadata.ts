import * as Schema from "effect/Schema";

const Positive = Schema.Int.check(Schema.isGreaterThan(0));

/**
 * What probing a file found out, each fact known or not: an image has no
 * duration, only a document has pages. Platforms check these before they
 * take a file, so publishing reads them when a post is scheduled.
 */
export const Metadata = Schema.Struct({
  /** As displayed, in pixels. */
  width: Schema.NullOr(Positive),
  height: Schema.NullOr(Positive),
  /** In milliseconds, at most a day: a container can claim any duration, so a longer one is not known. */
  durationMs: Schema.NullOr(Positive.check(Schema.isLessThanOrEqualTo(86_400_000))),
  /** The video codec, as the probe names it (`h264`, `hevc`). */
  codec: Schema.NullOr(Schema.NonEmptyString),
  /** How many pages a document has, when its bytes tell. */
  pages: Schema.NullOr(Positive),
});
export type Metadata = typeof Metadata.Type;
