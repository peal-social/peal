import type { Written } from "../Post/PostState.ts";
import type { Closure } from "./LinkClosed.rejection.ts";

/**
 * Whether a post may still be reviewed: a draft, one that waits for an
 * approval or for its time. One going out, gone out or cancelled has
 * nothing left to review, and its links show it no more.
 */
export const reviewable = (post: Written): boolean =>
  post.status._tag === "Draft" ||
  post.status._tag === "PendingApproval" ||
  post.status._tag === "Scheduled";

/** Why a post's links no longer show it, for one that may not be reviewed. */
export const closureOf = (post: Written): Closure =>
  post.status._tag === "Cancelled" ? "cancelled" : "published";
