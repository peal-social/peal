import type { Permission } from "peal-domain-shared/Permission";

/**
 * Talk to the agent, and keep skills of one's own. The assistant's
 * permission, which the old server's agent checked too: owners, admins,
 * editors and contributors.
 */
export const useAssistant: Permission = "assistant:use";

/** Make, change and remove the workspace's skills, which every member's agent is offered. Owners and admins. */
export const configureAssistant: Permission = "assistant:configure";
