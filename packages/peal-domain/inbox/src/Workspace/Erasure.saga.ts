import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Automation } from "../Automation/Automation.aggregate.ts";
import { AutomationId } from "../Automation/Automation.id.ts";
import { DropAutomation } from "../Automation/DropAutomation.rewrite.ts";
import { BroadcastStore } from "../Broadcast/BroadcastStore.ts";
import { Comment } from "../Comment/Comment.aggregate.ts";
import { CommentId } from "../Comment/Comment.id.ts";
import { CommentStore } from "../Comment/CommentStore.ts";
import { DropComment } from "../Comment/DropComment.rewrite.ts";
import { ContactStore } from "../Contact/ContactStore.ts";
import { Conversation } from "../Conversation/Conversation.aggregate.ts";
import { ConversationId } from "../Conversation/Conversation.id.ts";
import { ConversationStore } from "../Conversation/ConversationStore.ts";
import { DropConversation } from "../Conversation/DropConversation.rewrite.ts";
import { MentionStore } from "../Mention/MentionStore.ts";
import { ReviewStore } from "../Review/ReviewStore.ts";
import { DropSocialAccount } from "../SocialAccount/DropSocialAccount.rewrite.ts";
import { SocialAccount } from "../SocialAccount/SocialAccount.aggregate.ts";
import { DropThread } from "../Thread/DropThread.rewrite.ts";
import { Thread } from "../Thread/Thread.aggregate.ts";
import { ThreadId } from "../Thread/Thread.id.ts";

/**
 * Erases what the inbox held of a workspace, one rewrite a step, each
 * waiting until every view and projection caught up: its automations, then
 * per social account each thread's comments (their replies with them), the
 * thread, and the social account; last the comments' store. Its workspace stays,
 * marked erased, so nothing of it is followed again. A step that runs again
 * finds its instance already gone and removes nothing more.
 */
export class Erasure extends Domain.Saga(
  "Erasure",
  {
    key: WorkspaceId,
    input: {
      socialAccounts: Schema.Array(SocialAccountId),
      automations: Schema.Array(AutomationId),
    },
  },
  { description: "Erases a workspace's automations, threads, comments and replies." },
) {}

export const ErasureLive = Erasure.toLayer(
  Effect.gen(function* () {
    const automations = yield* Automation;
    const socialAccounts = yield* SocialAccount;
    const threads = yield* Thread;
    const comments = yield* Comment;
    const store = yield* CommentStore;
    const reviewStore = yield* ReviewStore;
    const mentionStore = yield* MentionStore;
    const contactStore = yield* ContactStore;
    const broadcastStore = yield* BroadcastStore;
    const conversationStore = yield* ConversationStore;
    const conversations = yield* Conversation;

    return Effect.fn(function* ({
      key,
      socialAccounts: socialAccountIds,
      automations: automationIds,
    }) {
      for (const automationId of automationIds) {
        yield* Activity.make({
          name: `automation/${automationId}`,
          execute: automations
            .rewrite(automationId, DropAutomation.make(), { rewriteId: `erase:${automationId}` })
            .pipe(
              Effect.flatMap((receipt) => automations.rewritten(receipt)),
              Effect.orDie,
            ),
        });
      }
      for (const socialAccountId of socialAccountIds) {
        const threadIds = yield* Activity.make({
          name: `threads/${socialAccountId}`,
          success: Schema.Array(ThreadId),
          execute: socialAccounts.get(socialAccountId).pipe(Effect.map((s) => s.threads)),
        });
        for (const threadId of threadIds) {
          const commentIds = yield* Activity.make({
            name: `comments/${threadId}`,
            success: Schema.Array(CommentId),
            execute: threads
              .get(threadId)
              .pipe(Effect.map((s) => (s._tag === "Followed" ? s.comments : []))),
          });
          for (const commentId of commentIds) {
            yield* Activity.make({
              name: `comment/${commentId}`,
              execute: comments
                .rewrite(commentId, DropComment.make(), { rewriteId: `erase:${commentId}` })
                .pipe(
                  Effect.flatMap((receipt) => comments.rewritten(receipt)),
                  Effect.orDie,
                ),
            });
          }
          yield* Activity.make({
            name: `thread/${threadId}`,
            execute: threads
              .rewrite(threadId, DropThread.make(), { rewriteId: `erase:${threadId}` })
              .pipe(
                Effect.flatMap((receipt) => threads.rewritten(receipt)),
                Effect.orDie,
              ),
          });
        }
        const conversationIds = yield* Activity.make({
          name: `conversations/${socialAccountId}`,
          success: Schema.Array(ConversationId),
          execute: socialAccounts.get(socialAccountId).pipe(Effect.map((s) => s.conversations)),
        });
        for (const conversationId of conversationIds) {
          yield* Activity.make({
            name: `conversation/${conversationId}`,
            execute: conversations
              .rewrite(conversationId, DropConversation.make(), {
                rewriteId: `erase:${conversationId}`,
              })
              .pipe(
                Effect.flatMap((receipt) => conversations.rewritten(receipt)),
                Effect.orDie,
              ),
          });
        }
        yield* Activity.make({
          name: `social-account/${socialAccountId}`,
          execute: socialAccounts
            .rewrite(socialAccountId, DropSocialAccount.make(), {
              rewriteId: `erase:${socialAccountId}`,
            })
            .pipe(
              Effect.flatMap((receipt) => socialAccounts.rewritten(receipt)),
              Effect.orDie,
            ),
        });
      }
      yield* Activity.make({ name: "store", execute: store.removeWorkspace(key) });
      yield* Activity.make({ name: "reviews", execute: reviewStore.removeWorkspace(key) });
      yield* Activity.make({ name: "mentions", execute: mentionStore.removeWorkspace(key) });
      yield* Activity.make({ name: "contacts", execute: contactStore.removeWorkspace(key) });
      yield* Activity.make({ name: "broadcasts", execute: broadcastStore.removeWorkspace(key) });
      yield* Activity.make({
        name: "conversations",
        execute: conversationStore.removeWorkspace(key),
      });
    });
  }),
);
