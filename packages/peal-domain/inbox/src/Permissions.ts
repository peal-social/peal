import type { Permission } from "peal-domain-shared/Permission";

// The old server's `engagement:read`, `engagement:reply`,
// `engagement:readMessages` and `engagement:message`, renamed after what
// they reach. Staff acting as a member hold none: `memberActing` refuses an
// impersonated session, as the old role table withheld them.

/** Read the comments under the workspace's posts, the replies sent, and the automations. */
export const readInbox: Permission = "inbox:read";

/** Answer comments, archive them, confirm a reply, and start, change or stop automations. */
export const replyInInbox: Permission = "inbox:reply";

/**
 * Read the direct messages of the workspace's social accounts. Never
 * carried by `inbox:read`: messages are private correspondence.
 */
export const readMessages: Permission = "messages:read";

/** Send a direct message in a conversation, or a private reply to a comment's author, and confirm one in doubt. */
export const sendMessages: Permission = "messages:send";

/**
 * Turn a social account's messages on or off, and allow an application to
 * read and send them: the two switches, in person only.
 */
export const manageMessages: Permission = "messages:manage";
