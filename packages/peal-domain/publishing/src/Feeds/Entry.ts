import * as Schema from "effect/Schema";

// From packages/peal-server/src/publishing/domain/feed-*.ts on main. The
// literals are stored in events: add a member, never rename or remove one.

/**
 * An item of a feed, as the reader made it storable: its identity's
 * SHA-256, then whatever it says of itself (a title and a link on one
 * line, a summary as plain text, `link` and `picture` absolute HTTP or
 * HTTPS addresses). What it says is the workspace's own, as a post's text
 * is: it stays in the feed's events and the posts made from it, and never
 * reaches a log, a notice or a webhook.
 */
export const Entry = Schema.Struct({
  digest: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  title: Schema.NullOr(Schema.String),
  link: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
  picture: Schema.NullOr(Schema.String),
  publishedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type Entry = typeof Entry.Type;

/**
 * Why a read gave nothing: no answer in time, the host asked to wait or
 * failed, the address is not found or gone for good (HTTP 410), what it
 * gave is not a feed or is larger than Peal reads, the reader refused its
 * host, or nothing else could be read of it. A code, never what the host
 * said.
 */
export const ReadFailure = Schema.Literals([
  "timeout",
  "rateLimited",
  "serverError",
  "notFound",
  "gone",
  "notAFeed",
  "tooLarge",
  "refused",
  "unreachable",
]);
export type ReadFailure = typeof ReadFailure.Type;

/**
 * Why a feed stopped: it could not be read for seven days (`unreachable`),
 * what it gave was not a feed all that time (`notAFeed`), its host said it
 * is gone (`gone`), whoever started it is no longer a member
 * (`starterGone`), or the queue it puts posts on was removed (`queueGone`).
 */
export const StopReason = Schema.Literals([
  "unreachable",
  "notAFeed",
  "gone",
  "starterGone",
  "queueGone",
]);
export type StopReason = typeof StopReason.Type;

/**
 * What became of an item: a post was made from it (`made`), a draft was
 * made instead of the queue's post it was meant for (`heldBack`), nothing
 * was made (`skipped`), its post is being made (`claimed`), or its making
 * was never confirmed and is not tried again (`abandoned`).
 */
export const Outcome = Schema.Literals(["made", "heldBack", "skipped", "claimed", "abandoned"]);
export type Outcome = typeof Outcome.Type;

/**
 * Why an item was skipped (the feed held it when it was added, moved or
 * resumed; more came than a run or a day makes; the template wrote nothing
 * from it; whoever started the feed is gone, or may no longer write
 * posts, which stops it), or held back as a draft (what the queue refused, or the queue
 * removed since).
 */
export const ItemReason = Schema.Literals([
  "existing",
  "tooMany",
  "empty",
  "contentRejected",
  "planLimit",
  "queueFull",
  "noSocialAccounts",
  "duplicate",
  "queueGone",
  "starterGone",
]);
export type ItemReason = typeof ItemReason.Type;
