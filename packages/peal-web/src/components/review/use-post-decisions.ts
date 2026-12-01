"use client";

import { createContext, use } from "react";

import type { Decision } from "#posts/bulk.ts";
import type { Post } from "#posts/shapes.ts";

/**
 * How a decision ended: taken, or refused, with the words that say why.
 */
export type DecisionOutcome =
  | { readonly kind: "approved" }
  | { readonly kind: "sentBack" }
  | { readonly kind: "refused"; readonly reason: string };

/** What a list of posts decides with, from its rows and its choice. */
export interface PostDecisions {
  readonly approve: (decision: Decision<Post>) => Promise<DecisionOutcome>;
  /** Whether a decision runs or waits its turn, which holds every other. */
  readonly busy: boolean;
  /** The posts among these that can be decided on, with what each names. */
  readonly decisionsOf: (posts: readonly Post[]) => readonly Decision<Post>[];
  readonly requestChanges: (
    decision: Decision<Post>,
    comment: string
  ) => Promise<DecisionOutcome>;
}

const refusedOutright = async (): Promise<DecisionOutcome> =>
  await Promise.resolve({ kind: "refused", reason: "" });

const noDecisions: readonly Decision<Post>[] = [];

/** Outside a list where the member may approve, nothing is decided. */
export const PostDecisionsContext = createContext<PostDecisions>({
  approve: refusedOutright,
  busy: false,
  decisionsOf: () => noDecisions,
  requestChanges: refusedOutright,
});

/**
 * Decides on posts of a list that wait for an approval, as
 * `PostDecisionsProvider` gives it: approves, or sends back to draft with
 * a comment, naming the request and what was read, so a post that changed
 * since is refused (`ApprovalChanged`); one decision at a time for the
 * whole list.
 */
export const usePostDecisions = (): PostDecisions => use(PostDecisionsContext);
