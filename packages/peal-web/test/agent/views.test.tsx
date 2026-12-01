import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { NextIntlClientProvider } from "next-intl";
import type { Locale } from "next-intl";
import { PostId } from "peal-domain-shared/Post.id";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { ApprovalEntry, Timeline } from "#agent/timeline.ts";
import { AgentMarkdown } from "#components/agent/agent-markdown.tsx";
import {
  PanelEmptyView,
  RecentChatsView,
} from "#components/agent/agent-views.tsx";
import {
  ApprovalCardView,
  TimelineView,
} from "#components/agent/chat-views.tsx";
import type { ChatLinks } from "#components/agent/chat-views.tsx";
import type { LinkComponent } from "#components/shell/sidebar-view.tsx";
import { loadMessages } from "#i18n/messages.ts";

const PlainLink: LinkComponent = ({ children, ...props }) => (
  <a data-app-link="" {...props}>
    {children}
  </a>
);

const links: ChatLinks = {
  link: PlainLink,
  post: (postId) => `/synthetic-studio/posts/${postId}`,
};

const render = async (node: ReactNode, locale: Locale = "en") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="Europe/Paris"
    >
      {node}
    </NextIntlClientProvider>
  );

const nothing = () => {
  // Not pressed in a render.
};

const actions = { approve: nothing, decline: nothing };

const at = DateTime.makeUnsafe("2026-11-22T08:51:00Z");

const approval = (fields: Partial<ApprovalEntry>): ApprovalEntry => ({
  approvalId: "a1",
  change: {
    _tag: "SchedulePost",
    at: DateTime.makeUnsafe("2026-11-23T08:00:00Z"),
    postId: PostId.make("post_1"),
  },
  digest: "d1",
  reason: null,
  state: "waiting",
  summary: "Hello from the launch post",
  until: DateTime.makeUnsafe("2026-11-23T07:00:00Z"),
  ...fields,
});

const timeline = (fields: Partial<Timeline>): Timeline => ({
  approvals: [],
  entries: [],
  working: false,
  ...fields,
});

describe(AgentMarkdown, () => {
  it("renders the agent's marks as elements, never its HTML", async () => {
    const html = await render(
      <AgentMarkdown
        link={PlainLink}
        text={
          "**Two** drafts <b>x</b>\n\n- [Open](/s/posts/p1)\n- [Docs](https://docs.example.com)"
        }
      />
    );

    expect([
      html.includes("<strong"),
      html.includes("&lt;b&gt;x&lt;/b&gt;"),
      html.includes('data-app-link="" href="/s/posts/p1"'),
      // An address out of Peal stays its words: no link to follow.
      /docs\.example\.com/u.test(html),
      html.includes("<li>Docs</li>"),
    ]).toStrictEqual([true, true, true, false, true]);
  });
});

describe(TimelineView, () => {
  it("dates the chat, shows the person's message with its skills, and thinks while the agent works", async () => {
    const html = await render(
      <TimelineView
        actions={actions}
        busy={false}
        links={links}
        now={DateTime.makeUnsafe("2026-11-22T12:00:00Z")}
        timeline={timeline({
          entries: [
            {
              _tag: "person",
              at,
              files: 2,
              key: "m1",
              skills: [{ name: "Plan next week", skillId: "s1" }],
              text: "Plan my week",
            },
          ],
          working: true,
        })}
      />
    );

    expect([
      html.includes("Today"),
      html.includes("Plan my week"),
      html.includes('aria-label="Picked skills"'),
      html.includes("2 files attached"),
      html.includes("Thinking…"),
    ]).toStrictEqual([true, true, true, true, true]);
  });

  it("renders the agent's answer as markdown, and says when its answers could not be read", async () => {
    const html = await render(
      <TimelineView
        actions={actions}
        busy={false}
        links={links}
        now={null}
        timeline={timeline({
          entries: [{ _tag: "agent", at, key: "agent:0", text: "**Done**" }],
        })}
        unread
      />,
      "fr"
    );

    expect([
      html.includes(">Done</strong>"),
      html.includes("Impossible de lire les réponses de Peal"),
      html.includes("Réflexion…"),
    ]).toStrictEqual([true, true, false]);
  });
});

describe(ApprovalCardView, () => {
  it("says what the change does, as the server shows it, then Approve and Decline", async () => {
    const html = await render(
      <ApprovalCardView
        actions={actions}
        approval={approval({})}
        busy={false}
        links={links}
      />
    );

    expect([
      html.includes("Schedule this post"),
      html.includes("Hello from the launch post"),
      html.includes("On Nov 23, 2026"),
      html.includes("Answer by"),
      html.includes(">Approve<"),
      html.includes(">Decline<"),
      html.includes('href="/synthetic-studio/posts/post_1"'),
    ]).toStrictEqual([true, true, true, true, true, true, true]);
  });

  it("offers nothing to answer before the change is shown, nor once it ended", async () => {
    const preparing = await render(
      <ApprovalCardView
        actions={actions}
        approval={approval({ digest: null, state: "preparing" })}
        busy={false}
        links={links}
      />
    );

    const refused = await render(
      <ApprovalCardView
        actions={actions}
        approval={approval({
          change: { _tag: "UnschedulePost", postId: PostId.make("post_1") },
          reason: "PostNotFound",
          state: "refused",
        })}
        busy={false}
        links={links}
      />,
      "fr"
    );

    expect([
      preparing.includes("Being prepared"),
      preparing.includes(">Approve<"),
      refused.includes("Déprogrammer cette publication"),
      refused.includes("Approuvé, non fait"),
      refused.includes(">Approuver<"),
    ]).toStrictEqual([true, false, true, true, false]);
  });
});

describe(RecentChatsView, () => {
  it("lists the person's chats, each opening its page, named until the agent names it", async () => {
    const html = await render(
      <RecentChatsView
        chats={[
          {
            conversationId: "c1",
            lastMessageAt: at,
            starred: true,
            title: null,
          },
        ]}
        hrefOf={(id) => `/synthetic-studio/agent/${id}`}
        link={PlainLink}
        now={null}
      />
    );

    expect([
      html.includes('href="/synthetic-studio/agent/c1"'),
      html.includes("New chat"),
      html.includes('aria-label="Favourite"'),
    ]).toStrictEqual([true, true, true]);
  });
});

describe(PanelEmptyView, () => {
  it.each(["en", "fr"] as const)(
    "welcomes the person with the examples (%s)",
    async (locale) => {
      const html = await render(
        <PanelEmptyView disabled={false} onPick={nothing} />,
        locale
      );

      expect(html).toContain(
        locale === "en" ? "Welcome to Peal" : "Bienvenue dans Peal"
      );
    }
  );
});
