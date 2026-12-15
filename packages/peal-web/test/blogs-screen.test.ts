import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import type { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import type { ArticleRow } from "peal-domain-blogs/Article/ArticleIndex";
import type { Body } from "peal-domain-blogs/Article/Body";
import type { Content } from "peal-domain-blogs/Article/Content";
import type { ArticleState, Status } from "peal-domain-blogs/Article/State";
import type { When } from "peal-domain-blogs/Schedule/Schedule";
import { TimeZone } from "peal-domain-blogs/Schedule/TimeZone";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { App } from "../src/App.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import {
  bodyToMarkdown,
  buildArticleContent,
  markdownToBody,
} from "../src/screens/blogs/shared.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import { makeTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const wsId = Schema.decodeSync(WorkspaceId)("ws-blogs");
const studio: Belonging = {
  workspaceId: wsId,
  name: "North Studio",
  slug: Schema.decodeSync(Slug)("studio"),
  role: "owner",
  twoStepRequired: false,
};

const makeSignedInAuthLayer = () =>
  Layer.mergeAll(
    OfflineAuthCommandsLayer,
    OfflineConnectCommandsLayer,
    VerifySessionCommand.toLayer(() =>
      Effect.succeed({
        _tag: "Authenticated" as const,
        user: {
          id: "user-blogs",
          email: "alex@example.com",
          name: "Alex",
          image: null,
          impersonatedBy: null,
        },
      }),
    ),
  );

describe("blogs/shared pure helpers", () => {
  it("round-trips structured Markdown through peal-domain-blogs Body", () => {
    const sample = [
      "## Release notes",
      "Shipping long-form scheduling alongside social posts.",
      "- WordPress sites\n- DEV articles",
      "1. Draft locally\n2. Schedule or publish",
      "> Write once and keep every channel aligned.",
      "---",
      "```\nbun run check\n```",
    ].join("\n\n");

    const body: Body = markdownToBody(sample);
    expect(body.type).toBe("doc");
    expect(body.content.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "bulletList",
      "orderedList",
      "blockquote",
      "horizontalRule",
      "codeBlock",
    ]);

    const serialized = bodyToMarkdown(body);
    expect(serialized).toContain("## Release notes");
    expect(serialized).toContain("- WordPress sites");
    expect(serialized).toContain("1. Draft locally");
    expect(serialized).toContain("> Write once and keep every channel aligned.");
    expect(serialized).toContain("---");
    expect(serialized).toContain("bun run check");
  });

  it("enforces per-platform SiteRules in buildArticleContent", () => {
    const wp = buildArticleContent({
      platform: "wordpress",
      title: "  WordPress launch  ",
      excerpt: "  Summary  ",
      bodyMarkdown: "Hello WordPress",
      tagsRaw: "engineering, release",
      categoriesRaw: "Product, Changelog",
      siteStatus: "future",
    });
    expect(wp.title).toBe("WordPress launch");
    expect(wp.excerpt).toBe("Summary");
    expect(wp.tags).toEqual(["engineering", "release"]);
    expect(wp.categories).toEqual(["Product", "Changelog"]);
    expect(wp.siteStatus).toBe("future");

    const devto = buildArticleContent({
      platform: "devto",
      title: "DEV post",
      excerpt: "",
      bodyMarkdown: "Hello DEV",
      tagsRaw: "a, b, c, d, e",
      categoriesRaw: "Ignored",
      siteStatus: "future",
    });
    expect(devto.categories).toEqual([]);
    expect(devto.tags).toEqual(["a", "b", "c", "d", "e"]);
    expect(devto.siteStatus).toBe("future");

    const hashnode = buildArticleContent({
      platform: "hashnode",
      title: "Hashnode post",
      excerpt: "",
      bodyMarkdown: "Hello Hashnode",
      tagsRaw: "changelog",
      categoriesRaw: "Ignored",
      siteStatus: "future",
    });
    expect(hashnode.categories).toEqual([]);
    expect(hashnode.siteStatus).toBe("publish");
  });
});

describe("BlogsScreen live workflows", () => {
  it.effect(
    "lists articles by status, filters tabs and search, edits and publishes drafts, unschedules, retries failed, updates/unpublishes/deletes published, and creates a new draft",
    () =>
      Effect.gen(function* () {
        const wpSiteId = Schema.decodeSync(SocialAccountId)("sa-wp-01");
        const devSiteId = Schema.decodeSync(SocialAccountId)("sa-dev-02");
        const hashSiteId = Schema.decodeSync(SocialAccountId)("sa-hash-03");

        const draftId = Schema.decodeSync(ArticleId)("art-draft-01");
        const scheduledId = Schema.decodeSync(ArticleId)("art-sched-02");
        const publishedId = Schema.decodeSync(ArticleId)("art-pub-03");
        const failedId = Schema.decodeSync(ArticleId)("art-fail-04");

        const baseTime = DateTime.makeUnsafe("2026-12-10T10:00:00Z");
        const futureTime = DateTime.makeUnsafe("2026-12-20T14:00:00Z");
        const utcZone = TimeZone.make("UTC");

        const makeContent = (
          title: string,
          markdown: string,
          tags: ReadonlyArray<string> = ["release"],
          categories: ReadonlyArray<string> = [],
        ): Content => ({
          title,
          body: markdownToBody(markdown),
          excerpt: `${title} excerpt`,
          coverId: null,
          tags,
          categories,
          siteStatus: "publish",
        });

        const makeWritten = (
          socialAccountId: SocialAccountId,
          platform: "wordpress" | "devto" | "hashnode",
          content: Content,
          status: Status,
        ): ArticleState => ({
          _tag: "Created",
          workspaceId: wsId,
          socialAccountId,
          platform,
          authorId: null,
          content,
          revision: 1,
          round: 1,
          status,
          held: [],
          calls: [],
          toCheck: null,
          change: null,
          changes: 0,
        });

        let rows: Array<ArticleRow> = [
          {
            articleId: draftId,
            workspaceId: wsId,
            socialAccountId: wpSiteId,
            platform: "wordpress",
            title: "Q1 architecture draft",
            status: "draft",
            scheduledAt: null,
            unpublished: false,
            createdAt: baseTime,
          },
          {
            articleId: scheduledId,
            workspaceId: wsId,
            socialAccountId: devSiteId,
            platform: "devto",
            title: "Effect RPC streaming guide",
            status: "scheduled",
            scheduledAt: futureTime,
            unpublished: false,
            createdAt: baseTime,
          },
          {
            articleId: publishedId,
            workspaceId: wsId,
            socialAccountId: wpSiteId,
            platform: "wordpress",
            title: "Winter release notes",
            status: "published",
            scheduledAt: baseTime,
            unpublished: false,
            createdAt: baseTime,
          },
          {
            articleId: failedId,
            workspaceId: wsId,
            socialAccountId: hashSiteId,
            platform: "hashnode",
            title: "Webhook delivery deep dive",
            status: "failed",
            scheduledAt: baseTime,
            unpublished: false,
            createdAt: baseTime,
          },
        ];

        const detailsMap = new Map<string, ArticleState>([
          [
            draftId,
            makeWritten(
              wpSiteId,
              "wordpress",
              makeContent("Q1 architecture draft", "## Intro\n\nInitial draft body.", [
                "architecture",
              ]),
              { _tag: "Draft" },
            ),
          ],
          [
            scheduledId,
            makeWritten(
              devSiteId,
              "devto",
              makeContent("Effect RPC streaming guide", "Scheduled article body.", [
                "effect",
                "typescript",
              ]),
              {
                _tag: "Scheduled",
                schedule: { at: futureTime, timeZone: utcZone },
                sendAt: futureTime,
              },
            ),
          ],
          [
            publishedId,
            makeWritten(
              wpSiteId,
              "wordpress",
              makeContent("Winter release notes", "Published release notes.", ["release"]),
              {
                _tag: "Published",
                schedule: { at: baseTime, timeZone: utcZone },
                platformPostId: "wp-post-99",
                permalink: "https://north.example.com/winter-release-notes",
                publishedAt: baseTime,
                updatedAt: null,
                unpublishedAt: null,
              },
            ),
          ],
          [
            failedId,
            makeWritten(
              hashSiteId,
              "hashnode",
              makeContent("Webhook delivery deep dive", "Retry body.", ["webhooks"]),
              {
                _tag: "Failed",
                schedule: { at: baseTime, timeZone: utcZone },
                failedAt: baseTime,
                reason: "unavailable",
                code: "503",
              },
            ),
          ],
        ]);

        const createdTitles: Array<string> = [];
        const editedTitles: Array<string> = [];
        const scheduledCalls: Array<{ readonly articleId: ArticleId; readonly when: When }> = [];
        const unscheduledIds: Array<ArticleId> = [];
        const retriedIds: Array<ArticleId> = [];
        const updatedLiveTitles: Array<string> = [];
        const unpublishedIds: Array<ArticleId> = [];
        const deletedIds: Array<ArticleId> = [];

        const receipt = (id: string, v = 2) => ({
          commandId: `cmd-${id}-${v}`,
          reply: undefined,
          receipt: { stream: `Article/${id}`, version: v },
          commits: [{ stream: `Article/${id}`, version: v }],
        });

        const domains = makeTestWorkspaceDomainsLayer({
          accessClient: {
            Workspaces: () => Effect.succeed({ workspaces: [studio] }),
            BySlug: () => Effect.succeed(studio),
          },
          socialAccountsClient: {
            Roster: {
              snapshot: () =>
                Effect.succeed({
                  state: {
                    accounts: {
                      [wpSiteId]: {
                        accountId: wpSiteId,
                        platform: "wordpress",
                        label: "North Journal",
                        handle: "north.example.com",
                        status: "active",
                        connectedAt: baseTime,
                        tokenExpiresAt: null,
                        autoRenews: true,
                        scopes: ["write"],
                      },
                      [devSiteId]: {
                        accountId: devSiteId,
                        platform: "devto",
                        label: "DEV Engineering",
                        handle: "northstudio",
                        status: "active",
                        connectedAt: baseTime,
                        tokenExpiresAt: null,
                        autoRenews: false,
                        scopes: ["write"],
                      },
                      [hashSiteId]: {
                        accountId: hashSiteId,
                        platform: "hashnode",
                        label: "Hashnode Changelog",
                        handle: "north-changelog",
                        status: "active",
                        connectedAt: baseTime,
                        tokenExpiresAt: null,
                        autoRenews: false,
                        scopes: ["write"],
                      },
                    },
                  },
                  cursor: 1,
                }),
              watch: () => Stream.never,
            },
          },
          blogsClient: {
            List: () => Effect.succeed({ entries: rows, cursor: null }),
            Details: {
              snapshot: (id: ArticleId) =>
                Effect.succeed({
                  state: detailsMap.get(id) ?? { _tag: "Absent" },
                  cursor: 1,
                }),
              watch: () => Stream.never,
            },
            CreateArticle: (input: {
              readonly articleId: ArticleId;
              readonly socialAccountId: SocialAccountId;
              readonly content: Content;
            }) => {
              createdTitles.push(input.content.title);
              let platform: "wordpress" | "devto" | "hashnode" = "wordpress";
              if (input.socialAccountId === devSiteId) {
                platform = "devto";
              } else if (input.socialAccountId === hashSiteId) {
                platform = "hashnode";
              }
              rows = [
                {
                  articleId: input.articleId,
                  workspaceId: wsId,
                  socialAccountId: input.socialAccountId,
                  platform,
                  title: input.content.title,
                  status: "draft",
                  scheduledAt: null,
                  unpublished: false,
                  createdAt: baseTime,
                },
                ...rows,
              ];
              detailsMap.set(
                input.articleId,
                makeWritten(input.socialAccountId, platform, input.content, { _tag: "Draft" }),
              );
              return Effect.succeed(receipt(input.articleId, 1));
            },
            EditArticle: (input: { readonly articleId: ArticleId; readonly content: Content }) => {
              editedTitles.push(input.content.title);
              const prev = detailsMap.get(input.articleId);
              if (prev !== undefined && prev._tag === "Created") {
                detailsMap.set(input.articleId, {
                  ...prev,
                  content: input.content,
                  revision: prev.revision + 1,
                });
              }
              rows = rows.map((r) =>
                r.articleId === input.articleId ? { ...r, title: input.content.title } : r,
              );
              return Effect.succeed(receipt(input.articleId, 2));
            },
            ScheduleArticle: (input: { readonly articleId: ArticleId; readonly when: When }) => {
              scheduledCalls.push({ articleId: input.articleId, when: input.when });
              rows = rows.map((r) =>
                r.articleId === input.articleId
                  ? { ...r, status: "scheduled" as const, scheduledAt: futureTime }
                  : r,
              );
              return Effect.succeed(receipt(input.articleId, 3));
            },
            UnscheduleArticle: (input: { readonly articleId: ArticleId }) => {
              unscheduledIds.push(input.articleId);
              rows = rows.map((r) =>
                r.articleId === input.articleId
                  ? { ...r, status: "draft" as const, scheduledAt: null }
                  : r,
              );
              return Effect.succeed(receipt(input.articleId, 4));
            },
            RetryArticle: (input: { readonly articleId: ArticleId }) => {
              retriedIds.push(input.articleId);
              return Effect.succeed(receipt(input.articleId, 5));
            },
            UpdateArticle: (input: {
              readonly articleId: ArticleId;
              readonly content: Content;
            }) => {
              updatedLiveTitles.push(input.content.title);
              return Effect.succeed(receipt(input.articleId, 6));
            },
            UnpublishArticle: (input: { readonly articleId: ArticleId }) => {
              unpublishedIds.push(input.articleId);
              return Effect.succeed(receipt(input.articleId, 7));
            },
            DeleteArticle: (input: { readonly articleId: ArticleId }) => {
              deletedIds.push(input.articleId);
              rows = rows.filter((r) => r.articleId !== input.articleId);
              detailsMap.delete(input.articleId);
              return Effect.succeed(receipt(input.articleId, 8));
            },
          },
        });

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // Initial render: heading + 4 articles visible
          yield* play.expect(HtmlLocator.role("heading", { name: "Articles" })).toHaveCount(1);
          yield* play.expect(Locator.text("Q1 architecture draft")).toHaveCount(1);
          yield* play.expect(Locator.text("Effect RPC streaming guide")).toHaveCount(1);
          yield* play.expect(Locator.text("Winter release notes")).toHaveCount(1);
          yield* play.expect(Locator.text("Webhook delivery deep dive")).toHaveCount(1);

          // View tab filtering
          yield* play.click(HtmlLocator.role("button", { name: "Drafts" }));
          yield* play.expect(Locator.text("Q1 architecture draft")).toHaveCount(1);
          yield* play.expect(Locator.text("Winter release notes")).toHaveCount(0);

          yield* play.click(HtmlLocator.role("button", { name: "All" }));
          yield* play.expect(Locator.text("Winter release notes")).toHaveCount(1);

          // Selection checkbox -> SelectionBar
          yield* play.click(HtmlLocator.role("checkbox", { name: /Q1 architecture draft/u }));
          yield* play.expect(Locator.text("1 selected")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Clear selection" }));
          yield* play.expect(Locator.text("1 selected")).toHaveCount(0);

          // Open simplified Details side panel first -> click "Open editor" -> opens fullscreen StudioDocumentShell -> back to list
          yield* play.click(HtmlLocator.role("button", { name: "Details" }));
          yield* play.expect(HtmlLocator.role("button", { name: "Open editor" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Open editor" }));
          yield* play.expect(HtmlLocator.role("button", { name: "Articles" })).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Articles" }));

          // Clicking a draft row directly opens fullscreen StudioDocumentShell -> edit -> Save draft -> Publish now -> back to list
          yield* play.click(HtmlLocator.role("button", { name: /Q1 architecture draft/u }));
          yield* play.type(HtmlLocator.label("Title"), "Q1 architecture v2");
          yield* play.click(HtmlLocator.role("button", { name: "Save draft" }));
          expect(editedTitles).toContain("Q1 architecture v2");

          yield* play.click(HtmlLocator.role("button", { name: "Publish now" }));
          expect(scheduledCalls.some((c) => c.articleId === draftId && c.when._tag === "Now")).toBe(
            true,
          );
          yield* play.click(HtmlLocator.role("button", { name: "Articles" }));

          // Open Scheduled article in fullscreen -> Unschedule -> back
          yield* play.click(HtmlLocator.role("button", { name: /Effect RPC streaming guide/u }));
          yield* play.click(HtmlLocator.role("button", { name: "Unschedule" }));
          expect(unscheduledIds).toEqual([scheduledId]);
          yield* play.click(HtmlLocator.role("button", { name: "Articles" }));

          // Open Failed article -> failure banner visible -> Retry -> back
          yield* play.click(HtmlLocator.role("button", { name: /Webhook delivery deep dive/u }));
          yield* play.expect(Locator.text("Delivery failed: unavailable")).toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Retry" }));
          expect(retriedIds).toEqual([failedId]);
          yield* play.click(HtmlLocator.role("button", { name: "Articles" }));

          // Open Published article -> external link -> Edit live -> Update -> Unpublish -> Delete (returns to list)
          yield* play.click(HtmlLocator.role("button", { name: /Winter release notes/u }));
          yield* play.expect(HtmlLocator.role("link", { name: "Open on site" })).toHaveAttributes({
            href: "https://north.example.com/winter-release-notes",
          });
          yield* play.click(HtmlLocator.role("button", { name: "Edit live article" }));
          yield* play.type(HtmlLocator.label("Title"), "Winter release notes v2");
          yield* play.click(HtmlLocator.role("button", { name: "Update on site" }));
          expect(updatedLiveTitles).toEqual(["Winter release notes v2"]);

          yield* play.click(HtmlLocator.role("button", { name: "Unpublish" }));
          expect(unpublishedIds).toEqual([publishedId]);

          yield* play.click(HtmlLocator.role("button", { name: "Delete" }));
          yield* play.click(HtmlLocator.role("button", { name: "Confirm delete" }));
          expect(deletedIds).toEqual([publishedId]);

          // Create a new article via + New article modal -> switch Delivery to Draft -> Save draft -> opens directly in fullscreen StudioDocumentShell
          yield* play.click(HtmlLocator.role("button", { name: "New article" }));
          yield* play.expect(HtmlLocator.role("heading", { name: "New article" })).toHaveCount(1);
          yield* play.type(HtmlLocator.label("Title"), "Spring launch post");
          yield* play.type(HtmlLocator.label("Body"), "Fresh draft from dialog.");
          yield* play.click(HtmlLocator.role("button", { name: "Site delivery" }));
          yield* play.click(HtmlLocator.role("button", { name: "Draft" }));
          yield* play.click(HtmlLocator.role("button", { name: "Save draft" }));
          expect(createdTitles).toEqual(["Spring launch post"]);
          yield* play.expect(HtmlLocator.role("button", { name: "Articles" })).toHaveCount(1);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/blogs" }),
            makeSignedInAuthLayer(),
            domains,
          ]),
        );
      }),
  );

  it.effect("shows Connect a site empty state when workspace has no blog sites", () =>
    Effect.gen(function* () {
      const domains = makeTestWorkspaceDomainsLayer({
        accessClient: {
          Workspaces: () => Effect.succeed({ workspaces: [studio] }),
          BySlug: () => Effect.succeed(studio),
        },
        blogsClient: {
          List: () => Effect.succeed({ entries: [], cursor: null }),
        },
      });

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
        yield* play.expect(Locator.text("Connect a blog site first")).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("link", { name: "Connect a site" })).toHaveCount(1);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/studio/blogs" }),
          makeSignedInAuthLayer(),
          domains,
        ]),
      );
    }),
  );
});
