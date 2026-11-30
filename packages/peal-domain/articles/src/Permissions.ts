import type { Permission } from "peal-domain-shared/Permission";

// Articles take the posts' permissions, as the old server's did: a role
// that may write, send or change posts may do the same with articles. The
// role table already grants them.

/** Read a workspace's articles. */
export const readArticles: Permission = "post:read";

/** Write an article as a draft. */
export const createArticles: Permission = "post:create";

/** Change a draft, or an article that failed. */
export const updateArticles: Permission = "post:update";

/** Delete an article from Peal (never from its site). */
export const deleteArticles: Permission = "post:delete";

/** Give an article its time, take it back, or send it again. */
export const scheduleArticles: Permission = "post:schedule";

/** Change what is on the site: update the post there, or unpublish it. */
export const changeLiveArticles: Permission = "post:publish";
