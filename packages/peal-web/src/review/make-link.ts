import { Schema } from "effect";
import { linkIdOf } from "peal-domain-publishing/Review/Link.id";

// A review link is made by the server: it draws the token, makes the link
// its digest names as the member (the model's `MakeLink`), and answers the
// token once. The browser never makes one; it shows the address with the
// token in its fragment, then forgets it.
//
//   POST /api/review-links   (peal-workspace: <workspace id>)
//   { "postId": "…", "access": "comment", "lifetimeHours": 336 }
//   201 { "token": "…", "linkId": "<sha-256 hex>", "expiresAt": "<ISO>" }
//   4xx { "_tag": "PostNotReviewable" | "TooManyLinks" | … }

/** Where the browser asks the server for a review link. */
export const reviewLinkPath = "/api/review-links";

/**
 * The server's answer: refused when it names another link than its
 * token's, so the address shown always opens the link listed.
 */
export const MadeLinkSchema = Schema.Struct({
  expiresAt: Schema.DateTimeUtcFromString,
  linkId: Schema.String,
  token: Schema.String.check(Schema.isMinLength(1)),
}).check(
  Schema.makeFilter(({ linkId, token }) => linkIdOf(token) === linkId, {
    expected: "the link its token names",
  }),
);
