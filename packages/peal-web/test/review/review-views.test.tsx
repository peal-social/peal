import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { NextIntlClientProvider } from "next-intl";
import { LinkId } from "peal-domain-publishing/Review/Link.id";
import { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ChannelPreviewsView } from "#components/review/channel-previews-view.tsx";
import { CommentThreadsView } from "#components/review/comment-threads-view.tsx";
import {
  LinksListView,
  linkStatusOf,
} from "#components/review/review-links-panel.tsx";
import { loadMessages } from "#i18n/messages.ts";
import type { ShownThread } from "#review/threads.ts";

// What reviews show, rendered to markup: what people typed stays text, and
// every view says what it shows in the reader's language and time zone.

const at = (iso: string) => DateTime.makeUnsafe(iso);

const channelId = "0190f3a0-0000-7000-8000-00000000c001";

const visitor = { _tag: "Visitor" as const, name: "Ada <b>Lovelace</b>" };

const thread = (id: string, more: Partial<ShownThread> = {}): ShownThread => ({
  anchor: null,
  comments: [
    { at: at("2026-11-09T11:00:00Z"), author: visitor, text: "Plain words." },
  ],
  id,
  resolved: false,
  ...more,
});

const render = async (
  locale: "en" | "fr",
  node: ReactNode,
  timeZone = "UTC"
) => {
  const messages = await loadMessages(locale);

  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={messages}
      timeZone={timeZone}
    >
      {node}
    </NextIntlClientProvider>
  );
};

const channelNames = new Map([[channelId, "@studio@social.example.test"]]);

const quoted = thread("a", {
  anchor: {
    selection: { quote: "Friday", start: 30 },
    socialAccountId: SocialAccountId.make(channelId),
  },
});

describe(CommentThreadsView, () => {
  it("renders what people typed as text, never as markup", async () => {
    const html = await render(
      "en",
      <CommentThreadsView
        channelNames={channelNames}
        threads={[
          thread("a", {
            comments: [
              {
                at: at("2026-11-09T11:00:00Z"),
                author: visitor,
                text: '<script>alert("x")</script>\n<img src=x onerror=alert(1)>',
              },
            ],
          }),
        ]}
      />
    );

    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>Lovelace");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).toContain("Ada &lt;b&gt;Lovelace&lt;/b&gt;");
  });

  it("shows answers under the comment that started their thread", async () => {
    const html = await render(
      "en",
      <CommentThreadsView
        channelNames={channelNames}
        threads={[
          thread("a", {
            comments: [
              {
                at: at("2026-11-09T11:00:00Z"),
                author: visitor,
                text: "First.",
              },
              {
                at: at("2026-11-09T12:00:00Z"),
                author: { _tag: "Member", userId: "user-1" },
                text: "An answer.",
              },
            ],
          }),
        ]}
        memberName={(userId) =>
          userId === "user-1" ? "Synthetic Member" : null
        }
      />
    );

    expect(html.indexOf("First.")).toBeLessThan(html.indexOf("An answer."));
    expect(html).toContain("Synthetic Member");
    expect(html).toMatch(/<ul class="[^"]*border-l[^"]*"><li>/u);
  });

  it("names a member it does not know, and a visitor as a reviewer", async () => {
    const html = await render(
      "en",
      <CommentThreadsView
        channelNames={channelNames}
        threads={[
          thread("a", {
            comments: [
              {
                at: at("2026-11-09T11:00:00Z"),
                author: { _tag: "Member" },
                text: "Hi.",
              },
            ],
          }),
        ]}
      />
    );

    expect(html).toContain("A former member");
  });

  it("says what a comment is about", async () => {
    const html = await render(
      "en",
      <CommentThreadsView channelNames={channelNames} threads={[quoted]} />
    );

    expect(html).toContain(
      "About these words, on @studio@social.example.test:"
    );
    expect(html).toContain("Friday</blockquote>");
  });

  it("shows instants in the reader's time zone, and who is a reviewer", async () => {
    const html = await render(
      "en",
      <CommentThreadsView
        channelNames={channelNames}
        threads={[thread("a", { resolved: true })]}
      />,
      "Europe/Paris"
    );

    expect(html).toContain("Nov 9, 2026, 12:00 PM");
    expect(html).toContain("Reviewer");
    expect(html).toContain("Resolved");
  });

  it("says when nobody commented yet", async () => {
    await expect(
      render(
        "fr",
        <CommentThreadsView channelNames={channelNames} threads={[]} />
      )
    ).resolves.toContain("Personne n’a encore commenté.");
  });
});

const previews = (
  <ChannelPreviewsView
    channels={[
      {
        channelId,
        followUps: [
          {
            delaySeconds: 0,
            media: [
              {
                altText: "A synthetic chart",
                kind: "image",
                mediaId: "m4",
                url: "https://media.example.test/m4",
              },
            ],
            text: "And <more> on Friday.",
          },
          { delaySeconds: 300, media: [], text: "See you there." },
        ],
        handle: "@studio@social.example.test",
        options: null,
        platform: "mastodon",
        text: "Launch <day>\nJoin us.",
      },
      {
        channelId: "0190f3a0-0000-7000-8000-00000000c002",
        followUps: [],
        handle: null,
        options: null,
        platform: null,
        text: "",
      },
    ]}
    media={[
      {
        altText: "A red bicycle",
        kind: "image",
        mediaId: "m1",
        url: "https://media.example.test/m1",
      },
      { altText: "", kind: null, mediaId: "m2", url: null },
      {
        altText: "",
        kind: "document",
        mediaId: "m3",
        url: "https://media.example.test/m3",
      },
    ]}
  />
);

// A channel with a file of its own, and one that shows none.
const ownMediaPreview = (
  <ChannelPreviewsView
    channels={[
      {
        channelId,
        followUps: [],
        handle: "@studio@social.example.test",
        media: [
          {
            altText: "Only here",
            kind: "image",
            mediaId: "m9",
            url: "https://media.example.test/m9",
          },
        ],
        options: null,
        platform: "mastodon",
        text: "Launch day.",
      },
      {
        channelId: "0190f3a0-0000-7000-8000-00000000c002",
        followUps: [],
        handle: "@shop@social.example.test",
        media: [],
        options: null,
        platform: "mastodon",
        text: "Launch day.",
      },
    ]}
    media={[]}
  />
);

describe(ChannelPreviewsView, () => {
  it("shows each channel's own text as text, under its name and platform", async () => {
    const html = await render("en", previews);

    expect(html).toContain("@studio@social.example.test");
    expect(html).toContain("Mastodon");
    expect(html).toContain("Launch &lt;day&gt;\nJoin us.");
    expect(html).toContain(`data-review-channel="${channelId}"`);
  });

  it("lets each text take the direction it is written in", async () => {
    const html = await render("en", previews);

    expect(html).toContain('dir="auto"');
    expect(html).toMatch(/<p dir="auto"[^>]*>Launch &lt;day&gt;/u);
    expect(html).toMatch(/<p dir="auto"[^>]*>And &lt;more&gt; on Friday./u);
  });

  it("shows the parts that follow the post on a channel, in order", async () => {
    const html = await render("en", previews);

    expect(html).toContain("Part 2");
    expect(html).toContain("And &lt;more&gt; on Friday.");
    expect(html).toContain("A synthetic chart");
    expect(html).toContain("5 minutes after the part before it");
    expect(html.indexOf("Part 2")).toBeLessThan(html.indexOf("Part 3"));
  });

  it("shows the files a channel shows instead of the post's", async () => {
    const english = await render("en", ownMediaPreview);

    expect(english).toContain(
      'aria-label="Images, videos and documents on @studio@social.example.test"'
    );
    expect(english).toContain("Only here");
    expect(english).toContain("No image, video or document on this channel.");
    await expect(render("fr", ownMediaPreview)).resolves.toContain(
      "Aucune image, vidéo ni aucun document sur ce canal."
    );
  });

  it("names the parts in the reader's language", async () => {
    const french = await render("fr", previews);

    expect(french).toContain("Partie 2");
    expect(french).toContain("5 minutes après la partie précédente");
  });

  it("says when a channel is gone or has no text", async () => {
    const html = await render("en", previews);

    expect(html).toContain("A disconnected channel");
    expect(html).toContain("No text on this channel.");
  });

  it("writes out each file's alt text, and says when it has none", async () => {
    const html = await render("en", previews);

    expect(html).toContain('alt="A red bicycle"');
    expect(html).toContain("Alt text: A red bicycle");
    expect(html).toContain("This file cannot be shown.");
    expect(html).toContain("No alt text.");
  });

  it("links a PDF document, which has no alt text to check", async () => {
    const html = await render("en", previews);

    expect(html).toContain("A PDF document, shown page by page on LinkedIn.");
    expect(html).toMatch(
      /<a href="https:\/\/media\.example\.test\/m3"[^>]*rel="noreferrer noopener"[^>]*>Open the document in a new tab<\/a>/u
    );
    // Two files could have alt text: the image has it, the other is gone.
    expect(html.match(/No alt text\./gu)).toHaveLength(1);

    await expect(render("fr", previews)).resolves.toContain(
      "Ouvrir le document dans un nouvel onglet"
    );
  });

  it("shows the options a post has on a channel, which an approval covers", async () => {
    const html = await render(
      "en",
      <ChannelPreviewsView
        channels={[
          {
            channelId,
            followUps: [],
            handle: "synthetic-pins",
            options: {
              boardId: "549755885175",
              link: "https://shop.example.test/<spring>",
              platform: "pinterest",
              title: "Spring catalogue",
            },
            platform: "pinterest",
            text: "Launch day",
          },
          {
            channelId: "0190f3a0-0000-7000-8000-00000000c002",
            followUps: [],
            handle: "synthetic-videos",
            options: {
              madeForKids: false,
              platform: "youtube",
              privacy: "unlisted",
              tags: ["field notes", "launch"],
              title: "A synthetic launch video",
            },
            platform: "youtube",
            text: "Launch day",
          },
        ]}
        media={[]}
      />
    );

    // What a reviewer approves with the text: where a Pin leads, what a
    // video is called and who sees it, in the composer's own words.
    expect(html).toContain("https://shop.example.test/&lt;spring&gt;");
    expect(html).toContain("Spring catalogue");
    expect(html).toContain("549755885175");
    expect(html).toContain("A synthetic launch video");
    expect(html).toContain("field notes, launch");
  });

  it("names options as the composer does, where it knows their fields", async () => {
    const html = await render(
      "en",
      <ChannelPreviewsView
        channels={[
          {
            channelId,
            followUps: [],
            handle: "synthetic-videos",
            options: {
              madeForKids: false,
              platform: "youtube",
              privacy: "unlisted",
              title: "A synthetic launch video",
            },
            platform: "youtube",
            text: "Launch day",
          },
        ]}
        describe={(platform, name) =>
          platform === "youtube" && name === "privacy"
            ? {
                choice: (value) =>
                  value === "unlisted" ? "Unlisted" : undefined,
                inverted: false,
                label: "Who can watch",
              }
            : undefined
        }
        media={[]}
      />
    );

    expect(html).toContain("Who can watch");
    expect(html).toContain("Unlisted");
    expect(html).toContain("madeForKids");
    expect(html).toContain(">No<");
  });

  it("names every platform a post goes to", async () => {
    const html = await render(
      "en",
      <ChannelPreviewsView
        channels={PlatformName.literals.map((platform, index) => ({
          channelId: `0190f3a0-0000-7000-8000-00000000c1${String(index).padStart(2, "0")}`,
          followUps: [],
          handle: `synthetic-${platform}`,
          options: null,
          platform,
          text: "Launch day",
        }))}
        media={[]}
      />
    );

    for (const name of [
      "Pinterest",
      "Google Business Profile",
      "LinkedIn",
      "YouTube",
      "Snapchat",
    ]) {
      expect(html).toContain(name);
    }

    // No platform falls back to its id.
    expect(html).not.toContain(">googleBusiness<");
    expect(html).not.toContain(">snapchat<");
  });
});

const link = (
  more: Partial<Parameters<typeof linkStatusOf>[0]> = {}
): Parameters<typeof linkStatusOf>[0] => ({
  access: "comment",
  closed: null,
  expiresAt: at("2026-11-20T09:00:00Z"),
  linkId: LinkId.make("a".repeat(64)),
  madeBy: UserId.make("user-1"),
  ...more,
});

describe(LinksListView, () => {
  const now = at("2026-11-10T09:00:00Z");

  it("says where each link stands", () => {
    expect(linkStatusOf(link(), now)).toBe("active");
    expect(
      linkStatusOf(link({ expiresAt: at("2026-11-01T09:00:00Z") }), now)
    ).toBe("expired");
    expect(linkStatusOf(link({ closed: "revoked" }), now)).toBe("revoked");
  });

  it("offers to revoke the working links only", async () => {
    const html = await render(
      "en",
      <LinksListView
        canManage
        links={[link(), link({ closed: "revoked", linkId: link().linkId })]}
        now={now}
        pending={false}
        onRevoke={() => {
          // Nothing is revoked while rendering to markup.
        }}
      />
    );

    expect(html).toContain("Working");
    expect(html).toContain("Revoked");
    expect(html.match(/>Revoke</gu)).toHaveLength(1);
  });

  it("says when the post has no link", async () => {
    await expect(
      render(
        "en",
        <LinksListView
          canManage
          links={[]}
          now={at("2026-11-10T09:00:00Z")}
          pending={false}
          onRevoke={() => {
            // Nothing to revoke.
          }}
        />
      )
    ).resolves.toContain("No link was made for this post.");
  });
});
