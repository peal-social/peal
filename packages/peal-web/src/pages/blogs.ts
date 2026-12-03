import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Plus, Trash2 } from "lucide";
import { Body } from "peal-domain-blogs/Article/Body";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import {
  inputClasses,
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiLinkButton,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { BlogsUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AppRoute, localizePath } from "#routes.ts";
import { PealTiptap } from "#ui/widgets.ts";

const websitePlatforms = new Set(["ghost", "shopify", "wordpress", "wordpress_com"]);

// ---------------------------------------------------------------------------
// Blogs Websites List (/blogs)
// ---------------------------------------------------------------------------

export const BlogsPage = Html.component({
  message: UiSchema.TaggedEnum({}),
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
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 p-6").children(
      AsyncResult.match(h.queries.roster, {
        onFailure: () =>
          uiAlert(h, {
            description: tr.t("Articles.blogs.loadFailed"),
            variant: "destructive",
          }),
        onInitial: () => uiSkeleton(h, "h-24 w-full"),
        onSuccess: ({ value }) => {
          const sites = Option.match(value.state, {
            onNone: () => [],
            onSome: (s) =>
              Object.entries(s.accounts)
                .map(([socialAccountId, info]) => ({
                  ...info,
                  socialAccountId,
                }))
                .filter((a) => websitePlatforms.has(a.platform)),
          });

          if (sites.length === 0) {
            return uiEmptyState(h, {
              action: uiLinkButton(h, {
                href: localizePath(`/${ws}/channels/new`, h.props.locale),
                size: "sm",
              }).children(tr.t("Articles.blogs.connect")),
              description: tr.t("Articles.blogs.empty"),
              title: tr.t("Articles.blogs.emptyTitle"),
            });
          }

          return uiListFrame(
            h,
            ...sites.map((site) =>
              h.div
                .key(site.socialAccountId)
                .class("flex items-center justify-between px-4 py-3 text-sm hover:bg-muted/40")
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
          );
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Blog Channel Articles List (/blogs/:channelId)
// ---------------------------------------------------------------------------

export const BlogChannelPage = Html.component({
  message: UiSchema.TaggedEnum({}),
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
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);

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
      AsyncResult.match(h.queries.articles, {
        onFailure: () =>
          uiAlert(h, {
            description: tr.t("Articles.list.loadFailed"),
            variant: "destructive",
          }),
        onInitial: () => uiSkeleton(h, "h-24 w-full"),
        onSuccess: ({ value }) => {
          const { items } = value;

          if (items.length === 0) {
            return uiEmptyState(h, {
              action: uiLinkButton(h, { href: newHref, size: "sm" }).children(
                icon(h, Plus, "size-3.5"),
                tr.t("Articles.list.new"),
              ),
              title: tr.t("Articles.list.emptyTitle"),
            });
          }

          return uiListFrame(
            h,
            ...items.map((article) =>
              h.div
                .key(article.articleId)
                .class("flex items-center justify-between px-4 py-3 text-sm hover:bg-muted/40")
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
          );
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Article Editor (/blogs/:channelId/new & /blogs/:channelId/:articleId)
// ---------------------------------------------------------------------------

const ArticleMsg = UiSchema.TaggedEnum({
  ChangedHtml: { html: Schema.String },
  ChangedTitle: { value: Schema.String },
  ClickedDelete: {},
  ClickedSave: {},
  Deleted: {},
  Failed: { message: Schema.String },
  Saved: { articleId: Schema.String },
});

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

const newArticleId = (): string =>
  `art_${globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;

export const ArticleEditorPage = Html.component({
  message: ArticleMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    html: Schema.String,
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
        props.articleId === null ? undefined : { key: props.articleId as never },
      query: BlogsUI.Details,
    },
  },
}).make({
  init: () => ({ error: null, html: "", submitting: false, title: "" }),
  update: {
    ChangedHtml: ($, { html }) => $.evolve({ error: null, html }),
    ChangedTitle: ($, { value }) => $.evolve({ error: null, title: value }),
    ClickedDelete: ($) =>
      $.props.articleId === null
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            BlogsUI.DeleteArticle.make({
              input: {
                articleId: $.props.articleId as never,
                workspaceId: WorkspaceId.make($.props.workspaceId),
              } as never,
            }).pipe(
              Command.match({
                onFailure: (f) => ArticleMsg.Failed({ message: f._tag }),
                onSuccess: () => ArticleMsg.Deleted(),
              }),
            ),
          ),
    ClickedSave: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const id = $.props.articleId ?? newArticleId();

      if ($.props.articleId === null) {
        return $.evolve({ error: null, submitting: true }).run(
          BlogsUI.CreateArticle.make({
            input: {
              articleId: id,
              content: {
                body: bodyFromHtml($.model.html),
                categories: [],
                coverId: null,
                excerpt: null,
                siteStatus: "publish",
                tags: [],
                title: $.model.title.trim(),
              },
              socialAccountId: SocialAccountId.make($.props.channelId),
              workspaceId: WorkspaceId.make($.props.workspaceId),
            } as never,
          }).pipe(
            Command.match({
              onFailure: (f) => ArticleMsg.Failed({ message: f._tag }),
              onSuccess: () => ArticleMsg.Saved({ articleId: id }),
            }),
          ),
        );
      }

      return $.evolve({ error: null, submitting: true }).run(
        BlogsUI.EditArticle.make({
          input: {
            articleId: id,
            content: {
              body: bodyFromHtml($.model.html),
              categories: [],
              coverId: null,
              excerpt: null,
              siteStatus: "publish",
              tags: [],
              title: $.model.title.trim(),
            },
          } as never,
        }).pipe(
          Command.match({
            onFailure: (f) => ArticleMsg.Failed({ message: f._tag }),
            onSuccess: () => ArticleMsg.Saved({ articleId: id }),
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
    Failed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    Saved: ($, { articleId }) =>
      $.evolve({ submitting: false }).run(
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

    if (h.props.articleId !== null && AsyncResult.isSuccess(h.queries.details)) {
      const state = h.queries.details.value.state;

      if (Option.isSome(state) && state.value._tag === "Created") {
        const ownerChannel = state.value.socialAccountId;

        if (ownerChannel !== h.props.channelId && typeof globalThis.window !== "undefined") {
          const target = localizePath(
            `/${h.props.workspaceId}/blogs/${ownerChannel}/${h.props.articleId}`,
            h.props.locale,
          );

          if (globalThis.window.location.pathname !== target) {
            globalThis.window.history.replaceState(null, "", target);
          }
        }
      }
    }

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-6").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      h.div.class("flex flex-col gap-1.5").children(
        h.label
          .attr("for", "article-title")
          .class(labelClasses)
          .children(tr.t("Articles.editor.title")),
        h.input
          .attrs({ id: "article-title", type: "text" })
          .class(inputClasses)
          .value(model.title)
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
