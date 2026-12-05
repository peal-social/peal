import * as Layer from "effect/Layer";
import { memoryInboxAnalyticsStore } from "./Analytics/InboxAnalyticsStore.ts";
import {
  type MatchRow,
  memoryMatchIndexOf,
  type MessageTriggerKind,
  type MissRow,
} from "./Automation/MatchIndex.ts";
import { memoryMembers } from "./Automation/Members.ts";
import {
  type BroadcastFact,
  type BroadcastRecipientFact,
  memoryBroadcastStore,
} from "./Broadcast/BroadcastStore.ts";
import { type CommentFact, type Mark, memoryCommentStore } from "./Comment/CommentStore.ts";
import {
  type ContactFact,
  type CustomFieldDefinition,
  memoryContactStore,
} from "./Contact/ContactStore.ts";
import { memoryConversationStore } from "./Conversation/ConversationStore.ts";
import { type MentionFact, memoryMentionStore } from "./Mention/MentionStore.ts";
import { type Doubt, memoryReviewStore, type ReviewFact } from "./Review/ReviewStore.ts";
import { type MailboxRow, memoryMailboxIndexOf } from "./SocialAccount/MailboxIndex.ts";
import { type DueRow, memoryThreadIndexOf } from "./Thread/ThreadIndex.ts";

/**
 * Every store and index the inbox reads and writes, in memory, over shared
 * rows (so a thread's list counts the comments the store holds), with
 * those rows to look at. `gone` names the people (`<workspaceId>/<userId>`)
 * who may no longer reply, for `Members`. What stories, the server's tests
 * and its local entry run.
 */
export const memoryInbox = (gone: ReadonlySet<string> = new Set()) => {
  const comments = { facts: new Map<string, CommentFact>(), marks: new Map<string, Mark>() };
  const threads = new Map<string, DueRow>();
  const mailboxes = new Map<string, MailboxRow>();
  const matches = new Map<string, MatchRow>();
  const misses = new Map<string, MissRow>();
  const messageTriggers = new Map<string, MessageTriggerKind>();
  const reviewRows = { reviews: new Map<string, ReviewFact>(), doubts: new Map<string, Doubt>() };
  const mentionRows = new Map<string, MentionFact>();
  const contactRows = {
    contacts: new Map<string, ContactFact>(),
    customFields: new Map<string, CustomFieldDefinition>(),
  };
  const broadcastRows = {
    broadcasts: new Map<string, Omit<BroadcastFact, "counts">>(),
    recipients: new Map<string, BroadcastRecipientFact>(),
  };
  const commentStore = memoryCommentStore(comments);
  const reviewStore = memoryReviewStore(reviewRows);
  const mentionStore = memoryMentionStore(mentionRows);
  const contactStore = memoryContactStore(contactRows);
  const broadcastStore = memoryBroadcastStore(broadcastRows);
  const conversationStore = memoryConversationStore();
  const analyticsStore = memoryInboxAnalyticsStore({
    conversations: conversationStore.rows,
    comments: comments.facts,
    threads,
    reviews: reviewRows.reviews,
    mentions: mentionRows,
  });
  const stores = Layer.mergeAll(
    commentStore.layer,
    reviewStore.layer,
    mentionStore.layer,
    contactStore.layer,
    broadcastStore.layer,
    conversationStore.layer,
    analyticsStore,
    memoryThreadIndexOf(threads, comments),
    memoryMailboxIndexOf(mailboxes),
    memoryMatchIndexOf(matches, misses, messageTriggers),
  );
  return {
    /** The stores and indexes alone. */
    stores,
    /** The stores and indexes, with `Members`. */
    layer: Layer.merge(stores, memoryMembers(gone)),
    comments: comments.facts,
    marks: comments.marks,
    threads,
    mailboxes,
    matches,
    misses,
    messageTriggers,
    reviews: reviewRows,
    reviewCalls: reviewStore.calls,
    mentions: mentionRows,
    mentionCalls: mentionStore.calls,
    contacts: contactRows,
    contactCalls: contactStore.calls,
    broadcasts: broadcastRows,
    broadcastCalls: broadcastStore.calls,
    conversations: conversationStore.rows,
  };
};
