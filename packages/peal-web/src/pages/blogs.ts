import { Option, Schema, Stream } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Plus, Trash2 } from "lucide";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { Body } from "peal-domain-blogs/Article/Body";
import type { Content } from "peal-domain-blogs/Article/Content";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import {
  inputClasses,
  labelClasses,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiLinkButton,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { BlogsUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";
import { PealTiptap } from "#ui/widgets.ts";

const websitePlatforms = new Set(["ghost", "shopify", "wordpress", "wordpress_com"]);

// ---------------------------------------------------------------------------
// Blogs Websites List (/blogs)
// ---------------------------------------------------------------------------

const BlogsMsg = UiSchema.TaggedEnum({
  ClickedRetry: {},
});

const retryBlogsRosterCmd = Command.make(
  "Blogs/RetryRoster",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => SocialAccountsUI.Roster.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

export const BlogsPage = Html.component({
  message: BlogsMsg,
  model: Schema.Struct({}),
  name: "BlogsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetry: ($) =>
      $.run(retryBlogsRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const failure = readFailureOf(h.queries.roster);

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 p-6").children(
      Option.match(AsyncResult.value(h.queries.roster), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.roster)
            ? readFailureAlert(h, failure, {
                fallbackKey: "Articles.blogs.loadFailed",
                locale: h.props.locale,
                onRetry: BlogsMsg.ClickedRetry(),
                tr,
                workspaceId: ws,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (snapshot) => {
          const sites = Option.match(snapshot.state, {
            onNone: () => [],
            onSome: (s) =>
              Object.entries(s.accounts)
                .map(([socialAccountId, info]) => ({
                  ...info,
                  socialAccountId,
                }))
                .filter((a) => websitePlatforms.has(a.platform)),
          });

          return h.div.class("flex flex-col gap-4").children(
            AsyncResult.isFailure(h.queries.roster) &&
              readFailureAlert(h, failure, {
                fallbackKey: "Articles.blogs.loadFailed",
                locale: h.props.locale,
                onRetry: BlogsMsg.ClickedRetry(),
                tr,
                workspaceId: ws,
              }),
            sites.length === 0
              ? uiEmptyState(h, {
                  action: uiLinkButton(h, {
                    href: localizePath(`/${ws}/channels/new`, h.props.locale),
                    size: "sm",
                  }).children(tr.t("Articles.blogs.connect")),
                  description: tr.t("Articles.blogs.empty"),
                  title: tr.t("Articles.blogs.emptyTitle"),
                })
              : uiListFrame(
                  h,
                  ...sites.map((site) =>
                    h.div
                      .key(site.socialAccountId)
                      .class(
                        "flex items-center justify-between px-4 py-3 text-sm hover:bg-muted/40",
                      )
                      .children(
                        h.a
                          .attr(
                            "href",
                            localizePath(`/${ws}/blogs/${site.socialAccountId}`, h.props.locale),
                          )
                          .class("inline-flex items-center gap-2 font-medium text-foreground")
                          .children(
                            platformMark(h, site.platform, "size-4 shrink-0"),
                            site.handle ?? site.platform,
                          ),
                        uiBadge(h, site.platform, "secondary"),
                      ),
                  ),
                ),
          );
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Blog Channel Articles List (/blogs/:channelId)
// ---------------------------------------------------------------------------

const BlogChannelMsg = UiSchema.TaggedEnum({
  ClickedLoadMore: {},
  ClickedRetry: {},
});

const retryBlogChannelCmd = Command.make(
  "BlogChannel/Retry",
  { args: Schema.Struct({ channelId: Schema.String }) },
  ({ channelId }) =>
    BlogsUI.List.invalidate({
      input: { socialAccountId: SocialAccountId.make(channelId) },
    }),
);

export const BlogChannelPage = Html.component({
  message: BlogChannelMsg,
  model: Schema.Struct({}),
  name: "BlogChannelPage",
  props: Schema.Struct({
    channelId: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    articles: {
      args: ({ props }) => ({
        input: {
          socialAccountId: SocialAccountId.make(props.channelId),
        },
      }),
      query: BlogsUI.List,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedLoadMore: ($) => $.loadMore("articles"),
    ClickedRetry: ($) =>
      $.run(retryBlogChannelCmd.make({ channelId: $.props.channelId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.articles);

    const newHref = localizePath(
      `/${h.props.workspaceId}/blogs/${h.props.channelId}/new`,
      h.props.locale,
    );

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 p-6").children(
      h.div
        .class("flex justify-end")
        .children(
          uiLinkButton(h, { href: newHref, size: "sm" }).children(
            icon(h, Plus, "size-3.5"),
            tr.t("Articles.list.new"),
          ),
        ),
      Option.match(AsyncResult.value(h.queries.articles), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.articles)
            ? readFailureAlert(h, failure, {
                fallbackKey: "Articles.list.loadFailed",
                locale: h.props.locale,
                onRetry: BlogChannelMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (page) =>
          h.div.class("flex flex-col gap-4").children(
            AsyncResult.isFailure(h.queries.articles) &&
              readFailureAlert(h, failure, {
                fallbackKey: "Articles.list.loadFailed",
                locale: h.props.locale,
                onRetry: BlogChannelMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            page.items.length === 0
              ? uiEmptyState(h, {
                  action: uiLinkButton(h, { href: newHref, size: "sm" }).children(
                    icon(h, Plus, "size-3.5"),
                    tr.t("Articles.list.new"),
                  ),
                  title: tr.t("Articles.list.emptyTitle"),
                })
              : uiListFrame(
                  h,
                  ...page.items.map((article) =>
                    h.div
                      .key(article.articleId)
                      .class(
                        "flex items-center justify-between px-4 py-3 text-sm hover:bg-muted/40",
                      )
                      .children(
                        h.a
                          .attr(
                            "href",
                            localizePath(
                              `/${h.props.workspaceId}/blogs/${h.props.channelId}/${article.articleId}`,
                              h.props.locale,
                            ),
                          )
                          .class("truncate font-medium text-foreground hover:underline")
                          .children(article.title || tr.t("Articles.list.untitled")),
                        uiBadge(h, article.status, "secondary"),
                      ),
                  ),
                ),
            page.more._tag === "Available" &&
              h.div.class("flex justify-center").children(
                uiButton(h, {
                  disabled: h.queries.articles.waiting,
                  onPress: BlogChannelMsg.ClickedLoadMore(),
                  size: "sm",
                  variant: "outline",
                }).children(tr.t("InboxList.showMore")),
              ),
          ),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Article Editor (/blogs/:channelId/new & /blogs/:channelId/:articleId)
// ---------------------------------------------------------------------------

const ArticleAction = Schema.Literals(["create", "delete", "edit"]);

const ArticleCommandError = Schema.Union([
  BlogsUI.CreateArticle.error,
  BlogsUI.EditArticle.error,
  BlogsUI.DeleteArticle.error,
]);

const ArticleMsg = UiSchema.TaggedEnum({
  AllocatedId: { articleId: Schema.String },
  CanonicalizedChannel: { channelId: Schema.String },
  ChangedHtml: { html: Schema.String },
  ChangedTitle: { value: Schema.String },
  ClickedDelete: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedSave: {},
  Deleted: {},
  Failed: { action: ArticleAction, failure: ArticleCommandError },
  Saved: { articleId: Schema.String },
});

const retryArticleDetailsCmd = Command.make(
  "ArticleEditor/RetryDetails",
  { args: Schema.Struct({ articleId: Schema.String }) },
  ({ articleId }) => BlogsUI.Details.invalidate({ key: ArticleId.make(articleId) }),
);

const decodeArticleBody = Schema.decodeUnknownOption(Body);

const emptyBody: Body = { content: [], type: "doc" };

const bodyFromHtml = (html: string): Body => {
  const plain = html
    .replace(/<[^>]+>/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();

  if (plain === "") {
    return emptyBody;
  }

  return Option.getOrElse(
    decodeArticleBody({
      content: [{ content: [{ text: plain, type: "text" }], type: "paragraph" }],
      type: "doc",
    }),
    () => emptyBody,
  );
};

const articleContentOf = (title: string, html: string): Content => ({
  body: bodyFromHtml(html),
  categories: [],
  coverId: null,
  excerpt: null,
  siteStatus: "publish",
  tags: [],
  title: title.trim(),
});

export const ArticleEditorPage = Html.component({
  message: ArticleMsg,
  model: Schema.Struct({
    dirty: Schema.Boolean,
    failure: Schema.NullOr(
      Schema.Struct({
        action: ArticleAction,
        error: ArticleCommandError,
      }),
    ),
    html: Schema.String,
    pendingArticleId: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
    title: Schema.String,
  }),
  name: "ArticleEditorPage",
  props: Schema.Struct({
    articleId: Schema.NullOr(Schema.String),
    channelId: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    details: {
      args: ({ props }) =>
        props.articleId === null ? undefined : { key: ArticleId.make(props.articleId) },
      query: BlogsUI.Details,
    },
  },
}).make({
  init: () => ({
    dirty: false,
    failure: null,
    html: "",
    pendingArticleId: null,
    submitting: false,
    title: "",
  }),
  subscriptions: ({ props, queries }) => {
    if (props.articleId === null) {
      return [];
    }

    const loadedArticle = Option.flatMap(AsyncResult.value(queries.details), (snapshot) =>
      Option.filter(snapshot.state, (s) => s._tag === "Created"),
    );

    if (Option.isNone(loadedArticle) || loadedArticle.value.socialAccountId === props.channelId) {
      return [];
    }

    const ownerChannel = loadedArticle.value.socialAccountId;

    return [
      Subscription.make("article-canonical-channel", `${props.articleId}:${ownerChannel}`, () =>
        Stream.succeed(ArticleMsg.CanonicalizedChannel({ channelId: ownerChannel })),
      ),
    ];
  },
  update: {
    AllocatedId: ($, { articleId }) =>
      $.evolve({ pendingArticleId: articleId }).run(
        BlogsUI.CreateArticle.make({
          input: {
            articleId: ArticleId.make(articleId),
            content: articleContentOf($.model.title, $.model.html),
            socialAccountId: SocialAccountId.make($.props.channelId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ArticleMsg.Failed({ action: "create", failure }),
            onSuccess: () => ArticleMsg.Saved({ articleId }),
          }),
        ),
      ),
    CanonicalizedChannel: ($, { channelId }) => {
      if ($.props.articleId === null) {
        return $.model;
      }

      const target = localizedRouteOf(
        AppRoute.WorkspaceBlogArticle({
          params: {
            articleId: $.props.articleId,
            channelId,
            workspaceId: $.props.workspaceId,
          },
        }),
        $.props.locale,
      );

      return $.run(Router.replace(AppRoute, target).pipe(Command.asNoop));
    },
    ChangedHtml: ($, { html }) => $.evolve({ dirty: true, failure: null, html }),
    ChangedTitle: ($, { value }) => $.evolve({ dirty: true, failure: null, title: value }),
    ClickedDelete: ($) =>
      $.props.articleId === null || $.model.submitting
        ? $.model
        : $.evolve({ failure: null, submitting: true }).run(
            BlogsUI.DeleteArticle.make({
              input: {
                articleId: ArticleId.make($.props.articleId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => ArticleMsg.Failed({ action: "delete", failure }),
                onSuccess: () => ArticleMsg.Deleted(),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.failure === null) {
        return $.model;
      }

      const { action } = $.model.failure;

      if (action === "delete" && $.props.articleId !== null) {
        return $.evolve({ failure: null, submitting: true }).run(
          BlogsUI.DeleteArticle.make({
            commandId,
            input: { articleId: ArticleId.make($.props.articleId) },
          }).pipe(
            Command.match({
              onFailure: (failure) => ArticleMsg.Failed({ action: "delete", failure }),
              onSuccess: () => ArticleMsg.Deleted(),
            }),
          ),
        );
      }

      if (action === "create" && $.model.pendingArticleId !== null) {
        const articleId = $.model.pendingArticleId;

        return $.evolve({ failure: null, submitting: true }).run(
          BlogsUI.CreateArticle.make({
            commandId,
            input: {
              articleId: ArticleId.make(articleId),
              content: articleContentOf($.model.title, $.model.html),
              socialAccountId: SocialAccountId.make($.props.channelId),
              workspaceId: WorkspaceId.make($.props.workspaceId),
            },
          }).pipe(
            Command.match({
              onFailure: (failure) => ArticleMsg.Failed({ action: "create", failure }),
              onSuccess: () => ArticleMsg.Saved({ articleId }),
            }),
          ),
        );
      }

      if (action === "edit" && $.props.articleId !== null) {
        const articleId = $.props.articleId;

        return $.evolve({ failure: null, submitting: true }).run(
          BlogsUI.EditArticle.make({
            commandId,
            input: {
              articleId: ArticleId.make(articleId),
              content: articleContentOf($.model.title, $.model.html),
            },
          }).pipe(
            Command.match({
              onFailure: (failure) => ArticleMsg.Failed({ action: "edit", failure }),
              onSuccess: () => ArticleMsg.Saved({ articleId }),
            }),
          ),
        );
      }

      return $.model;
    },
    ClickedRetryRead: ($) =>
      $.props.articleId === null
        ? $.model
        : $.run(retryArticleDetailsCmd.make({ articleId: $.props.articleId }).pipe(Command.asNoop)),
    ClickedSave: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      if ($.props.articleId === null) {
        return $.evolve({ failure: null, submitting: true }).run(
          AllocateIdCommand.make({ prefix: "art" }).pipe(
            Command.map((articleId) => ArticleMsg.AllocatedId({ articleId })),
          ),
        );
      }

      const articleId = $.props.articleId;

      return $.evolve({ failure: null, submitting: true }).run(
        BlogsUI.EditArticle.make({
          input: {
            articleId: ArticleId.make(articleId),
            content: articleContentOf($.model.title, $.model.html),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ArticleMsg.Failed({ action: "edit", failure }),
            onSuccess: () => ArticleMsg.Saved({ articleId }),
          }),
        ),
      );
    },
    Deleted: ($) =>
      $.evolve({ submitting: false }).run(
        Router.push(
          AppRoute,
          AppRoute.WorkspaceBlogChannel({
            params: {
              channelId: $.props.channelId,
              workspaceId: $.props.workspaceId,
            },
          }),
        ).pipe(Command.asNoop),
      ),
    Failed: ($, { action, failure }) =>
      $.evolve({ failure: { action, error: failure }, submitting: false }),
    Saved: ($, { articleId }) =>
      $.evolve({ pendingArticleId: null, submitting: false }).run(
        ShowToastCommand.make({
          id: `article-saved-${articleId}`,
          title: createTranslator($.props.locale).t("Articles.editor.saved"),
        }).pipe(Command.asNoop),
        Router.push(
          AppRoute,
          AppRoute.WorkspaceBlogArticle({
            params: {
              articleId,
              channelId: $.props.channelId,
              workspaceId: $.props.workspaceId,
            },
          }),
        ).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const readFailure = readFailureOf(h.queries.details);

    const loadedArticle = Option.flatMap(AsyncResult.value(h.queries.details), (snapshot) =>
      Option.filter(snapshot.state, (s) => s._tag === "Created"),
    );

    const displayedTitle =
      model.dirty || Option.isNone(loadedArticle) ? model.title : loadedArticle.value.content.title;

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-6").children(
      h.props.articleId !== null &&
        AsyncResult.isFailure(h.queries.details) &&
        readFailureAlert(h, readFailure, {
          fallbackKey: "Articles.list.loadFailed",
          locale: h.props.locale,
          onRetry: ArticleMsg.ClickedRetryRead(),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      Option.isSome(loadedArticle) &&
        loadedArticle.value.socialAccountId !== h.props.channelId &&
        h.div
          .class(
            "flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground",
          )
          .children(
            h.span.children(loadedArticle.value.socialAccountId),
            uiLinkButton(h, {
              href: localizePath(
                `/${h.props.workspaceId}/blogs/${loadedArticle.value.socialAccountId}/${h.props.articleId ?? ""}`,
                h.props.locale,
              ),
              size: "xs",
              variant: "outline",
            }).children(tr.t("CommandPalette.footer.open")),
          ),
      model.failure !== null &&
        commandFailureAlert(h, model.failure.error, {
          locale: h.props.locale,
          onRetry: (commandId) => ArticleMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      h.div.class("flex flex-col gap-1.5").children(
        h.label
          .attr("for", "article-title")
          .class(labelClasses)
          .children(tr.t("Articles.editor.title")),
        h.input
          .attrs({ id: "article-title", type: "text" })
          .class(inputClasses)
          .value(displayedTitle)
          .on("input", ({ value }) => ArticleMsg.ChangedTitle({ value })),
      ),
      PealTiptap(h)
        .initialHtml(model.html)
        .editable(true)
        .on("content-change", ({ html }) => ArticleMsg.ChangedHtml({ html })),
      h.div.class("flex items-center justify-between gap-2 pt-2").children(
        h.props.articleId !== null &&
          uiButton(h, {
            disabled: model.submitting,
            onPress: ArticleMsg.ClickedDelete(),
            variant: "destructive",
          }).children(icon(h, Trash2, "size-3.5"), tr.t("Articles.editor.delete")),
        uiButton(h, {
          disabled: model.submitting,
          onPress: ArticleMsg.ClickedSave(),
        }).children(tr.t("Articles.editor.save")),
      ),
    );
  },
});
