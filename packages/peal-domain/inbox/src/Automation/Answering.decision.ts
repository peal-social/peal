import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import { Account, maxAccountRepliesPerDay, repliesOn as accountRepliesOn } from "../Account/Account.aggregate.ts";
import { AccountReplied } from "../Account/AccountReplied.event.ts";
import { answered, blocking } from "../Comment/Comment.aggregate.ts";
import { Comment } from "../Comment/Comment.aggregate.ts";
import { replyIdOf } from "../Comment/Reply.id.ts";
import { ReplyWritten } from "../Comment/ReplyWritten.event.ts";
import { automationAllowed } from "../Platform.ts";
import { AnswerComment, AutomationSkipped, AutomationTriggered } from "./AnswerComment.command.ts";
import { Automation, repliesOn } from "./Automation.aggregate.ts";
import { covers, maxRepliesPerDay } from "./Trigger.ts";

/**
 * Answer a comment for an automation, as one decision across the
 * automation, the comment and its account, which replaces the old
 * advisory locks (the automation's day, then the account's day) and the
 * table of claims: every instance commits, or none.
 *
 * Nothing is recorded for a comment the automation must not look at: it is
 * paused, ended or of another workspace, does not cover the post or the
 * account, the comment was written before it answers from, the platform
 * forbids an app to answer by itself, or it looked at the comment already.
 * A comment it may answer but leaves records why (`AutomationSkipped`).
 */
export class Answering extends Domain.Decision(AnswerComment, {
  reads: { automation: Automation, comment: Comment, account: Account },
  keyOf: (cmd) => ({ automation: cmd.automationId, comment: cmd.commentId, account: cmd.accountId }),
  decide: ({ automation, comment, account }, cmd, { now }) => {
    const rule = automation.state;
    if (rule._tag !== "Live" || rule.paused || rule.workspaceId !== cmd.workspaceId) return [];
    if (!covers(rule.scope, cmd.postId, cmd.accountId)) return [];
    if (DateTime.toEpochMillis(cmd.writtenAt) < DateTime.toEpochMillis(rule.answersFrom)) return [];
    const platform = account.state.platform;
    if (account.state.status !== "followed" || platform === null || !automationAllowed(platform)) return [];
    if (rule.comments.includes(cmd.commentId)) return [];
    const skip = (reason: AutomationSkipped["reason"]) => [
      automation.record(new AutomationSkipped({ commentId: cmd.commentId, reason })),
    ];
    if (answered(comment.state) || blocking(comment.state) !== undefined) return skip("answered");
    if (cmd.authorKey !== null && rule.people.includes(cmd.authorKey)) return skip("samePerson");
    const day = DateTime.formatIsoDateUtc(now);
    if (repliesOn(rule, day) >= maxRepliesPerDay) return skip("dailyLimit");
    const onAccount = accountRepliesOn(account.state, day);
    if (onAccount >= maxAccountRepliesPerDay) return skip("accountLimit");
    const replyId = replyIdOf(cmd.commentId, comment.state._tag === "Known" ? comment.state.replies.length + 1 : 1);
    return [
      comment.record(
        new ReplyWritten({
          replyId,
          workspaceId: cmd.workspaceId,
          accountId: cmd.accountId,
          threadId: cmd.threadId,
          text: rule.reply,
          authorId: rule.startedBy,
          automationId: automation.id,
        }),
      ),
      automation.record(
        new AutomationTriggered({
          commentId: cmd.commentId,
          replyId,
          authorKey: cmd.authorKey,
          day,
          repliesToday: repliesOn(rule, day) + 1,
        }),
      ),
      account.record(new AccountReplied({ day, repliesToday: onAccount + 1 })),
    ];
  },
}) {}
