import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import {
  emptyFakeInbox,
  makeFakeInbox,
  plantComments,
  plantConversation,
} from "../src/Inbox/FakeInbox.ts";
import { memoryFakeState } from "../src/SharedFakeState.ts";

// Synthetic people and text only.
const secret = { accessToken: "synthetic-token", refreshToken: null };
const startedAt = DateTime.makeUnsafe("2026-12-02T14:25:00Z");
const writtenAt = DateTime.makeUnsafe("2026-12-02T14:20:00Z");

const idOf = (sending: { readonly _tag: string; readonly platformReplyId?: string | null }) =>
  sending._tag === "Sent" ? (sending.platformReplyId ?? null) : null;

describe("the fake inbox", () => {
  it.effect(
    "lists a message it sent under the id its send answered, and finds it under that id",
    () =>
      Effect.gen(function* () {
        const fake = makeFakeInbox(memoryFakeState(emptyFakeInbox));
        yield* fake.change(
          plantConversation({
            platformConversationId: "dm-1",
            participants: [{ platformId: "person-1", handle: "@one", displayName: null }],
            request: false,
            revision: "r1",
            complete: true,
            messages: [],
            deleted: [],
          }),
        );
        const call = {
          secret,
          platformConversationId: "dm-1",
          idempotencyKey: "key-1",
          text: "Hello",
          startedAt,
        };
        const sendResult = yield* fake.adapter.messages.send(call);
        const sent = idOf(sendResult);
        const read = yield* fake.adapter.messages.read({ secret, revisions: new Map() });
        const listed =
          read._tag === "Read"
            ? read.conversations.flatMap((each) => each.messages.map((m) => m.platformMessageId))
            : [];

        assert.deepStrictEqual(listed, [sent]);
        const found = yield* fake.adapter.messages.find(call);
        assert.strictEqual(idOf(found), sent);
      }),
  );

  it.effect(
    "lists a reply it sent under the id its send answered, and finds it under that id",
    () =>
      Effect.gen(function* () {
        const fake = makeFakeInbox(memoryFakeState(emptyFakeInbox));
        yield* fake.change(
          plantComments("post-1", [
            {
              platformCommentId: "c1",
              parentId: null,
              author: { platformId: "person-1", handle: "one", displayName: null },
              fromSocialAccount: false,
              text: "Nice",
              permalink: null,
              writtenAt,
            },
          ]),
        );
        const call = {
          secret,
          platformCommentId: "c1",
          idempotencyKey: "key-2",
          text: "Thanks",
          startedAt,
        };
        const replyResult = yield* fake.adapter.comments.reply(call);
        const sent = idOf(replyResult);
        const read = yield* fake.adapter.comments.read({ secret, platformPostId: "post-1" });
        const own =
          read._tag === "Read"
            ? read.comments
                .filter((each) => each.fromSocialAccount)
                .map((each) => each.platformCommentId)
            : [];

        assert.deepStrictEqual(own, [sent]);
        const found = yield* fake.adapter.comments.findReply(call);
        assert.strictEqual(idOf(found), sent);
      }),
  );
});
