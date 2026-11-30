import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { ReviewFacts } from "./ReviewFacts.context.ts";

/**
 * Reads, before a member's command about a review reaches its aggregate,
 * what the decision needs of the review: the `ReviewStore`'s row by the
 * command's `reviewId`, and the social account's standing from the social accounts
 * model's `Access` view and the server's switches. List it after `Session`
 * and `Audited`. Only ids and flags cross into the command.
 */
export class ReviewLookup extends RpcMiddleware.Service<ReviewLookup, { provides: ReviewFacts }>()(
  "Peal/Inbox/ReviewLookup",
) {}
