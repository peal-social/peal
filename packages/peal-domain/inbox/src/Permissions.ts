import type { Permission } from "peal-domain-shared/Permission";

// The old server's `engagement:read` and `engagement:reply`, renamed after
// the model. Staff acting as a member hold neither: `memberActing` refuses
// an impersonated session, as the old role table withheld them.

/** Read the comments under the workspace's posts, the replies sent, and the automations. */
export const readInbox: Permission = "inbox:read";

/** Answer comments, archive them, confirm a reply, and start, change or stop automations. */
export const replyInInbox: Permission = "inbox:reply";
