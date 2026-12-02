import { DateTime } from "effect";
import type { ConversationState } from "peal-domain-inbox/Conversation/Conversation.aggregate";
import type { ConversationRow } from "peal-domain-inbox/Conversation/ConversationStore";

/**
 * Whether an open conversation is unread: as its list row says, unless
 * its outbox (live, and read after the tab's own commands) says a member
 * read it since others last wrote. The list's row follows a member's
 * reading a moment later, once the server's projection has it: read
 * alone, a conversation just marked read would still show unread.
 */
export const unreadNow = (
  row: ConversationRow,
  outbox: ConversationState | null
): boolean => {
  if (
    !row.unread ||
    outbox?._tag !== "Known" ||
    outbox.readAt === null ||
    row.lastFromOthersAt === null
  ) {
    return row.unread;
  }

  return (
    DateTime.toEpochMillis(outbox.readAt) <
    DateTime.toEpochMillis(row.lastFromOthersAt)
  );
};
