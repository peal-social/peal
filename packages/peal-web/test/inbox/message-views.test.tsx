import { describe, expect, it } from "@effect/vitest";
import { Cause, Exit } from "effect";
import { constVoid } from "effect/Function";
import { NextIntlClientProvider } from "next-intl";
import { MessageId } from "peal-domain-inbox/Conversation/Message.id";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ConversationRowView } from "#components/inbox/inbox-rows.tsx";
import type { InboxRowLink } from "#components/inbox/inbox-rows.tsx";
import {
  ApplicationsView,
  ChannelMessagesView,
  unavailableStandingOf,
} from "#components/inbox/message-settings.tsx";
import {
  ConfirmMessageView,
  ConversationSummaryView,
  DirectMessageView,
  MessageBoxView,
  OutgoingMessageView,
  ReplyWindowView,
} from "#components/inbox/message-views.tsx";
import { loadMessages } from "#i18n/messages.ts";

import { account, at, conversation } from "./fixtures.ts";

const render = async (locale: "en" | "fr", view: ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      {view}
    </NextIntlClientProvider>
  );

const missingFrom = (html: string, expected: readonly string[]) =>
  expected.filter((text) => !html.includes(text));

const RowLink: InboxRowLink = ({ children, ...props }) => (
  <a {...props}>{children}</a>
);

const message = {
  files: 0,
  fromSocialAccount: false,
  platformMessageId: "m1",
  sentAt: at("2026-11-10T08:00:00Z"),
  senderId: "grace-1",
  text: "Is the shop open on Sunday?",
};

const now = at("2026-11-10T10:00:00Z");

describe("the direct messages' views", () => {
  it("show a conversation's row, unread, in both languages", async () => {
    const [english, french] = await Promise.all(
      (["en", "fr"] as const).map(
        async (locale) =>
          await render(
            locale,
            <ul>
              <ConversationRowView
                account={account}
                conversation={conversation}
                current={false}
                href="/w/inbox/messages/x"
                link={RowLink}
              />
            </ul>
          )
      )
    );

    expect(
      missingFrom(english ?? "", ["With Grace Example", "Unread", "bg-brand"])
    ).toStrictEqual([]);
    expect(french).toContain("Grace Example");
  });

  it("show what someone wrote as text, never as markup, without the files", async () => {
    const html = await render(
      "en",
      <ul>
        <DirectMessageView
          conversation={conversation}
          message={{ ...message, files: 2, text: "<b>hi</b>" }}
        />
      </ul>
    );

    expect(
      missingFrom(html, [
        "&lt;b&gt;hi&lt;/b&gt;",
        "Grace Example",
        "2 files, not shown",
      ])
    ).toStrictEqual([]);
  });

  it("name the account's own message as the account", async () => {
    const html = await render(
      "en",
      <ul>
        <DirectMessageView
          conversation={conversation}
          message={{ ...message, fromSocialAccount: true, senderId: null }}
        />
      </ul>
    );

    expect(html).toContain("The account");
  });

  it("sum a conversation up: who, on which account, unread, private, and the quiet ways out", async () => {
    const html = await render(
      "en",
      <ConversationSummaryView
        account={account}
        actions={<button type="button">Mark as read</button>}
        conversation={conversation}
      />
    );

    expect(
      missingFrom(html, [
        "With Grace Example",
        "Unread",
        "@peal@social.example on Mastodon",
        "These messages are private",
        "Mark as read",
      ])
    ).toStrictEqual([]);
  });

  it("hang a message sent from Peal behind a line, with its text, how it ended and quiet answers", async () => {
    const html = await render(
      "en",
      <ul>
        <OutgoingMessageView
          message={{
            authorId: null,
            messageId: MessageId.make("x#1"),
            status: { _tag: "Unconfirmed", at: now, reason: "noResponse" },
            text: "We open at ten.",
            writtenAt: now,
          }}
          actions={
            <ConfirmMessageView disabled={false} onConfirm={constVoid} />
          }
        />
      </ul>
    );

    expect(
      missingFrom(html, [
        "We open at ten.",
        "Message not confirmed yet: check the platform",
        "It went out",
        "It never went out",
      ])
    ).toStrictEqual([]);
  });

  it("say a message is private, and keep the box shut while one is on its way", async () => {
    const html = await render(
      "en",
      <MessageBoxView
        error={null}
        maximum={5000}
        pending
        sending={false}
        text="Hello"
        onChange={constVoid}
        onSend={constVoid}
      />
    );

    expect(
      missingFrom(html, [
        "The message goes to the people in this conversation only",
        "A message to this conversation is on its way.",
      ])
    ).toStrictEqual([]);
    expect(html).toMatch(/<textarea[^>]*disabled/u);
  });

  it("say until when Messenger and Instagram take an answer, and why the box is gone once they do not", async () => {
    const until = at("2026-11-11T07:59:00Z");

    const [open, closed, shut, mastodon] = await Promise.all([
      render(
        "en",
        <ReplyWindowView now={now} window={{ _tag: "Until", at: until }} />
      ),
      render(
        "en",
        <ReplyWindowView
          now={at("2026-11-12T00:00:00Z")}
          window={{ _tag: "Until", at: until }}
        />
      ),
      render("en", <ReplyWindowView now={now} window={{ _tag: "Shut" }} />),
      render("en", <ReplyWindowView now={now} window={{ _tag: "Open" }} />),
    ]);

    expect([
      open.includes("You can answer until Nov 11, 2026, 7:59 AM"),
      closed.includes("this conversation’s time ended Nov 11, 2026, 7:59 AM"),
      shut.includes("Nobody else wrote in this conversation yet"),
      mastodon,
    ]).toStrictEqual([true, true, true, ""]);
  });
});

describe(ChannelMessagesView, () => {
  it("shows an account's messages read or not as a switch named by the account", async () => {
    const html = await render(
      "en",
      <ChannelMessagesView
        account={account}
        disabled={false}
        on
        onSwitch={constVoid}
      />
    );

    expect(html).toContain("@peal@social.example on Mastodon");
    expect(html).toContain('role="switch"');
  });

  it("says a Meta account's messages wait for its review, and an Instagram one's setting", async () => {
    const html = await render(
      "en",
      <ChannelMessagesView
        account={{ ...account, platform: "instagram" }}
        disabled={false}
        on={false}
        onSwitch={constVoid}
      />
    );

    expect(
      missingFrom(html, ["Until Meta reviews Peal’s app", "Connected tools"])
    ).toStrictEqual([]);
  });

  it("asks the account to allow its messages first where the inbox said so", async () => {
    const [bluesky, meta] = await Promise.all([
      render(
        "en",
        <ChannelMessagesView
          account={{ ...account, platform: "bluesky" }}
          disabled={false}
          on={false}
          standing="reconnect"
          onSwitch={constVoid}
        />
      ),
      render(
        "en",
        <ChannelMessagesView
          account={{ ...account, platform: "facebook" }}
          disabled={false}
          on={false}
          standing="reconnect"
          onSwitch={constVoid}
        />
      ),
    ]);

    expect(bluesky).toContain(
      "Bluesky asks the account to allow Peal its direct messages first."
    );
    expect(meta).toContain(
      "Meta asks the account to allow Peal its direct messages first."
    );
    expect(bluesky).not.toContain('role="switch"');
  });

  it("offers no switch where Peal reads none of the account's messages, and says why", async () => {
    const html = await render(
      "en",
      <ChannelMessagesView
        account={{ ...account, login: "unifiedLogin", platform: "instagram" }}
        disabled={false}
        on={false}
        onSwitch={constVoid}
      />
    );

    expect(html).toContain("connected through a business portfolio");
    expect(html).not.toContain('role="switch"');
  });

  it("still lets an account whose messages are read turn them off", async () => {
    const html = await render(
      "en",
      <ChannelMessagesView
        account={account}
        disabled={false}
        on
        standing="unsupported"
        onSwitch={constVoid}
      />
    );

    expect(html).toContain('role="switch"');
  });
});

describe(ApplicationsView, () => {
  it("lists the applications let in, each with its way back, then the form", async () => {
    const [none, some] = await Promise.all([
      render(
        "en",
        <ApplicationsView
          applications={[]}
          disabled={false}
          onAllow={constVoid}
        />
      ),
      render(
        "en",
        <ApplicationsView
          applications={["client-synthetic-1"]}
          disabled={false}
          onAllow={constVoid}
        />
      ),
    ]);

    expect(none).toContain("No application may read them.");
    expect(
      missingFrom(some, ["client-synthetic-1", "Take back", "Client id"])
    ).toStrictEqual([]);
  });
});

describe(unavailableStandingOf, () => {
  it("reads why the inbox could not turn the messages on, and nothing else", () => {
    expect([
      unavailableStandingOf(
        Exit.fail({ _tag: "MessagesUnavailable", standing: "reconnect" })
      ),
      unavailableStandingOf(
        Exit.fail({ _tag: "MessagesUnavailable", standing: "unsupported" })
      ),
      unavailableStandingOf(Exit.fail({ _tag: "PersonRequired" })),
      unavailableStandingOf(Exit.failCause(Cause.die("lost"))),
      unavailableStandingOf(Exit.void),
    ]).toStrictEqual(["reconnect", "unsupported", null, null, null]);
  });
});
