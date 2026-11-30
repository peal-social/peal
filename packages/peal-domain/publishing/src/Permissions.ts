import type { Permission } from "peal-domain-shared/Permission";

// The posts' permissions, by the names the old server's roles gave them.

/** Read a workspace's posts. */
export const readPosts: Permission = "post:read";

/** Write a post: a draft, or one that waits for an approval where posts wait. */
export const createPosts: Permission = "post:create";

/** Change a draft. */
export const updatePosts: Permission = "post:update";

/** Delete a post from Peal (never from a platform). */
export const deletePosts: Permission = "post:delete";

/**
 * Give a post its time without anyone approving it, take it back, cancel
 * it, and send again or confirm a target that did not go out.
 */
export const schedulePosts: Permission = "post:schedule";

/**
 * Change a post once it is live: delete it from a platform, or replace the
 * text of one of its parts there. Staff acting as a member never hold it.
 */
export const publishPosts: Permission = "post:publish";

/** Approve a post that waits, or reject it back to draft. */
export const approvePosts: Permission = "post:approve";

/** Choose which of the workspace's posts wait for an approval. */
export const manageApprovals: Permission = "organization:update";
