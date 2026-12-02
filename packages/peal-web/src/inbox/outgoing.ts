import { DateTime } from "effect";
import type { MessageRow } from "peal-domain-inbox/Conversation/ConversationStore";
import type { Message } from "peal-domain-inbox/Conversation/Message";

/**
 * The messages the workspace sent that the conversation's own list does
 * not show yet: each on its way, failed or in doubt, and each sent whose
 * platform id no read of the platform has brought into the list (`read`,
 * the messages it shows). A message sent stays shown, as sent, until the
 * next read of the platform lists it, rather than vanishing between the
 * two. One the list shows a later message than is left to it (that read
 * came after it went out: it is on an older page), as is one sent with
 * no id the platform gave, which the list cannot be matched with.
 */
export const outgoingShown = (
  sent: readonly Message[],
  read: readonly Pick<MessageRow, "platformMessageId" | "sentAt">[]
): readonly Message[] => {
  const ids = new Set(read.map(({ platformMessageId }) => platformMessageId));

  const latest = Math.max(
    ...read.map(({ sentAt }) => DateTime.toEpochMillis(sentAt))
  );

  return sent.filter(({ status }) =>
    status._tag === "Sent"
      ? status.platformReplyId !== null &&
        !ids.has(status.platformReplyId) &&
        DateTime.toEpochMillis(status.at) >= latest
      : true
  );
};
