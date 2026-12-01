import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { AsyncResult } from "effect/reactivity";
import { NextIntlClientProvider } from "next-intl";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { renderToStaticMarkup } from "react-dom/server";

import type { ArticleItem } from "#articles/api.ts";
import type { Site } from "#articles/sites.ts";
import type { ArticlesLink } from "#components/articles/articles-list-view.tsx";
import { BlogsListView } from "#components/articles/blogs-list-view.tsx";
import { loadMessages } from "#i18n/messages.ts";

const Anchor: ArticlesLink = ({ children, className, href }) => (
  <a className={className} href={href}>
    {children}
  </a>
);

const wordpress: Site = {
  displayName: null,
  handle: "notes.example",
  id: "sa_synthetic_d1",
  label: "Field notes",
  platform: "wordpress",
  status: "active",
};

const hashnode: Site = {
  ...wordpress,
  handle: "synthetic.hashnode.example",
  id: "sa_synthetic_d2",
  label: null,
  platform: "hashnode",
};

const hrefs = {
  blog: (id: string) => `/north-studio/blogs/${id}`,
  connect: "/north-studio/channels",
};

// A website disconnected since, which only its articles still name.
const gone = "sa_synthetic_d9";

const articleOn = (site: string, id: string): ArticleItem => ({
  articleId: ArticleId.make(id),
  createdAt: DateTime.makeUnsafe("2026-11-13T09:00:00Z"),
  platform: "wordpress",
  scheduledAt: null,
  socialAccountId: SocialAccountId.make(site),
  status: "draft",
  title: "Spring sowing",
  unpublished: false,
  workspaceId: WorkspaceId.make("ws_synthetic"),
});

const none = { items: [] } satisfies { readonly items: readonly ArticleItem[] };

const noArticles = AsyncResult.success(none);

const render = async (
  sites: AsyncResult.AsyncResult<readonly Site[], unknown>,
  articles: AsyncResult.AsyncResult<
    { readonly items: readonly ArticleItem[] },
    unknown
  > = noArticles
) => {
  const messages = await loadMessages("en");

  return {
    html: renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <BlogsListView
          articles={articles}
          hrefs={hrefs}
          link={Anchor}
          onRetry={() => {
            // Nothing to read again in a render.
          }}
          sites={sites}
        />
      </NextIntlClientProvider>
    ),
    t: messages.Articles.blogs,
  };
};

// Blogs: the workspace's websites, each opening its articles.
describe(BlogsListView, () => {
  it("lists each website with its name and handle, opening its blog", async () => {
    const { html, t } = await render(
      AsyncResult.success([wordpress, hashnode])
    );

    expect(
      [
        "Field notes",
        "notes.example",
        "synthetic.hashnode.example",
        `href="${hrefs.blog(wordpress.id)}"`,
        `href="${hrefs.blog(hashnode.id)}"`,
      ].filter((text) => !html.includes(text))
    ).toStrictEqual([]);
    expect(html.match(/<svg/gu)).toHaveLength(2);
    expect(html).not.toContain(t.emptyTitle);
  });

  it("points to Channels when no website is connected", async () => {
    const { html, t } = await render(AsyncResult.success([]));

    expect(html).toContain(t.emptyTitle);
    expect(html).toContain(t.empty);
    expect(html).toContain(`href="${hrefs.connect}"`);
  });

  it("keeps a row for a website disconnected since, while its articles stay", async () => {
    const messages = await loadMessages("en");

    const { html, t } = await render(
      AsyncResult.success([wordpress]),
      AsyncResult.success({
        items: [
          articleOn(gone, "a1"),
          articleOn(gone, "a2"),
          articleOn(wordpress.id, "a3"),
        ],
      })
    );

    expect(html).toContain(`href="${hrefs.blog(gone)}"`);
    expect(html).toContain(messages.Posts.disconnectedChannel);
    expect(html).toContain("2 articles");
    expect(html).toContain(`href="${hrefs.blog(wordpress.id)}"`);
    expect(html).not.toContain(t.emptyTitle);
  });

  it("loads until the websites and the articles are known, never saying there are none", async () => {
    const { html, t } = await render(
      AsyncResult.success([]),
      AsyncResult.initial()
    );

    expect(html).toContain("aria-busy");
    expect(html).not.toContain(t.emptyTitle);
  });

  it("loads until the websites are known, never saying there are none", async () => {
    const { html, t } = await render(AsyncResult.initial());

    expect(html).toContain("aria-busy");
    expect(html).toContain(t.loading);
    expect(html).not.toContain(t.emptyTitle);
  });

  it("says the websites could not be read, with a way to try again", async () => {
    const { html, t } = await render(AsyncResult.fail("unavailable"));

    expect(html).toContain(t.loadFailed);
    expect(html).toContain(t.retry);
    expect(html).not.toContain(t.emptyTitle);
  });
});
