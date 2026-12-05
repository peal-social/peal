import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { AutomationSkipped, AutomationTriggered } from "../src/Automation/AnswerComment.command.ts";
import { Matches } from "../src/Automation/Matches.query.ts";
import { Misses } from "../src/Automation/Misses.query.ts";
import { AutomationStarted } from "../src/Automation/StartAutomation.command.ts";
import { Allowance } from "../src/Comment/Allowance.external.ts";
import { Comment } from "../src/Comment/Comment.aggregate.ts";
import { CommentId } from "../src/Comment/Comment.id.ts";
import { PrivateReplySent } from "../src/Comment/EndPrivateReply.command.ts";
import { ReplySent } from "../src/Comment/EndReply.command.ts";
import { PrivateReplyFailed } from "../src/Comment/PrivateReplyFailed.event.ts";
import { privateReplyIdOf, replyIdOf } from "../src/Comment/Reply.id.ts";
import { PrivateReplyWritten } from "../src/Comment/ReplyPrivately.command.ts";
import { ReplyWritten } from "../src/Comment/ReplyWritten.event.ts";
import { PrivateReplyAttempted } from "../src/Comment/StartPrivateReply.command.ts";
import { ReplyAttempted } from "../src/Comment/StartReply.command.ts";
import { Gate, ReplyRefused } from "../src/Gate.external.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { SocialAccountReplied } from "../src/SocialAccount/SocialAccountReplied.event.ts";
import { RecordRead, ThreadRead } from "../src/Thread/RecordRead.command.ts";
import { AutomationListed } from "../src/Workspace/AutomationListed.event.ts";
import {
  a1,
  as,
  at,
  automation,
  c1,
  c2,
  c3,
  comment,
  fact,
  followed,
  makeStory,
  postId,
  published,
  reader,
  thread,
  threadId,
  userId,
  workspace,
  ws,
} from "./fixtures.ts";

const instagram = SocialAccountId.make("social-account-instagram");
const igAccount = SocialAccount.ref(instagram);
const started = "2026-11-30T12:01:00Z";
const c4 = CommentId.make("comment-4");
const p1 = privateReplyIdOf(c1, 1);
const r1 = replyIdOf(c1, 1);
const p2 = privateReplyIdOf(c2, 1);

describe("automation execution logs and non-matching miss samples", () => {
  it.effect(
    "tracks pending -> sent, failed with failureCode, skipped, status filtering, and non-matching misses",
    () => {
      const { story } = makeStory([
        fact(c1, "Send me the GUIDE!", {
          socialAccountId: instagram,
          authorKey: "author-1",
          writtenAt: at("2026-11-30T12:05:00Z"),
        }),
        fact(c2, "guide please", {
          socialAccountId: instagram,
          authorKey: "author-2",
          writtenAt: at("2026-11-30T12:06:00Z"),
        }),
        fact(c3, "guide again", {
          socialAccountId: instagram,
          authorKey: "author-1", // same person as c1 -> skipped
          writtenAt: at("2026-11-30T12:07:00Z"),
        }),
        fact(c4, "Love this post so much!", {
          socialAccountId: instagram,
          authorKey: "author-4",
          writtenAt: at("2026-11-30T12:08:00Z"), // non-matching -> miss
        }),
      ]);
      return story(
        Story.clock(published),
        ...followed("instagram", instagram),
        Story.clock(started),
        Story.given(
          automation,
          AutomationStarted.make({
            workspaceId: ws,
            scope: { _tag: "Post", postId },
            keywords: ["guide"],
            reply: "Check your DMs!",
            startedBy: userId,
            dm: { message: "Here is your guide!" },
            commentReply: { variations: ["Check your DMs!"] },
            publicReplyPolicy: "after_dm",
          }),
        ),
        Story.given(workspace, AutomationListed.make({ automationId: a1 })),
        Story.clock("2026-11-30T12:10:00Z"),
        Story.when(
          RecordRead.make({
            threadId,
            result: { _tag: "Read", complete: true, seen: [c1, c2, c3, c4], refreshBy: null },
          }),
        ),
        Story.then(
          thread,
          ThreadRead.make({
            complete: true,
            received: [c1, c2, c3, c4],
            nextReadAt: at("2026-11-30T12:20:00Z"),
            refreshBy: null,
          }),
        ),
        Story.then(
          comment,
          PrivateReplyWritten.make({
            replyId: p1,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId,
            text: "Here is your guide!",
            authorId: userId,
            automationId: a1,
            followUpReplyText: "Check your DMs!",
          }),
        ),
        Story.then(
          Comment.ref(c2),
          PrivateReplyWritten.make({
            replyId: p2,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId,
            text: "Here is your guide!",
            authorId: userId,
            automationId: a1,
            followUpReplyText: "Check your DMs!",
          }),
        ),
        Story.then(
          automation,
          AutomationTriggered.make({
            commentId: c1,
            replyId: p1,
            dmReplyId: p1,
            authorKey: "author-1",
            day: "2026-11-30",
            repliesToday: 1,
          }),
          AutomationTriggered.make({
            commentId: c2,
            replyId: p2,
            dmReplyId: p2,
            authorKey: "author-2",
            day: "2026-11-30",
            repliesToday: 2,
          }),
          AutomationSkipped.make({ commentId: c3, reason: "samePerson" }),
        ),
        Story.then(
          igAccount,
          SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 1 }),
          SocialAccountReplied.make({ day: "2026-11-30", repliesToday: 2 }),
        ),
        // c1 DM succeeds + public follow-up succeeds -> status "sent"
        // c2 DM fails with alreadyAnswered -> status "failed", failureCode "alreadyAnswered"
        Story.call("c1-claim", Allowance.claim, { claimId: `reply:${p1}` }),
        Story.call("c2-claim", Allowance.claim, { claimId: `reply:${p2}` }),
        Story.succeed("c1-claim", Allowance.claim, {}),
        Story.succeed("c2-claim", Allowance.claim, {}),
        Story.call("c1-dm", Gate.replyPrivately, { replyId: p1 }),
        Story.call("c2-dm", Gate.replyPrivately, { replyId: p2 }),
        Story.succeed("c1-dm", Gate.replyPrivately, {
          _tag: "Sent",
          platformReplyId: "mid-1",
          permalink: null,
        }),
        Story.fail("c2-dm", Gate.replyPrivately, ReplyRefused.make({ reason: "alreadyAnswered" })),
        Story.then(
          comment,
          PrivateReplyAttempted.make({ replyId: p1 }),
          PrivateReplySent.make({ replyId: p1, platformMessageId: "mid-1" }),
          ReplyWritten.make({
            replyId: r1,
            workspaceId: ws,
            socialAccountId: instagram,
            threadId,
            text: "Check your DMs!",
            authorId: userId,
            automationId: a1,
          }),
        ),
        Story.then(
          Comment.ref(c2),
          PrivateReplyAttempted.make({ replyId: p2 }),
          PrivateReplyFailed.make({ replyId: p2, reason: "alreadyAnswered" }),
        ),
        Story.call("c2-refund", Allowance.release, { claimId: `reply:${p2}` }),
        Story.succeed("c2-refund", Allowance.release, {}),
        Story.call("c1-pub-claim", Allowance.claim, { claimId: `reply:${r1}` }),
        Story.succeed("c1-pub-claim", Allowance.claim, {}),
        Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
        Story.call("c1-pub", Gate.reply, { replyId: r1 }),
        Story.succeed("c1-pub", Gate.reply, {
          _tag: "Sent",
          platformReplyId: "ig-r1",
          permalink: null,
        }),
        Story.then(
          comment,
          ReplySent.make({ replyId: r1, platformReplyId: "ig-r1", permalink: null }),
        ),
        as(reader),
        // Verify Matches query returns all 3 entries with settled statuses & filterable by status.
        Story.query(Matches, { automationId: a1 }, (rows) => {
          if (rows.length !== 3) throw new Error(`expected 3 log entries, got ${rows.length}`);
          const byId = new Map(rows.map((r) => [r.commentId, r]));
          const rC1 = byId.get(c1);
          const rC2 = byId.get(c2);
          const rC3 = byId.get(c3);
          if (
            rC1?.status !== "sent" ||
            rC1.dmStatus !== "sent" ||
            rC1.publicReplyStatus !== "sent"
          ) {
            throw new Error(`expected c1 sent, got ${JSON.stringify(rC1)}`);
          }
          if (rC2?.status !== "failed" || rC2.failureCode !== "alreadyAnswered") {
            throw new Error(`expected c2 failed/alreadyAnswered, got ${JSON.stringify(rC2)}`);
          }
          if (rC3?.status !== "skipped" || rC3.failureCode !== "samePerson") {
            throw new Error(`expected c3 skipped/samePerson, got ${JSON.stringify(rC3)}`);
          }
        }),
        Story.query(Matches, { automationId: a1, status: "sent" }, (rows) => {
          if (rows.length !== 1 || rows[0]?.commentId !== c1) {
            throw new Error(`expected only c1 in status=sent, got ${JSON.stringify(rows)}`);
          }
        }),
        Story.query(Matches, { automationId: a1, status: "failed" }, (rows) => {
          if (rows.length !== 1 || rows[0]?.commentId !== c2) {
            throw new Error(`expected only c2 in status=failed, got ${JSON.stringify(rows)}`);
          }
        }),
        Story.query(Matches, { automationId: a1, status: "skipped" }, (rows) => {
          if (rows.length !== 1 || rows[0]?.commentId !== c3) {
            throw new Error(`expected only c3 in status=skipped, got ${JSON.stringify(rows)}`);
          }
        }),
        // Verify Misses query captured c4 with zero PII.
        Story.query(Misses, { automationId: a1 }, (misses) => {
          if (
            misses.length !== 1 ||
            misses[0]?.commentId !== c4 ||
            misses[0]?.textSnippet !== "Love this post so much!"
          ) {
            throw new Error(`expected 1 miss for c4, got ${JSON.stringify(misses)}`);
          }
        }),
      );
    },
  );
});
