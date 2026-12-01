import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { NextIntlClientProvider } from "next-intl";
import type { Written } from "peal-domain-publishing/Post/PostState";
import { Month } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PostDetailView } from "#components/posts/post-detail.tsx";
import {
  PostItemView,
  PostListEmpty,
} from "#components/publishing/post-list-view.tsx";
import { loadMessages } from "#i18n/messages.ts";
import { postOf } from "#posts/shapes.ts";
import type { SocialChannel } from "#posts/shapes.ts";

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

const at = DateTime.makeUnsafe("2026-12-03T09:00:00Z");

const channels: readonly SocialChannel[] = [
  {
    avatarUrl: null,
    displayName: null,
    handle: "@peal",
    id: "x",
    label: null,
    login: null,
    platform: "x",
    status: "active",
  },
];

const noop = () => {
  // Nothing is asked while rendering to markup.
};

const written = (
  status: Written["status"],
  targets: Written["targets"]
): Written => ({
  _tag: "Created",
  approvedSubject: null,
  authorId: null,
  content: {
    parts: [
      { delaySeconds: 0, media: [], text: "Launch day" },
      { delaySeconds: 60, media: [], text: "More in the thread" },
    ],
  },
  requests: 0,
  revision: 1,
  status,
  targets,
  workspaceId: WorkspaceId.make("ws"),
});

describe("the posts' views", () => {
  it("shows a row's title, time, status and channels", async () => {
    const html = await render(
      "en",
      <PostItemView
        channels={[
          {
            avatarUrl: null,
            displayName: null,
            handle: "@peal",
            id: "x",
            label: null,
            login: null,
            platform: "x",
            status: "active",
          },
        ]}
        post={postOf(
          "p1",
          written(
            {
              _tag: "Scheduled",
              month: Month.make("2026-12"),
              schedule: { at, timeZone: TimeZone.make("UTC") },
              slot: null,
            },
            [
              {
                calls: [],
                dueAt: null,
                liveParts: [],
                round: 1,
                socialAccountId: SocialAccountId.make("x"),
                status: { _tag: "Pending" },
                targetId: PostTargetId.make("t1"),
              },
            ]
          )
        )}
      >
        <span>Launch day</span>
      </PostItemView>
    );

    expect(html).toContain("Launch day");
    expect(html).toContain("Scheduled");
    expect(html).toContain("@peal");
    expect(html).toContain("Dec 3, 2026");
  });

  it("names the tab's empty list", async () => {
    await expect(
      render("en", <PostListEmpty view="drafts" />)
    ).resolves.toContain("No drafts");
    await expect(render("fr", <PostListEmpty />)).resolves.not.toContain(
      "No posts"
    );
  });

  it("says how a post went on each channel, in both languages", async () => {
    const post = written(
      {
        _tag: "Finished",
        finishedAt: at,
        month: Month.make("2026-12"),
        result: "partiallyPublished",
        schedule: { at, timeZone: TimeZone.make("UTC") },
        startedAt: at,
      },
      [
        {
          calls: [],
          dueAt: null,
          liveParts: [],
          round: 2,
          socialAccountId: SocialAccountId.make("x"),
          status: {
            _tag: "Failed",
            code: null,
            failedAt: at,
            reason: "socialAccountDisconnected",
          },
          targetId: PostTargetId.make("t1"),
        },
        {
          calls: [],
          dueAt: null,
          liveParts: [],
          round: 1,
          socialAccountId: SocialAccountId.make("gone"),
          status: {
            _tag: "Published",
            keptPrivate: false,
            permalink: "https://example.com/post/1",
            platformPostId: "1",
            publishedAt: at,
            thumbnailNotSet: false,
          },
          targetId: PostTargetId.make("t2"),
        },
      ]
    );

    const view = (actions?: ReactNode) => (
      <PostDetailView
        {...(actions === undefined
          ? {}
          : { actionsFor: (): ReactNode => actions })}
        attempts={() => []}
        busy={null}
        canAct={false}
        channels={channels}
        post={postOf("p1", post)}
        onRequest={noop}
      />
    );

    const both = await Promise.all(
      (["en", "fr"] as const).map(
        async (locale) => await render(locale, view())
      )
    );

    for (const html of both) {
      expect(html).toContain("Launch day");
      expect(html).toContain("https://example.com/post/1");
      expect(html).toContain("@peal");
    }

    const english = await render(
      "en",
      view(<button type="button">Post again</button>)
    );

    expect(english).toContain("its channel was disconnected");
    expect(english).toContain("Sent 2 times");
    expect(english).toContain("Post again");
  });
});
