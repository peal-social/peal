import { describe, expect, it } from "@effect/vitest";
import { constVoid } from "effect/Function";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ThreadRowView } from "#components/inbox/inbox-rows.tsx";
import type { InboxRowLink } from "#components/inbox/inbox-rows.tsx";
import {
  CollectionNote,
  CommentView,
  PrivateReplyFormView,
  PrivateReplyView,
  ReplyBoxView,
  ReplyView,
  ThreadSummaryView,
} from "#components/inbox/inbox-views.tsx";
import { loadMessages } from "#i18n/messages.ts";
import { privateReplyFit } from "#inbox/private-reply-text.ts";
import { replyFit } from "#inbox/reply-text.ts";

import { account, at, commentOf, replyOf, thread } from "./fixtures.ts";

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

// The texts among `expected` that the markup lacks.
const missingFrom = (html: string, expected: readonly string[]) =>
  expected.filter((text) => !html.includes(text));

const RowLink: InboxRowLink = ({ children, ...props }) => (
  <a {...props}>{children}</a>
);

const link = (href: string, label: string) => <a href={href}>{label}</a>;

const comment = commentOf("2", { text: "When does it open?" });

const when = at("2026-11-10T09:05:00Z");

describe(ThreadRowView, () => {
  it("names a thread's account, what waits, and its latest day, as one link", async () => {
    const html = await render(
      "en",
      <ul>
        <ThreadRowView
          account={account}
          current
          href="/w/inbox/t1?status=waiting"
          link={RowLink}
          thread={thread}
        />
      </ul>
    );

    expect(
      missingFrom(html, [
        'href="/w/inbox/t1?status=waiting"',
        'aria-current="page"',
        "Comments under the post on @peal@social.example on Mastodon",
        "3 waiting of 12",
        "Nov 10",
        "bg-brand",
      ])
    ).toStrictEqual([]);
  });

  it("speaks French, without an account, and marks nothing while nothing waits", async () => {
    const html = await render(
      "fr",
      <ul>
        <ThreadRowView
          account={undefined}
          current={false}
          href="/w/inbox/t"
          link={RowLink}
          thread={{ ...thread, unanswered: 0 }}
        />
      </ul>
    );

    expect(missingFrom(html, ["0 en attente sur 12"])).toStrictEqual([]);
    expect(html).not.toContain("aria-current");
    expect(html).not.toContain("bg-brand");
  });

  it("names an account by the workspace's name with its handle", async () => {
    const html = await render(
      "en",
      <ul>
        <ThreadRowView
          account={{ ...account, label: "Client A" }}
          current={false}
          href="/w/inbox/t"
          link={RowLink}
          thread={thread}
        />
      </ul>
    );

    expect(html).toContain("Client A (@peal@social.example) on Mastodon");
  });
});

describe(ThreadSummaryView, () => {
  it("says where and since when the post is live, what waits, and links the post", async () => {
    const html = await render(
      "en",
      <ThreadSummaryView
        account={account}
        link={link}
        postHref="/w/posts/p1"
        thread={{ ...thread, status: "ended" }}
      />
    );

    expect(
      missingFrom(html, [
        "@peal@social.example on Mastodon",
        "3 waiting of 12",
        "Its comments are no longer read.",
        'href="/w/posts/p1"',
      ])
    ).toStrictEqual([]);
  });
});

describe(CollectionNote, () => {
  it("says what Peal collects, and for how long", async () => {
    await expect(render("en", <CollectionNote />)).resolves.toContain(
      "Peal reads comments on Mastodon and Bluesky, and on Facebook, Instagram, YouTube, and LinkedIn where whoever runs Peal turned them on, for 30 days after a post went live"
    );
  });
});

describe(CommentView, () => {
  it("shows who wrote, when, the state and the way to the platform", async () => {
    const html = await render(
      "en",
      <ul>
        <CommentView comment={comment} />
      </ul>
    );

    expect(
      missingFrom(html, [
        "Ada Example",
        "@ada@social.example",
        "When does it open?",
        ">Waiting<",
        "Written on Nov 10, 2026, 8:30 AM",
        'href="https://social.example/@ada/2"',
        "View the comment on the platform",
      ])
    ).toStrictEqual([]);
    expect(html).toMatch(/<bdi[^>]*>Ada Example<\/bdi>/u);
  });

  it("says a comment set aside needs no answer, and one answered is answered", async () => {
    const archived = await render(
      "en",
      <ul>
        <CommentView comment={{ ...comment, archived: true }} />
      </ul>
    );

    const answered = await render(
      "fr",
      <ul>
        <CommentView comment={{ ...comment, answered: true }} />
      </ul>
    );

    expect(archived).toContain("No answer needed");
    expect(answered).toContain("Répondu");
  });

  it("names someone the platform gives no name, and a LinkedIn member or page", async () => {
    const nameless = { displayName: null, handle: "", platformId: "71" };

    const [someone, member, page] = await Promise.all([
      render(
        "en",
        <ul>
          <CommentView comment={{ ...comment, author: nameless }} />
        </ul>
      ),
      render(
        "en",
        <ul>
          <CommentView
            comment={{
              ...comment,
              author: { ...nameless, platformId: "urn:li:person:1" },
            }}
            platform="linkedin"
          />
        </ul>
      ),
      render(
        "en",
        <ul>
          <CommentView
            comment={{
              ...comment,
              author: { ...nameless, platformId: "urn:li:organization:1" },
            }}
            platform="linkedin"
          />
        </ul>
      ),
    ]);

    expect([
      someone.includes("Someone"),
      member.includes("A LinkedIn member"),
      page.includes("A LinkedIn page"),
    ]).toStrictEqual([true, true, true]);
  });

  it("renders markup and Markdown in a comment as the text it is", async () => {
    const html = await render(
      "en",
      <ul>
        <CommentView
          comment={{
            ...comment,
            author: {
              displayName: "<i>Ada</i>",
              handle: "ada",
              platformId: "1",
            },
            text: "<img src=x onerror=alert(1)> **bold**",
          }}
        />
      </ul>
    );

    expect(html).not.toContain("<img");
    expect(html).not.toContain("<i>Ada");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt; **bold**");
  });

  it("says a comment gone is gone, and one forgotten for its age names its platform, linking neither", async () => {
    const gone = await render(
      "en",
      <ul>
        <CommentView comment={{ ...comment, shown: false, text: "" }} />
      </ul>
    );

    const expired = await render(
      "en",
      <ul>
        <CommentView
          comment={{ ...comment, expired: true, text: "" }}
          platform="youtube"
        />
      </ul>
    );

    expect(gone).toContain("This comment is no longer on the platform");
    expect(gone).not.toContain("View the comment on the platform");
    expect(expired).toContain(
      "No longer kept: YouTube lets Peal keep a comment for a limited time."
    );
  });

  it("nests the replies, the actions and the answers under it", async () => {
    const html = await render(
      "en",
      <ul>
        <CommentView
          comment={comment}
          actions={<button type="button">Act</button>}
          replies={<li>A reply</li>}
        >
          <li>An answer</li>
        </CommentView>
      </ul>
    );

    expect(
      missingFrom(html, [
        "Act",
        'aria-label="Replies sent from Peal"',
        "A reply",
        'aria-label="Answers to this comment"',
        "An answer",
      ])
    ).toStrictEqual([]);
  });
});

describe(ReplyView, () => {
  it("shows a reply on its way as sending, never as sent", async () => {
    const html = await render(
      "en",
      <ul>
        <ReplyView reply={replyOf({ _tag: "Pending", attemptedAt: null })} />
      </ul>
    );

    expect(html).toContain("Sending…");
    expect(html).not.toContain(">Sent<");
  });

  it("links a sent reply to the platform", async () => {
    const html = await render(
      "en",
      <ul>
        <ReplyView
          reply={replyOf({
            _tag: "Sent",
            at: when,
            permalink: "https://social.example/@peal/9",
            platformReplyId: "9",
          })}
        />
      </ul>
    );

    expect(
      missingFrom(html, [
        "Sent",
        'href="https://social.example/@peal/9"',
        "View the reply on the platform",
      ])
    ).toStrictEqual([]);
  });

  it.each([
    ["socialAccountUnavailable", "the channel was disconnected or turned off."],
    ["limitReached", "sent the messages it may send this month."],
    ["stranded", "it could not set out within the hour, and never will."],
  ] as const)("says why a reply failed: %s", async (reason, words) => {
    const html = await render(
      "en",
      <ul>
        <ReplyView reply={replyOf({ _tag: "Failed", at: when, reason })} />
      </ul>
    );

    expect(missingFrom(html, ["Not sent", words])).toStrictEqual([]);
  });

  it("asks to check a reply whose outcome is unknown, with what the reader may do", async () => {
    const html = await render(
      "fr",
      <ul>
        <ReplyView
          reply={replyOf({
            _tag: "Unconfirmed",
            at: when,
            reason: "noResponse",
          })}
          actions={<button type="button">Elle y est</button>}
        />
      </ul>
    );

    expect(
      missingFrom(html, [
        "À vérifier",
        "la requête est partie et aucune réponse n’est venue.",
        "Elle y est",
      ])
    ).toStrictEqual([]);
  });

  it("renders markup in a reply as the text it is", async () => {
    const html = await render(
      "en",
      <ul>
        <ReplyView
          reply={replyOf({ _tag: "Pending", attemptedAt: null }, "<b>hi</b>")}
        />
      </ul>
    );

    expect(html).toContain("&lt;b&gt;hi&lt;/b&gt;");
  });
});

const box = async (
  text: string,
  pending: "sending" | "unconfirmed" | null = null
) =>
  await render(
    "en",
    <ReplyBoxView
      author="@ada@social.example"
      error={<p>Refused here</p>}
      fit={replyFit("mastodon", "ada@social.example", text)}
      pending={pending}
      sending={false}
      text={text}
      onChange={constVoid}
      onSend={constVoid}
    />
  );

describe(ReplyBoxView, () => {
  it("counts the mention with the text on Mastodon, and says so", async () => {
    const html = await box("Thanks");

    expect(
      missingFrom(html, [
        "Reply to @ada@social.example",
        "it will start with @ada@social.example",
        "Refused here",
      ])
    ).toStrictEqual([]);
  });

  it("keeps Send off while there is nothing to send, or the text is too long", async () => {
    const empty = await box("");
    const long = await box("a".repeat(600));

    expect(empty).toMatch(/<button[^>]*type="submit"[^>]*disabled/u);
    expect(long).toContain("too many");
    expect(long).toMatch(/<button[^>]*type="submit"[^>]*disabled/u);
  });

  it("says why another reply must wait", async () => {
    const [sending, unconfirmed] = await Promise.all([
      box("Thanks", "sending"),
      box("Thanks", "unconfirmed"),
    ]);

    expect(sending).toContain("A reply to this comment is on its way.");
    expect(unconfirmed).toContain("may have gone out");
  });
});

describe(PrivateReplyView, () => {
  it("says why one failed, and asks to check one whose outcome is unknown", async () => {
    const failed = await render(
      "en",
      <PrivateReplyView
        reply={replyOf({ _tag: "Failed", at: when, reason: "alreadyAnswered" })}
      />
    );

    const unconfirmed = await render(
      "fr",
      <PrivateReplyView
        reply={replyOf({
          _tag: "Unconfirmed",
          at: when,
          reason: "interrupted",
        })}
        actions={<button type="button">Elle est partie</button>}
      />
    );

    expect(failed).toContain(
      "the platform says the comment had its one private reply already"
    );
    expect(
      missingFrom(unconfirmed, ["À vérifier", "Elle est partie"])
    ).toStrictEqual([]);
  });
});

const form = async (text: string) =>
  await render(
    "en",
    <PrivateReplyFormView
      author="@ada"
      error={null}
      fit={privateReplyFit("instagram", text)}
      sending={false}
      text={text}
      until={at("2026-11-17T08:30:00Z")}
      onCancel={constVoid}
      onChange={constVoid}
      onSend={constVoid}
    />
  );

describe(PrivateReplyFormView, () => {
  it("says it is one message, within seven days, and that saying it is automatic is the member's", async () => {
    const html = await form("Hi");

    expect(
      missingFrom(html, [
        "One private message to @ada",
        "until Nov 17, 2026, 8:30 AM",
        "Peal adds nothing to it.",
      ])
    ).toStrictEqual([]);
  });

  it("counts Instagram in bytes, and keeps Send off once too long", async () => {
    const html = await form("é".repeat(600));

    expect(html).toContain("of 1,000 bytes");
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled/u);
  });
});
