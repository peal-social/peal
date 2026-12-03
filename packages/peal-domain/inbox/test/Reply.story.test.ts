import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Allowance, LimitReached } from "../src/Comment/Allowance.external.ts";
import { CommentNotFound } from "../src/Comment/CommentNotFound.rejection.ts";
import {
  ConfirmReply,
  NotUnconfirmed,
  ReplyConfirmed,
  ReplyNotFound,
} from "../src/Comment/ConfirmReply.command.ts";
import { Delivery } from "../src/Comment/Delivery.saga.ts";
import { ReplySent, ReplyUnconfirmed } from "../src/Comment/EndReply.command.ts";
import { ReplyEmpty } from "../src/Comment/ReplyEmpty.rejection.ts";
import { ReplyFailed } from "../src/Comment/ReplyFailed.event.ts";
import {
  CommentGone,
  ReplyPending,
  ReplyToComment,
  ReplyUnavailable,
} from "../src/Comment/ReplyToComment.command.ts";
import { ReplyTooLong } from "../src/Comment/ReplyTooLong.rejection.ts";
import { ReplyWritten } from "../src/Comment/ReplyWritten.event.ts";
import { ReplyAttempted } from "../src/Comment/StartReply.command.ts";
import { Gate, ReplyRefused } from "../src/Gate.external.ts";
import {
  answerer,
  as,
  at,
  c1,
  comment,
  facts,
  known,
  makeStory,
  mastodon,
  otherWs,
  r1,
  r2,
  reader,
  threadId,
  userId,
  ws,
} from "./fixtures.ts";

const noon = "2026-11-30T13:00:00Z";
const { story } = makeStory();

const written = (
  replyId = r1,
  text = "Thanks for asking!",
  authorId: typeof userId | null = userId,
) =>
  ReplyWritten.make({
    replyId,
    workspaceId: ws,
    socialAccountId: mastodon,
    threadId,
    text,
    authorId,
    automationId: null,
  });

const claimOf = (replyId = r1) => ({ claimId: `reply:${replyId}`, workspaceId: ws, at: at(noon) });
const callOf = (replyId = r1) => ({
  socialAccountId: mastodon,
  commentId: c1,
  replyId,
  startedAt: at(noon),
});
const sentFields = { platformReplyId: "status-9", permalink: "https://social.example/@peal/9" };
const sentOut = { _tag: "Sent" as const, ...sentFields };

// A member writes a reply at noon: the claim and the call wait on the story's answers.
const reply = [
  Story.clock(noon),
  as(answerer),
  facts(),
  Story.when(ReplyToComment.make({ commentId: c1, text: "Thanks for asking!" })),
  Story.replied({ replyId: r1 }),
  Story.then(comment, written()),
] as const;

const claimed = [
  Story.call(Allowance.claim, claimOf()),
  Story.succeed(Allowance.claim, {}),
] as const;

describe("a member answers a comment", () => {
  it.effect(
    "a reply that went out is told to the workspace's endpoints once, keyed by its event, without its text",
    () => {
      const { story: telling, told } = makeStory();
      return telling(
        ...reply,
        ...claimed,
        Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
        Story.call(Gate.reply, callOf()),
        Story.succeed(Gate.reply, sentOut),
        Story.then(comment, ReplySent.make({ replyId: r1, ...sentFields })),
      ).pipe(
        Effect.andThen(
          Effect.sync(() => {
            assert.deepStrictEqual(
              told.map((fact) => fact._tag),
              ["CommentReplied"],
            );
            const [replied] = told;
            assert.strictEqual(replied?._tag === "CommentReplied" && replied.commentId, c1);
            assert.strictEqual(replied?._tag === "CommentReplied" && replied.replyId, r1);
            assert.notInclude(JSON.stringify(replied), "Thanks for asking!");
          }),
        ),
      );
    },
  );

  it.effect(
    "the reply is written, its message claimed, its attempt recorded before the call, and it is sent",
    () =>
      story(
        ...reply,
        ...claimed,
        Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
        Story.call(Gate.reply, callOf()),
        Story.succeed(Gate.reply, sentOut),
        Story.then(comment, ReplySent.make({ replyId: r1, ...sentFields })),
        Story.saga(Delivery, r1, { _tag: "Completed", result: undefined }),
        Story.state(comment, (s) => s._tag === "Known" && s.replies[0]?.status._tag === "Sent"),
      ),
  );

  it.effect("an API key's reply has no author", () =>
    story(
      Story.clock(noon),
      as(answerer, { _tag: "ApiKey", keyId: "key-1" }),
      facts(),
      Story.when(ReplyToComment.make({ commentId: c1, text: "Thanks for asking!" })),
      Story.then(comment, written(r1, "Thanks for asking!", null)),
      ...claimed,
      Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
      Story.call(Gate.reply, {}),
      Story.succeed(Gate.reply, sentOut),
      Story.then(comment, ReplySent.make({ replyId: r1, ...sentFields })),
    ),
  );

  it.effect("a permalink that is no web address is not kept", () =>
    story(
      ...reply,
      ...claimed,
      Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
      Story.call(Gate.reply, {}),
      Story.succeed(Gate.reply, {
        _tag: "Sent",
        platformReplyId: "status-9",
        permalink: "javascript:alert(1)",
      }),
      Story.then(
        comment,
        ReplySent.make({ replyId: r1, platformReplyId: "status-9", permalink: null }),
      ),
    ),
  );

  it.effect("a refusal of the platform fails the reply and gives its message back", () =>
    story(
      ...reply,
      ...claimed,
      Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
      Story.call(Gate.reply, {}),
      Story.fail(Gate.reply, ReplyRefused.make({ reason: "commentGone" })),
      Story.then(comment, ReplyFailed.make({ replyId: r1, reason: "commentGone" })),
      Story.call(Allowance.release, claimOf()),
      Story.succeed(Allowance.release, {}),
    ),
  );

  it.effect(
    "billing without room fails the reply before anything is called, and nothing claimed is given back",
    () =>
      story(
        ...reply,
        Story.call(Allowance.claim, claimOf()),
        Story.fail(Allowance.claim, LimitReached.make({ reason: "spendCapReached" })),
        Story.then(comment, ReplyFailed.make({ replyId: r1, reason: "limitReached" })),
        Story.saga(Delivery, r1, { _tag: "Completed", result: undefined }),
      ),
  );

  it.effect(
    "an answer that never came leaves the reply in doubt, for a person; nothing is given back",
    () =>
      story(
        ...reply,
        ...claimed,
        Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
        Story.call(Gate.reply, {}),
        Story.succeed(Gate.reply, { _tag: "Unconfirmed", reason: "noResponse" }),
        Story.then(comment, ReplyUnconfirmed.make({ replyId: r1, reason: "noResponse" })),
      ),
  );

  it.effect(
    "an adapter that breaks during the call leaves the reply in doubt: the request may have left",
    () =>
      story(
        ...reply,
        ...claimed,
        Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
        Story.call(Gate.reply, {}),
        Story.die(Gate.reply, new Error("socket closed")),
        Story.then(comment, ReplyUnconfirmed.make({ replyId: r1, reason: "adapterFailure" })),
      ),
  );
});

describe("a reply is refused before anything is written", () => {
  it.effect("without inbox:reply", () =>
    story(
      as(reader),
      facts(),
      Story.when(ReplyToComment.make({ commentId: c1, text: "Hi" })),
      Story.rejected(MissingPermission.make({ permission: "inbox:reply" })),
    ),
  );

  it.effect("to staff acting as a member", () =>
    story(
      as(answerer, { _tag: "Session", secondFactor: true, impersonatedBy: userId }),
      facts(),
      Story.when(ReplyToComment.make({ commentId: c1, text: "Hi" })),
      Story.rejected(MissingPermission.make({ permission: "inbox:reply" })),
    ),
  );

  it.effect("for a comment the store does not hold", () =>
    story(
      as(answerer),
      facts({ _tag: "Unknown" }),
      Story.when(ReplyToComment.make({ commentId: c1, text: "Hi" })),
      Story.rejected(CommentNotFound.make({ commentId: c1 })),
    ),
  );

  it.effect("for another workspace's comment, which reads as not found", () =>
    story(
      as(answerer),
      facts(known({ workspaceId: otherWs })),
      Story.when(ReplyToComment.make({ commentId: c1, text: "Hi" })),
      Story.rejected(CommentNotFound.make({ commentId: c1 })),
    ),
  );

  it.effect("for a comment the platform no longer shows", () =>
    story(
      as(answerer),
      facts(known({ shown: false })),
      Story.when(ReplyToComment.make({ commentId: c1, text: "Hi" })),
      Story.rejected(CommentGone.make({ commentId: c1 })),
    ),
  );

  it.effect("on a social account that must be reconnected first", () =>
    story(
      as(answerer),
      facts(known({ replying: "reconnect" })),
      Story.when(ReplyToComment.make({ commentId: c1, text: "Hi" })),
      Story.rejected(ReplyUnavailable.make({ standing: "reconnect" })),
    ),
  );

  it.effect("when it is empty", () =>
    story(
      as(answerer),
      facts(),
      Story.when(ReplyToComment.make({ commentId: c1, text: "  \n " })),
      Story.rejected(ReplyEmpty.make()),
    ),
  );

  it.effect("past the platform's length", () =>
    story(
      as(answerer),
      facts(),
      Story.when(ReplyToComment.make({ commentId: c1, text: "x".repeat(501) })),
      Story.rejected(ReplyTooLong.make({ length: 501, maximum: 500 })),
    ),
  );

  it.effect("past the inbox's own length, whatever the platform takes", () =>
    story(
      as(answerer),
      facts(known({ maxLength: null })),
      Story.when(ReplyToComment.make({ commentId: c1, text: "x".repeat(5001) })),
      Story.rejected(ReplyTooLong.make({ length: 5001, maximum: 5000 })),
    ),
  );

  it.effect("while another reply to the comment is on its way, whichever came first", () =>
    story(
      Story.clock(noon),
      Story.given(comment, written()),
      as(answerer),
      facts(),
      Story.when(ReplyToComment.make({ commentId: c1, text: "A second answer" })),
      Story.rejected(ReplyPending.make({ replyId: r1 })),
    ),
  );

  it.effect("while another is in doubt; once it failed, a new one may go", () =>
    story(
      Story.clock(noon),
      Story.given(
        comment,
        written(),
        ReplyAttempted.make({ replyId: r1 }),
        ReplyUnconfirmed.make({ replyId: r1, reason: "noResponse" }),
      ),
      as(answerer),
      facts(),
      Story.when(ReplyToComment.make({ commentId: c1, text: "A second answer" })),
      Story.rejected(ReplyPending.make({ replyId: r1 })),
      Story.when(ConfirmReply.make({ commentId: c1, replyId: r1, found: false })),
      Story.then(comment, ReplyConfirmed.make({ replyId: r1, found: false })),
      Story.call(Allowance.release, claimOf()),
      Story.succeed(Allowance.release, {}),
      Story.when(ReplyToComment.make({ commentId: c1, text: "A second answer" })),
      Story.replied({ replyId: r2 }),
      Story.then(comment, written(r2, "A second answer")),
      Story.call(Allowance.claim, claimOf(r2)),
      Story.succeed(Allowance.claim, {}),
      Story.then(comment, ReplyAttempted.make({ replyId: r2 })),
      Story.call(Gate.reply, callOf(r2)),
      Story.succeed(Gate.reply, sentOut),
      Story.then(comment, ReplySent.make({ replyId: r2, ...sentFields })),
    ),
  );
});

// What a crash leaves: the comment's history, and the reply's run started
// again from its first step, as the engine does after a restart.
const runAgain = Story.start(Delivery, r1, { commentId: c1, replyId: r1 });

describe("a run that stops at any point never sends twice", () => {
  it.effect("stopped before its message was claimed: it claims, and sends", () =>
    story(
      Story.clock(noon),
      Story.given(comment, written()),
      runAgain,
      ...claimed,
      Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
      Story.call(Gate.reply, callOf()),
      Story.succeed(Gate.reply, sentOut),
      Story.then(comment, ReplySent.make({ replyId: r1, ...sentFields })),
    ),
  );

  it.effect(
    "stopped after the claim, before the attempt was recorded: the claim counts once, and it sends",
    () =>
      story(
        Story.clock(noon),
        Story.given(comment, written()),
        runAgain,
        // Billing answers the same claim id as the first time.
        ...claimed,
        Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
        Story.call(Gate.reply, callOf()),
        Story.succeed(Gate.reply, sentOut),
        Story.then(comment, ReplySent.make({ replyId: r1, ...sentFields })),
      ),
  );

  it.effect(
    "stopped after the attempt was recorded, before or during the call: it is looked up, never sent",
    () =>
      story(
        Story.clock(noon),
        Story.given(comment, written(), ReplyAttempted.make({ replyId: r1 })),
        Story.advance("10 minutes"),
        runAgain,
        ...claimed,
        Story.call(Gate.findReply, callOf()),
        Story.succeed(Gate.findReply, sentOut),
        Story.then(comment, ReplySent.make({ replyId: r1, ...sentFields })),
      ),
  );

  it.effect("the answer was lost and the platform cannot say: in doubt for a person", () =>
    story(
      Story.clock(noon),
      Story.given(comment, written(), ReplyAttempted.make({ replyId: r1 })),
      runAgain,
      ...claimed,
      Story.call(Gate.findReply, callOf()),
      Story.succeed(Gate.findReply, { _tag: "Unconfirmed", reason: "interrupted" }),
      Story.then(comment, ReplyUnconfirmed.make({ replyId: r1, reason: "interrupted" })),
    ),
  );

  it.effect(
    "the answer was lost and the platform proves nothing was made: failed, its message given back",
    () =>
      story(
        Story.clock(noon),
        Story.given(comment, written(), ReplyAttempted.make({ replyId: r1 })),
        runAgain,
        ...claimed,
        Story.call(Gate.findReply, callOf()),
        Story.fail(Gate.findReply, ReplyRefused.make({ reason: "platformUnavailable" })),
        Story.then(comment, ReplyFailed.make({ replyId: r1, reason: "platformUnavailable" })),
        Story.call(Allowance.release, claimOf()),
        Story.succeed(Allowance.release, {}),
      ),
  );

  it.effect("stopped after its end was recorded: nothing is called, nothing given back", () =>
    story(
      Story.clock(noon),
      Story.given(
        comment,
        written(),
        ReplyAttempted.make({ replyId: r1 }),
        ReplySent.make({ replyId: r1, ...sentFields }),
      ),
      runAgain,
      Story.then(comment),
      Story.saga(Delivery, r1, { _tag: "Completed", result: undefined }),
    ),
  );
});

describe("a reply that never set out within the hour", () => {
  it.effect(
    "fails stranded; a run that comes back to it sends nothing, and its claim is given back",
    () =>
      story(
        ...reply,
        Story.call(Allowance.claim, claimOf()),
        // Billing is slow: the hour passes before it answers.
        Story.advance("1 hour"),
        Story.then(comment, ReplyFailed.make({ replyId: r1, reason: "stranded" })),
        // The refund gives back what the claim counts, whenever it lands; the run's own release then counts nothing.
        Story.call("refund", Allowance.release, claimOf()),
        Story.succeed("refund", Allowance.release, {}),
        Story.succeed(Allowance.claim, {}),
        Story.call("run", Allowance.release, claimOf()),
        Story.succeed("run", Allowance.release, {}),
        Story.then(comment),
      ),
  );

  it.effect("one whose call started is left to its run: it may be on the platform", () =>
    story(
      ...reply,
      ...claimed,
      Story.then(comment, ReplyAttempted.make({ replyId: r1 })),
      Story.call(Gate.reply, callOf()),
      Story.advance("1 hour"),
      Story.then(comment),
      Story.succeed(Gate.reply, sentOut),
      Story.then(comment, ReplySent.make({ replyId: r1, ...sentFields })),
    ),
  );
});

describe("a member settles a reply in doubt", () => {
  const inDoubt = [
    Story.clock(noon),
    Story.given(
      comment,
      written(),
      ReplyAttempted.make({ replyId: r1 }),
      ReplyUnconfirmed.make({ replyId: r1, reason: "noResponse" }),
    ),
  ] as const;

  it.effect("found on the platform, it counts as sent, and keeps its message", () =>
    story(
      ...inDoubt,
      as(answerer),
      Story.when(ConfirmReply.make({ commentId: c1, replyId: r1, found: true })),
      Story.then(comment, ReplyConfirmed.make({ replyId: r1, found: true })),
      Story.state(comment, (s) => s._tag === "Known" && s.replies[0]?.status._tag === "Sent"),
    ),
  );

  it.effect("only a reply in doubt is confirmed", () =>
    story(
      Story.clock(noon),
      Story.given(comment, written()),
      as(answerer),
      Story.when(ConfirmReply.make({ commentId: c1, replyId: r1, found: true })),
      Story.rejected(NotUnconfirmed.make({ status: "Pending" })),
    ),
  );

  it.effect("a reply the comment does not have is not found", () =>
    story(
      ...inDoubt,
      as(answerer),
      Story.when(ConfirmReply.make({ commentId: c1, replyId: r2, found: true })),
      Story.rejected(ReplyNotFound.make({ replyId: r2 })),
    ),
  );

  it.effect("another workspace's member finds no such comment", () =>
    story(
      ...inDoubt,
      as(answerer, undefined, otherWs, "user-of-ws-2"),
      Story.when(ConfirmReply.make({ commentId: c1, replyId: r1, found: true })),
      Story.rejected(CommentNotFound.make({ commentId: c1 })),
    ),
  );

  it.effect("a reader may not confirm", () =>
    story(
      ...inDoubt,
      as(reader),
      Story.when(ConfirmReply.make({ commentId: c1, replyId: r1, found: true })),
      Story.rejected(MissingPermission.make({ permission: "inbox:reply" })),
    ),
  );
});
