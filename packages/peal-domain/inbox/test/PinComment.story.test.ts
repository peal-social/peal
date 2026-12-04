import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { pinnedAs } from "../src/Comment/Comment.aggregate.ts";
import { CommentPinFailed, CommentPinned } from "../src/Comment/EndPin.command.ts";
import { CommentPinRequested, PinComment } from "../src/Comment/PinComment.command.ts";
import { PinPending } from "../src/Comment/PinPending.rejection.ts";
import { PinUnavailable } from "../src/Comment/PinUnavailable.rejection.ts";
import { CommentGone } from "../src/Comment/ReplyToComment.command.ts";
import { Gate, ReplyRefused } from "../src/Gate.external.ts";
import { Abilities } from "../src/SocialAccount/Abilities.query.ts";
import { AccountFacts, type AccountFactsValue } from "../src/SocialAccount/AccountFacts.context.ts";
import {
  answerer,
  as,
  c1,
  comment,
  facts,
  known,
  makeStory,
  mastodon,
  reader,
  threadId,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const pinCall = (action: "pin" | "unpin") => ({
  socialAccountId: mastodon,
  commentId: c1,
  action,
});

const accountFactsOf = (
  overrides: Partial<Extract<AccountFactsValue, { _tag: "Known" }>> = {},
): AccountFactsValue => ({
  _tag: "Known",
  workspaceId: ws,
  platform: "tiktok",
  replying: "available",
  moderating: "available",
  liking: "available",
  messaging: "unsupported",
  ...overrides,
});

describe("comment pinning and unpinning (TikTok Business)", () => {
  it.effect("pins and unpins a comment via the gate, ignoring idempotent repeats", () =>
    makeStory().story(
      Story.clock("2026-11-30T12:30:00Z"),
      as(answerer),
      facts(known({ platform: "tiktok", moderating: "available" })),
      // Unpinning when not pinned is an idempotent no-op.
      Story.when(PinComment.make({ commentId: c1, action: "unpin" })),
      Story.then(comment),
      Story.when(PinComment.make({ commentId: c1, action: "pin" })),
      Story.then(
        comment,
        CommentPinRequested.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          threadId,
          action: "pin",
        }),
      ),
      Story.call(Gate.pinComment, pinCall("pin")),
      Story.succeed(Gate.pinComment, {}),
      Story.then(comment, CommentPinned.make({ action: "pin" })),
      Story.state(comment, (s) => {
        assert.strictEqual(pinnedAs(s), true);
      }),
      // Pinning again is an idempotent no-op.
      Story.when(PinComment.make({ commentId: c1, action: "pin" })),
      Story.then(comment),
      Story.when(PinComment.make({ commentId: c1, action: "unpin" })),
      Story.then(
        comment,
        CommentPinRequested.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          threadId,
          action: "unpin",
        }),
      ),
      Story.call(Gate.pinComment, pinCall("unpin")),
      Story.succeed(Gate.pinComment, {}),
      Story.then(comment, CommentPinned.make({ action: "unpin" })),
      Story.state(comment, (s) => {
        assert.strictEqual(pinnedAs(s), false);
      }),
    ),
  );

  it.effect("rejects pinning on unsupported platforms, reconnect needed, gone, or pending", () =>
    makeStory().story(
      Story.clock("2026-11-30T12:30:00Z"),
      as(answerer),
      // Non-TikTok platforms reject with PinUnavailable.
      facts(known({ platform: "facebook", moderating: "available" })),
      Story.when(PinComment.make({ commentId: c1, action: "pin" })),
      Story.rejected(PinUnavailable.make({ standing: "unsupported" })),
      facts(known({ platform: "youtube", moderating: "available" })),
      Story.when(PinComment.make({ commentId: c1, action: "pin" })),
      Story.rejected(PinUnavailable.make({ standing: "unsupported" })),
      // Reconnect needed on TikTok.
      facts(known({ platform: "tiktok", moderating: "reconnect" })),
      Story.when(PinComment.make({ commentId: c1, action: "pin" })),
      Story.rejected(PinUnavailable.make({ standing: "reconnect" })),
      // Comment no longer shown.
      facts(known({ platform: "tiktok", moderating: "available", shown: false })),
      Story.when(PinComment.make({ commentId: c1, action: "pin" })),
      Story.rejected(CommentGone.make({ commentId: c1 })),
      // Pending opposite action.
      facts(known({ platform: "tiktok", moderating: "available" })),
      Story.given(
        comment,
        CommentPinRequested.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          threadId,
          action: "pin",
        }),
      ),
      Story.when(PinComment.make({ commentId: c1, action: "unpin" })),
      Story.rejected(PinPending.make({ action: "pin" })),
    ),
  );

  it.effect("records CommentPinFailed when the gate refuses", () =>
    makeStory().story(
      Story.clock("2026-11-30T12:30:00Z"),
      as(answerer),
      facts(known({ platform: "tiktok", moderating: "available" })),
      Story.when(PinComment.make({ commentId: c1, action: "pin" })),
      Story.then(
        comment,
        CommentPinRequested.make({
          workspaceId: ws,
          socialAccountId: mastodon,
          threadId,
          action: "pin",
        }),
      ),
      Story.call(Gate.pinComment, pinCall("pin")),
      Story.fail(Gate.pinComment, ReplyRefused.make({ reason: "refused" })),
      Story.then(comment, CommentPinFailed.make({ action: "pin", reason: "refused" })),
      Story.state(comment, (s) => {
        assert.strictEqual(pinnedAs(s), false);
      }),
    ),
  );

  it.effect("Abilities reports pin available only on TikTok", () =>
    makeStory().story(
      as(reader),
      Story.provide(AccountFacts, accountFactsOf({ platform: "tiktok" })),
      Story.query(Abilities, { socialAccountId: mastodon }, (row) => {
        assert.strictEqual(row.pin, "available");
        assert.strictEqual(row.hide, "available");
        assert.strictEqual(row.delete, "available");
        assert.strictEqual(row.likeComment, "available");
        assert.strictEqual(row.likePost, "unsupported");
      }),
      Story.provide(AccountFacts, accountFactsOf({ platform: "facebook" })),
      Story.query(Abilities, { socialAccountId: mastodon }, (row) => {
        assert.strictEqual(row.pin, "unsupported");
      }),
    ),
  );
});
