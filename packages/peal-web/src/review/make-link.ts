import { Effect, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import type { Access } from "peal-domain-publishing/Review/Access";
import { linkIdOf } from "peal-domain-publishing/Review/Link.id";
import { domainRuntime } from "#api/atoms.ts";
import { callRoute } from "#api/server-route.ts";
import { reviewChanged } from "./api.ts";

export interface ReviewFailure {
  readonly _tag: string;
  readonly reason?: string;
}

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

/**
 * Asks the server for a link to the post. A refusal fails with the
 * model's kind (`ReviewFailure`), worded as every review refusal is; an
 * answer that is not a link is `Unavailable`. A lost answer is a link
 * nobody holds: the member revokes it from the list or makes another.
 */
export const makeLink = domainRuntime.fn(
  (input: {
    readonly workspaceId: string;
    readonly postId: string;
    readonly access: Access;
    readonly lifetimeHours: number;
  }) =>
    callRoute(
      {
        body: {
          access: input.access,
          lifetimeHours: input.lifetimeHours,
          postId: input.postId,
        },
        path: reviewLinkPath,
        workspaceId: input.workspaceId,
      },
      MadeLinkSchema,
    ).pipe(
      Effect.mapError((refused): ReviewFailure =>
        refused.reason === undefined
          ? { _tag: refused.kind }
          : { _tag: refused.kind, reason: refused.reason },
      ),
      Reactivity.mutation(reviewChanged(input.workspaceId)),
    ),
);
