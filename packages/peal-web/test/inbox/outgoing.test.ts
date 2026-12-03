import { describe, expect, it } from "@effect/vitest";
import type { ReplyStatus } from "peal-domain-inbox/Comment/Reply";
import type { Message } from "peal-domain-inbox/Conversation/Message";
import { MessageId } from "peal-domain-inbox/Conversation/Message.id";
import { outgoingShown } from "#inbox/outgoing.ts";
import { at } from "./fixtures.ts";

const message = (id: string, status: ReplyStatus): Message => ({
  authorId: null,
  messageId: MessageId.make(id),
  status,
  text: `text of ${id}`,
  writtenAt: at("2026-12-02T14:25:00Z"),
});

const sent = (platformReplyId: string | null): ReplyStatus => ({
  _tag: "Sent",
  at: at("2026-12-02T14:25:05Z"),
  permalink: null,
  platformReplyId,
});

const listed = (platformMessageId: string, sentAt: string) => ({
  platformMessageId,
  sentAt: at(sentAt),
});

describe("what the workspace sent, beside the conversation's messages", () => {
  it("keeps a sent message until a read of the platform shows it among the conversation's messages", () => {
    const outbox = [
      message("read", sent("m_read")),
      message("not-read-yet", sent("m_new")),
      message("sent-without-id", sent(null)),
      message("on-its-way", { _tag: "Pending", attemptedAt: null }),
      message("failed", {
        _tag: "Failed",
        at: at("2026-12-02T14:25:05Z"),
        reason: "windowClosed",
      }),
    ];

    expect(
      outgoingShown(outbox, [
        listed("m_read", "2026-12-02T14:25:05Z"),
        listed("m_other", "2026-12-02T14:20:00Z"),
      ]).map(({ messageId }) => messageId),
    ).toStrictEqual(["not-read-yet", "on-its-way", "failed"]);
  });

  it("leaves to the list a sent message older than what the list shows", () => {
    // A later message is listed: the read that listed it was after this one went out, and did not list it.
    expect(
      outgoingShown(
        [message("off-the-page", sent("m_gone"))],
        [{ platformMessageId: "m_later", sentAt: at("2026-12-02T15:00:00Z") }],
      ),
    ).toStrictEqual([]);
  });
});
