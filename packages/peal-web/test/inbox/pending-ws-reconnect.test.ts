import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Queue, Ref, Stream } from "effect";
import { Component, Query } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { InboxUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";
import { CommentItem, InboxConversationDetail } from "#pages/inbox.ts";

const tr = createTranslator("en");
const writtenAt = DateTime.makeUnsafe("2026-06-15T07:00:00Z");

describe("InboxPage WS reconnect pending reply protection", () => {
  it("keeps CommentItem Reply disabled across transient WS drop while Pending, and resets for another comment", async () => {
    await Effect.gen(function* () {
      const replyCalls = yield* Ref.make(0);

      const handlingStream = (commentId: string) => {
        if (commentId === "cmt_pending") {
          return Stream.concat(
            Stream.make({
              cursor: 1,
              state: Option.some({
                _tag: "Known" as const,
                archived: false,
                moderation: undefined,
                replies: [
                  {
                    replyId: "rep_1",
                    status: { _tag: "Pending" as const },
                    text: "Sending reply",
                    writtenAt,
                  },
                ],
              }),
            }),
            Stream.fail({ _tag: "Unknown" as const }),
          );
        }

        return Stream.make({
          cursor: 1,
          state: Option.some({
            _tag: "Known" as const,
            archived: false,
            moderation: undefined,
            replies: [],
          }),
        });
      };

      const layer = Layer.mergeAll(
        InboxUI.Handling.toLayer(Effect.succeed(({ key }) => handlingStream(key) as never)),
        InboxUI.ReplyToComment.toLayer(
          Effect.succeed(() =>
            Ref.update(replyCalls, (n) => n + 1).pipe(Effect.as(undefined as never)),
          ),
        ),
        InboxUI.ArchiveComment.toLayer(Effect.succeed(() => Effect.void as never)),
        InboxUI.OpenComment.toLayer(Effect.succeed(() => Effect.void as never)),
        InboxUI.ModerateComment.toLayer(Effect.succeed(() => Effect.void as never)),
        InboxUI.ConfirmReply.toLayer(Effect.succeed(() => Effect.void as never)),
      ).pipe(Layer.provideMerge(Query.layer()));

      const play = yield* HtmlPlay.make(Component.provide(CommentItem, layer), {
        archived: false,
        authorName: "Ada",
        canHide: false,
        canReply: true,
        commentId: "cmt_pending",
        fromSocialAccount: false,
        locale: "en",
        permalink: null,
        shown: true,
        text: "Hello there",
        writtenAtLabel: "Jun 15",
      });

      // Even after the Handling stream failed (transient WS drop), previousSuccess is preserved:
      // the Reply button stays disabled while the Pending reply exists.
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("Inbox.action.reply") }))
        .toBeDisabled();
      assert.strictEqual(yield* Ref.get(replyCalls), 0);

      // Switching to a different comment without pending replies enables Reply cleanly.
      const otherPlay = yield* HtmlPlay.make(Component.provide(CommentItem, layer), {
        archived: false,
        authorName: "Bob",
        canHide: false,
        canReply: true,
        commentId: "cmt_clean",
        fromSocialAccount: false,
        locale: "en",
        permalink: null,
        shown: true,
        text: "Clean comment",
        writtenAtLabel: "Jun 15",
      });

      yield* otherPlay
        .expect(HtmlLocator.role("button", { name: tr.t("Inbox.action.reply") }))
        .toBeDisabled(false);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("keeps InboxConversationDetail Send disabled across transient WS drop while Pending, and resets for another conversation", async () => {
    await Effect.gen(function* () {
      const sendCalls = yield* Ref.make(0);
      const outboxQueue = yield* Queue.unbounded<
        { readonly _tag: "emit" } | { readonly _tag: "fail" }
      >();

      yield* Queue.offer(outboxQueue, { _tag: "emit" });

      const outboxStream = (conversationId: string) => {
        if (conversationId === "conv_pending") {
          return Stream.fromQueue(outboxQueue).pipe(
            Stream.mapEffect((event) =>
              event._tag === "emit"
                ? Effect.succeed({
                    cursor: 1,
                    state: Option.some({
                      _tag: "Known" as const,
                      messages: [
                        {
                          messageId: "msg_1",
                          status: { _tag: "Pending" as const },
                          text: "In-flight DM",
                          writtenAt,
                        },
                      ],
                    }),
                  })
                : Effect.fail({ _tag: "Unknown" as const }),
            ),
          );
        }

        return Stream.make({
          cursor: 1,
          state: Option.some({
            _tag: "Known" as const,
            messages: [],
          }),
        });
      };

      const layer = Layer.mergeAll(
        InboxUI.Outbox.toLayer(Effect.succeed(({ key }) => outboxStream(key) as never)),
        InboxUI.Messages.toLayer(
          Effect.succeed(() => Effect.succeed({ cursor: null, entries: [] }) as never),
        ),
        InboxUI.MarkConversationRead.toLayer(Effect.succeed(() => Effect.void as never)),
        InboxUI.SendMessage.toLayer(
          Effect.succeed(() =>
            Ref.update(sendCalls, (n) => n + 1).pipe(Effect.as(undefined as never)),
          ),
        ),
        InboxUI.ConfirmMessage.toLayer(Effect.succeed(() => Effect.void as never)),
      ).pipe(Layer.provideMerge(Query.layer()));

      const play = yield* HtmlPlay.make(Component.provide(InboxConversationDetail, layer), {
        channelLabel: "Peal on Bluesky",
        conversationId: "conv_pending",
        locale: "en",
        peopleLabel: "Ada",
        unread: false,
      });

      yield* play.type(HtmlLocator.label(tr.t("InboxMessages.box.label")), "Second DM");
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("InboxMessages.box.send") }))
        .toBeDisabled();

      // Simulate transient WS drop on Outbox stream: Send button MUST stay disabled!
      yield* Queue.offer(outboxQueue, { _tag: "fail" });
      yield* Effect.yieldNow;
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("InboxMessages.box.send") }))
        .toBeDisabled();
      assert.strictEqual(yield* Ref.get(sendCalls), 0);

      // Switching to a different conversation resets outbox state cleanly and enables Send.
      const otherPlay = yield* HtmlPlay.make(Component.provide(InboxConversationDetail, layer), {
        channelLabel: "Peal on Bluesky",
        conversationId: "conv_clean",
        locale: "en",
        peopleLabel: "Bob",
        unread: false,
      });

      yield* otherPlay.type(HtmlLocator.label(tr.t("InboxMessages.box.label")), "Fresh DM");
      yield* otherPlay
        .expect(HtmlLocator.role("button", { name: tr.t("InboxMessages.box.send") }))
        .toBeDisabled(false);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });
});
