import * as Duration from "effect/Duration";

// What the feed reader reads at most, ported from the old server's
// `publishing/domain/feed.ts` and `feeds/http-feed-source.ts`.

/** The largest answer read: a byte past it is read, so a longer one is `tooLarge`. */
export const maxFeedBytes = 2 * 1024 * 1024;

/** The longest summary an item keeps, in characters. */
export const maxSummaryLength = 280;

/** The longest title an item or a feed keeps, in characters. */
export const maxFeedTitleLength = 300;

/** How long a whole read may take: every redirect, and the body. */
export const feedReadTimeout = Duration.seconds(20);

/** How many redirects an address may answer with before the feed; each is a new request, checked again. */
export const maxRedirects = 3;

/** The longest validator (`ETag`, `Last-Modified`) kept. */
export const maxValidatorLength = 256;
