import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Account } from "../Account/Account.aggregate.ts";
import { DropAccount } from "../Account/DropAccount.rewrite.ts";
import { Automation } from "../Automation/Automation.aggregate.ts";
import { AutomationId } from "../Automation/Automation.id.ts";
import { DropAutomation } from "../Automation/DropAutomation.rewrite.ts";
import { Comment } from "../Comment/Comment.aggregate.ts";
import { CommentId } from "../Comment/Comment.id.ts";
import { CommentStore } from "../Comment/CommentStore.ts";
import { ReviewStore } from "../Review/ReviewStore.ts";
import { DropComment } from "../Comment/DropComment.rewrite.ts";
import { DropThread } from "../Thread/DropThread.rewrite.ts";
import { Thread } from "../Thread/Thread.aggregate.ts";
import { ThreadId } from "../Thread/Thread.id.ts";

/**
 * Erases what the inbox held of a workspace, one rewrite a step, each
 * waiting until every view and projection caught up: its automations, then
 * per account each thread's comments (their replies with them), the
 * thread, and the account; last the comments' store. Its workspace stays,
 * marked erased, so nothing of it is followed again. A step that runs again
 * finds its instance already gone and removes nothing more.
 */
export class Erasure extends Domain.Saga(
  "Erasure",
  {
    key: WorkspaceId,
    input: { accounts: Schema.Array(ChannelId), automations: Schema.Array(AutomationId) },
  },
  { description: "Erases a workspace's automations, threads, comments and replies." },
) {}

export const ErasureLive = Erasure.toLayer(
  Effect.gen(function* () {
    const automations = yield* Automation;
    const accounts = yield* Account;
    const threads = yield* Thread;
    const comments = yield* Comment;
    const store = yield* CommentStore;
    const reviewStore = yield* ReviewStore;

    return Effect.fn(function* ({ key, accounts: accountIds, automations: automationIds }) {
      for (const automationId of automationIds) {
        yield* Activity.make({
          name: `automation/${automationId}`,
          execute: automations
            .rewrite(automationId, new DropAutomation(), { rewriteId: `erase:${automationId}` })
            .pipe(Effect.flatMap((receipt) => automations.rewritten(receipt)), Effect.orDie),
        });
      }
      for (const accountId of accountIds) {
        const threadIds = yield* Activity.make({
          name: `threads/${accountId}`,
          success: Schema.Array(ThreadId),
          execute: accounts.get(accountId).pipe(Effect.map((s) => s.threads)),
        });
        for (const threadId of threadIds) {
          const commentIds = yield* Activity.make({
            name: `comments/${threadId}`,
            success: Schema.Array(CommentId),
            execute: threads.get(threadId).pipe(Effect.map((s) => (s._tag === "Followed" ? s.comments : []))),
          });
          for (const commentId of commentIds) {
            yield* Activity.make({
              name: `comment/${commentId}`,
              execute: comments
                .rewrite(commentId, new DropComment(), { rewriteId: `erase:${commentId}` })
                .pipe(Effect.flatMap((receipt) => comments.rewritten(receipt)), Effect.orDie),
            });
          }
          yield* Activity.make({
            name: `thread/${threadId}`,
            execute: threads
              .rewrite(threadId, new DropThread(), { rewriteId: `erase:${threadId}` })
              .pipe(Effect.flatMap((receipt) => threads.rewritten(receipt)), Effect.orDie),
          });
        }
        yield* Activity.make({
          name: `account/${accountId}`,
          execute: accounts
            .rewrite(accountId, new DropAccount(), { rewriteId: `erase:${accountId}` })
            .pipe(Effect.flatMap((receipt) => accounts.rewritten(receipt)), Effect.orDie),
        });
      }
      yield* Activity.make({ name: "store", execute: store.removeWorkspace(key) });
      yield* Activity.make({ name: "reviews", execute: reviewStore.removeWorkspace(key) });
    });
  }),
);
