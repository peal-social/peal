import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Allowance, LimitReached } from "../src/Comment/Allowance.external.ts";
import { CommentNotFound } from "../src/Comment/CommentNotFound.rejection.ts";
import {
  ConfirmPrivateReply,
  PrivateReplyConfirmed,
} from "../src/Comment/ConfirmPrivateReply.command.ts";
import {
  PrivateReplySent,
  PrivateReplyUnconfirmed,
} from "../src/Comment/EndPrivateReply.command.ts";
import { PrivateDelivery } from "../src/Comment/PrivateDelivery.saga.ts";
import { PrivateReplyFailed } from "../src/Comment/PrivateReplyFailed.event.ts";
import { privateReplyIdOf } from "../src/Comment/Reply.id.ts";
import {
  PrivateReplyExists,
  PrivateReplyNotPossible,
  PrivateReplyUnavailable,
  PrivateReplyWritten,
  ReplyPrivately,
} from "../src/Comment/ReplyPrivately.command.ts";
import { ReplyTooLong } from "../src/Comment/ReplyTooLong.rejection.ts";
import { PrivateReplyAttempted } from "../src/Comment/StartPrivateReply.command.ts";
import { ConsentNeeded } from "../src/Conversation/ConsentNeeded.rejection.ts";
import { MessagesOff } from "../src/Conversation/MessagesOff.rejection.ts";
import { Gate, ReplyRefused } from "../src/Gate.external.ts";
import {
  as,
  at,
  c1,
  comment,
  facts,
  known,
  makeStory,
  mastodon,
  otherWs,
  threadId,
  userId,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only. The comment was written at 12:05 on an Instagram post.

const noon = "2026-11-30T13:00:00Z";
const sender = ["messages:read", "messages:send"];
const p1 = privateReplyIdOf(c1, 1);
const p2 = privateReplyIdOf(c1, 2);
const onInstagram = (overrides: Parameters<typeof known>[0] = {}) =>
  facts(known({ platform: "instagram", ...overrides }));

const written = (replyId = p1, text = "We sent you the details.") =>
  PrivateReplyWritten.make({
    replyId,
    workspaceId: ws,
    socialAccountId: mastodon,
    threadId,
    text,
    authorId: userId,
  });
const claimOf = (replyId = p1) => ({ claimId: `reply:${replyId}`, workspaceId: ws, at: at(noon) });
const callOf = (replyId = p1) => ({
  socialAccountId: mastodon,
  commentId: c1,
  replyId,
  startedAt: at(noon),
});
const sentOut = { _tag: "Sent" as const, platformReplyId: "mid-9", permalink: null };
const claimed = [
  Story.call(Allowance.claim, claimOf()),
  Story.succeed(Allowance.claim, {}),
] as const;

const reply = [
  Story.clock(noon),
  as(sender),
  onInstagram(),
  Story.when(ReplyPrivately.make({ commentId: c1, text: "We sent you the details." })),
  Story.replied({ replyId: p1 }),
  Story.then(comment, written()),
] as const;

describe("a member answers a comment's author in private", () => {
  it.effect(
    "it is written, claimed, its attempt recorded before the call, and sent; a second one is refused",
    () =>
      makeStory().story(
        ...reply,
        ...claimed,
        Story.then(comment, PrivateReplyAttempted.make({ replyId: p1 })),
        Story.call(Gate.replyPrivately, callOf()),
        Story.succeed(Gate.replyPrivately, sentOut),
        Story.then(comment, PrivateReplySent.make({ replyId: p1, platformMessageId: "mid-9" })),
        Story.saga(PrivateDelivery, p1, { _tag: "Completed", result: undefined }),
        Story.when(ReplyPrivately.make({ commentId: c1, text: "Again" })),
        Story.rejected(PrivateReplyExists.make({ replyId: p1 })),
      ),
  );

  it.effect("one that failed lets another go, and its message is given back", () =>
    makeStory().story(
      ...reply,
      ...claimed,
      Story.then(comment, PrivateReplyAttempted.make({ replyId: p1 })),
      Story.call(Gate.replyPrivately, {}),
      Story.fail(Gate.replyPrivately, ReplyRefused.make({ reason: "alreadyAnswered" })),
      Story.then(comment, PrivateReplyFailed.make({ replyId: p1, reason: "alreadyAnswered" })),
      Story.call(Allowance.release, claimOf()),
      Story.succeed(Allowance.release, {}),
      Story.when(ReplyPrivately.make({ commentId: c1, text: "Again" })),
      Story.replied({ replyId: p2 }),
      Story.then(comment, written(p2, "Again")),
      Story.call(Allowance.claim, claimOf(p2)),
      Story.fail(Allowance.claim, LimitReached.make({ reason: "monthFull" })),
      Story.then(comment, PrivateReplyFailed.make({ replyId: p2, reason: "limitReached" })),
    ),
  );

  it.effect("a run that finds its attempt recorded looks it up, never sends again", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(comment, written(), PrivateReplyAttempted.make({ replyId: p1 })),
      Story.start(PrivateDelivery, p1, { commentId: c1, replyId: p1 }),
      ...claimed,
      Story.call(Gate.findPrivateReply, callOf()),
      Story.succeed(Gate.findPrivateReply, { _tag: "Unconfirmed", reason: "interrupted" }),
      Story.then(comment, PrivateReplyUnconfirmed.make({ replyId: p1, reason: "interrupted" })),
    ),
  );

  it.effect("one in doubt is settled by a member; not found, its message goes back", () =>
    makeStory().story(
      Story.clock(noon),
      Story.given(
        comment,
        written(),
        PrivateReplyAttempted.make({ replyId: p1 }),
        PrivateReplyUnconfirmed.make({ replyId: p1, reason: "noResponse" }),
      ),
      as(sender),
      onInstagram(),
      Story.when(ReplyPrivately.make({ commentId: c1, text: "Again" })),
      Story.rejected(PrivateReplyExists.make({ replyId: p1 })),
      Story.when(ConfirmPrivateReply.make({ commentId: c1, replyId: p1, found: false })),
      Story.then(comment, PrivateReplyConfirmed.make({ replyId: p1, found: false })),
      Story.call(Allowance.release, claimOf()),
      Story.succeed(Allowance.release, {}),
    ),
  );

  it.effect("one that never set out within the hour fails stranded", () =>
    makeStory().story(
      ...reply,
      Story.call(Allowance.claim, claimOf()),
      Story.advance("1 hour"),
      Story.then(comment, PrivateReplyFailed.make({ replyId: p1, reason: "stranded" })),
      // The refund gives back what the claim counts, whenever it lands; the run's own release then counts nothing.
      Story.call("refund", Allowance.release, claimOf()),
      Story.succeed("refund", Allowance.release, {}),
      Story.succeed(Allowance.claim, {}),
      Story.call("run", Allowance.release, claimOf()),
      Story.succeed("run", Allowance.release, {}),
    ),
  );
});

describe("a private reply is refused before anything is written", () => {
  const refused = (
    value: Parameters<typeof known>[0],
    rejection:
      | MissingPermission
      | CommentNotFound
      | PrivateReplyNotPossible
      | MessagesOff
      | PrivateReplyUnavailable
      | ReplyTooLong,
    text = "Hi",
    permissions = sender,
    when = noon,
  ) =>
    makeStory().story(
      Story.clock(when),
      as(permissions),
      onInstagram(value),
      Story.when(ReplyPrivately.make({ commentId: c1, text })),
      Story.rejected(rejection),
    );

  it.effect("without messages:send", () =>
    refused({}, MissingPermission.make({ permission: "messages:send" }), "Hi", [
      "inbox:read",
      "inbox:reply",
    ]),
  );
  it.effect("for another workspace's comment", () =>
    refused({ workspaceId: otherWs }, CommentNotFound.make({ commentId: c1 })),
  );
  it.effect("to the social account's own comment", () =>
    refused({ fromSocialAccount: true }, PrivateReplyNotPossible.make({ reason: "ownComment" })),
  );
  it.effect("to a comment the platform no longer shows", () =>
    refused({ shown: false }, PrivateReplyNotPossible.make({ reason: "gone" })),
  );
  it.effect("seven days less an hour after the comment", () =>
    refused(
      {},
      PrivateReplyNotPossible.make({ reason: "tooOld" }),
      "Hi",
      sender,
      "2026-12-07T11:05:00Z",
    ),
  );
  it.effect("with the social account's messages off", () =>
    refused({ messagesOn: false }, MessagesOff.make()),
  );
  it.effect("where the platform takes none", () =>
    refused({ platform: "mastodon" }, PrivateReplyUnavailable.make({ standing: "unsupported" })),
  );
  it.effect("on a social account that must be reconnected", () =>
    refused(
      { privateReplying: "reconnect" },
      PrivateReplyUnavailable.make({ standing: "reconnect" }),
    ),
  );
  it.effect("past Instagram's 1,000 bytes", () =>
    refused({}, ReplyTooLong.make({ length: 1001, maximum: 1000 }), "x".repeat(1_001)),
  );
  it.effect("from an application the workspace did not allow", () =>
    makeStory().story(
      Story.clock(noon),
      as(sender, { _tag: "OAuth", clientId: "client-synthetic" }),
      onInstagram(),
      Story.when(ReplyPrivately.make({ commentId: c1, text: "Hi" })),
      Story.rejected(ConsentNeeded.make({ clientId: "client-synthetic" })),
    ),
  );
});
