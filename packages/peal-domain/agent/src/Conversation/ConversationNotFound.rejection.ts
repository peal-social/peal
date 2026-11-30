import * as Domain from "@alchemy.run/domain";

/**
 * No conversation of the caller's has this id. Another person's reads as
 * none, never as forbidden, whatever is asked of it.
 */
export class ConversationNotFound extends Domain.Rejection(
  "ConversationNotFound",
  {},
  { httpApiStatus: 404, description: "No conversation of yours has this id." },
) {}
