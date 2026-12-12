import type { JSONContent } from "@tiptap/core";
import { Array as Arr, DateTime, Exit, Match, Option, Order, Schema, Stream } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Calendar, Plus, RefreshCw, Send, SlidersHorizontal, Trash2, Undo2 } from "lucide";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import { Body } from "peal-domain-blogs/Article/Body";
import type { Block, Inline, ListItem, Mark } from "peal-domain-blogs/Article/Body";
import type { Content } from "peal-domain-blogs/Article/Content";
import type { ArticleState } from "peal-domain-blogs/Article/State";
import { When } from "peal-domain-blogs/Schedule/Schedule";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SitePlatform } from "peal-domain-social-accounts/Platform";
import { platformMark } from "peal-ui/effect/brand-mark";
import { emptyBlogsIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog, uiSelect } from "peal-ui/effect/overlays";
import { IconPopover } from "peal-ui/effect/overlays/icon-popover";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiFilterChip,
  uiInput,
  uiLinkButton,
  uiSearchField,
  uiSkeleton,
  uiTextarea,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import type { StatusTone } from "peal-ui/effect/primitives";
import { uiDataGroupHeader, uiDataList, uiDataRow } from "peal-ui/effect/workspace/data-list";
import {
  PopoverSelect,
  uiActiveFiltersBar,
  uiDisplayPopover,
  uiDisplayRow,
} from "peal-ui/effect/workspace/list-popovers";
import {
  uiViewBar,
  viewBarActionClass,
  viewBarActionLabelClass,
  viewBarSearchClass,
} from "peal-ui/effect/workspace/view-bar";
import { BlogsUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import {
  commandFailureAlert,
  denialKindOf,
  readFailureAlert,
  readFailureOf,
} from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { articleOf } from "#articles/api.ts";
import type { Article } from "#articles/api.ts";
import { articleFailureOf, contentOf, draftOf, nowOf, whenOf } from "#articles/article-draft.ts";
import type { ArticleDraft, ArticleFailure } from "#articles/article-draft.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { isWebAddress } from "#posts/permalink.ts";
import { browserTimeZone } from "#posts/zoned-time.ts";
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";
import { PealTiptap } from "#ui/widgets.ts";

const isSitePlatform = Schema.is(SitePlatform);

// ---------------------------------------------------------------------------
// Blogs Websites List (/blogs)
// ---------------------------------------------------------------------------

const BlogsMsg = UiSchema.TaggedEnum({
  ChangedSearch: { value: Schema.String },
  ClickedRetry: {},
});

const retryBlogsRosterCmd = Command.make(
  "Blogs/RetryRoster",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => SocialAccountsUI.Roster.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

export const BlogsPage = Html.component({
  message: BlogsMsg,
  model: Schema.Struct({
    search: Schema.String,
  }),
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
  init: () => ({ search: "" }),
  update: {
    ChangedSearch: ($, { value }) => $.evolve({ search: value }),
    ClickedRetry: ($) =>
      $.run(retryBlogsRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const failure = readFailureOf(h.queries.roster);
    const connectHref = localizePath(`/${ws}/channels/new`, h.props.locale);
    const normalizedSearch = model.search.trim().toLowerCase();
    const column = "mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 sm:p-6";
    const rosterSnapshot = AsyncResult.value(h.queries.roster);
    const sites = Option.match(rosterSnapshot, {
      onNone: () => [],
      onSome: (snapshot) =>
        Option.match(snapshot.state, {
          onNone: () => [],
          onSome: (s) =>
            Object.entries(s.accounts)
              .map(([socialAccountId, info]) => ({
                ...info,
                socialAccountId,
              }))
              .filter((a) => isSitePlatform(a.platform)),
        }),
    });
    const hasNoSites = Option.isSome(rosterSnapshot) && sites.length === 0;
    const hideViewBarConnect = Option.isNone(rosterSnapshot) || hasNoSites;

    return h.div.class("flex min-h-0 min-w-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: uiSearchField(h, {
          ariaLabel: tr.t("Lists.filter"),
          className: viewBarSearchClass(model.search !== ""),
          clearOnEscape: true,
          name: "blogs-search",
          onUpdate: (value) => BlogsMsg.ChangedSearch({ value }),
          placeholder: tr.t("Lists.filterPlaceholder"),
          value: model.search,
        }),
        right: hideViewBarConnect
          ? undefined
          : uiLinkButton(h, {
              className: viewBarActionClass,
              href: connectHref,
              size: "xs",
              variant: "brand",
            }).children(
              icon(h, Plus, "size-3.5"),
              h.span.class(viewBarActionLabelClass).children(tr.t("Articles.blogs.connect")),
            ),
      }),
      Option.match(rosterSnapshot, {
        onNone: () =>
          AsyncResult.isFailure(h.queries.roster)
            ? h.div.class(column).children(
                readFailureAlert(h, failure, {
                  fallbackKey: "Articles.blogs.loadFailed",
                  locale: h.props.locale,
                  onRetry: BlogsMsg.ClickedRetry(),
                  tr,
                  workspaceId: ws,
                }),
              )
            : h.div.attr("aria-busy", "true").class(column).children(uiSkeleton(h, "h-24 w-full")),
        onSome: () => {
          const visibleSites =
            normalizedSearch === ""
              ? sites
              : sites.filter((site) => {
                  const name = channelTitle(site).toLowerCase();
                  const platformLabel = tr
                    .t("ChannelsPage.platform", { platform: site.platform })
                    .toLowerCase();

                  return (
                    name.includes(normalizedSearch) ||
                    site.handle.toLowerCase().includes(normalizedSearch) ||
                    platformLabel.includes(normalizedSearch)
                  );
                });
          const failureAlert =
            AsyncResult.isFailure(h.queries.roster) &&
            readFailureAlert(h, failure, {
              fallbackKey: "Articles.blogs.loadFailed",
              locale: h.props.locale,
              onRetry: BlogsMsg.ClickedRetry(),
              tr,
              workspaceId: ws,
            });

          // No website at all: the page empty state, centred in the panel
          // (DESIGN.md, Empty states: Page).
          if (sites.length === 0) {
            return h.div.class("flex min-h-0 flex-1 flex-col").children(
              failureAlert !== false && h.div.class(column).children(failureAlert),
              uiEmptyState(h, {
                action: uiLinkButton(h, {
                  href: connectHref,
                  size: "sm",
                  variant: "brand",
                }).children(tr.t("Articles.blogs.connect")),
                description: tr.t("Articles.blogs.empty"),
                illustration: emptyBlogsIllustration(h),
                title: tr.t("Articles.blogs.emptyTitle"),
                variant: "page",
              }),
            );
          }

          if (visibleSites.length === 0) {
            return h.div.class(column).children(
              failureAlert,
              uiEmptyState(h, {
                action: uiButton(h, {
                  onPress: BlogsMsg.ChangedSearch({ value: "" }),
                  variant: "ghost",
                }).children(tr.t("Lists.clear")),
                description: tr.t("Lists.noMatch", { query: model.search.trim() }),
                title: tr.t("ChannelsPage.list.noMatchTitle"),
                variant: "list",
              }),
            );
          }

          return h.div.class("flex min-h-0 flex-1 flex-col overflow-y-auto").children(
            failureAlert !== false && h.div.class("p-4 pb-0").children(failureAlert),
            uiDataList(h, {
              ariaLabel: tr.t("WorkspaceShell.pages.blogs"),
              children: visibleSites.map((site) => {
                const platformLabel = tr.t("ChannelsPage.platform", {
                  platform: site.platform,
                });

                return h.div
                  .key(site.socialAccountId)
                  .attr("role", "listitem")
                  .children(
                    uiDataRow(h, {
                      href: localizePath(`/${ws}/blogs/${site.socialAccountId}`, h.props.locale),
                      leading: platformMark(h, site.platform, "size-4 shrink-0"),
                      rowKey: site.socialAccountId,
                      semantics: "list",
                      title: channelTitle(site),
                      trailing: uiBadge(h, platformLabel, "secondary"),
                    }),
                  );
              }),
              semantics: "list",
            }),
          );
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Blog Channel Articles List (/blogs/:channelId)
// ---------------------------------------------------------------------------

const ArticleStatusTabSchema = Schema.Literals([
  "all",
  "draft",
  "scheduled",
  "published",
  "failed",
]);
const ArticleOrderSchema = Schema.Literals(["newest", "oldest", "title"]);
const ArticleGroupBySchema = Schema.Literals(["none", "status"]);

const articleStatusTone = (status: string): StatusTone => {
  const normalized = status.toLowerCase();

  if (normalized === "failed") {
    return "destructive";
  }

  if (normalized === "published") {
    return "success";
  }

  if (normalized === "scheduled" || normalized === "publishing") {
    return "brand";
  }

  return "neutral";
};

const BlogChannelMsg = UiSchema.TaggedEnum({
  ChangedGroupBy: { groupBy: ArticleGroupBySchema },
  ChangedOrder: { order: ArticleOrderSchema },
  ChangedSearch: { value: Schema.String },
  ChangedStatusTab: { tab: ArticleStatusTabSchema },
  ClearedFilters: {},
  ClickedLoadMore: {},
  ClickedRetry: {},
  ClosedDisplayPopover: {},
  OpenedDisplayPopover: {},
});

const retryBlogChannelCmd = Command.make(
  "BlogChannel/Retry",
  { args: Schema.Struct({ channelId: Schema.String }) },
  ({ channelId }) =>
    BlogsUI.List.invalidate({
      input: { socialAccountId: SocialAccountId.make(channelId) },
    }),
);

const localizedArticleState = (tr: ReturnType<typeof createTranslator>, status: string): string => {
  const normalized = status.charAt(0).toLowerCase() + status.slice(1);
  const key = `Articles.list.state.${normalized}`;

  return tr.has(key) ? tr.t(key) : normalized;
};

/**
 * The blog channel's title in the workspace location header (`Blogs › <site>`):
 * reads the connected website's name from `SocialAccountsUI.Roster` and falls
 * back to `WorkspaceShell.pages.blog` while loading or if unknown.
 */
export const BlogChannelTitle = Html.component({
  message: Schema.Never,
  model: Schema.Null,
  name: "BlogChannelTitle",
  props: Schema.Struct({
    channelId: Schema.String,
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
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const title = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () => tr.t("WorkspaceShell.pages.blog"),
      onSome: (snapshot) =>
        Option.match(snapshot.state, {
          onNone: () => tr.t("WorkspaceShell.pages.blog"),
          onSome: (s) => {
            const site = s.accounts[SocialAccountId.make(h.props.channelId)];

            return site !== undefined ? channelTitle(site) : tr.t("WorkspaceShell.pages.blog");
          },
        }),
    });

    return h.span.attr("data-slot", "blog-channel-title").attr("dir", "auto").children(title);
  },
});

export const BlogChannelPage = Html.component({
  message: BlogChannelMsg,
  model: Schema.Struct({
    displayPopoverOpen: Schema.Boolean,
    groupBy: ArticleGroupBySchema,
    order: ArticleOrderSchema,
    search: Schema.String,
    statusTab: ArticleStatusTabSchema,
  }),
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
  restore: (model) => ({
    ...model,
    displayPopoverOpen: false,
  }),
}).make({
  init: () => ({
    displayPopoverOpen: false,
    groupBy: "none" as const,
    order: "newest" as const,
    search: "",
    statusTab: "all" as const,
  }),
  update: {
    ChangedGroupBy: ($, { groupBy }) => $.evolve({ groupBy }),
    ChangedOrder: ($, { order }) => $.evolve({ order }),
    ChangedSearch: ($, { value }) => $.evolve({ search: value }),
    ChangedStatusTab: ($, { tab }) => $.evolve({ statusTab: tab }),
    ClearedFilters: ($) => $.evolve({ search: "", statusTab: "all" }),
    ClickedLoadMore: ($) => $.loadMore("articles"),
    ClickedRetry: ($) =>
      $.run(retryBlogChannelCmd.make({ channelId: $.props.channelId }).pipe(Command.asNoop)),
    ClosedDisplayPopover: ($) => $.evolve({ displayPopoverOpen: false }),
    OpenedDisplayPopover: ($) => $.evolve({ displayPopoverOpen: true }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.articles);

    const newHref = localizePath(
      `/${h.props.workspaceId}/blogs/${h.props.channelId}/new`,
      h.props.locale,
    );
    const normalizedSearch = model.search.trim().toLowerCase();
    const hasFilter = normalizedSearch !== "" || model.statusTab !== "all";
    const isCustomDisplay = model.order !== "newest" || model.groupBy !== "none";

    return h.div.class("flex min-h-0 min-w-0 flex-1 flex-col").children(
      uiViewBar(h, {
        tabs: uiToggleGroup(h, {
          ariaLabel: tr.t("Posts.List.status"),
          className: "shrink-0",
          items: [
            { label: tr.t("Lists.all"), value: "all" },
            { label: localizedArticleState(tr, "draft"), value: "draft" },
            { label: localizedArticleState(tr, "scheduled"), value: "scheduled" },
            { label: localizedArticleState(tr, "published"), value: "published" },
            { label: localizedArticleState(tr, "failed"), value: "failed" },
          ],
          key: `blog-status-tabs-${h.props.channelId}`,
          onChange: (values) => {
            const picked = values[0];

            return BlogChannelMsg.ChangedStatusTab({
              tab:
                picked === "draft" ||
                picked === "scheduled" ||
                picked === "published" ||
                picked === "failed"
                  ? picked
                  : "all",
            });
          },
          value: [model.statusTab],
          variant: "pill",
        }),
        left: uiSearchField(h, {
          ariaLabel: tr.t("Lists.filter"),
          className: viewBarSearchClass(model.search !== ""),
          clearOnEscape: true,
          name: "blog-posts-search",
          onUpdate: (value) => BlogChannelMsg.ChangedSearch({ value }),
          placeholder: tr.t("Lists.filterPlaceholder"),
          value: model.search,
        }),
        right: [
          IconPopover(h, {
            key: `blog-display-popover-${h.props.channelId}`,
            onEmit: {
              RequestedClose: () => BlogChannelMsg.ClosedDisplayPopover(),
              RequestedOpen: () => BlogChannelMsg.OpenedDisplayPopover(),
            },
            props: {
              align: "end",
              label: tr.t("Lists.display"),
              marked: isCustomDisplay,
              markedLabel: tr.t("Lists.customDisplay"),
              open: model.displayPopoverOpen,
            },
            slots: {
              content: uiDisplayPopover(h, [
                uiDisplayRow(h, {
                  control: PopoverSelect(h, {
                    key: `blog-display-group-${h.props.channelId}`,
                    onEmit: {
                      Picked: ({ value }) =>
                        BlogChannelMsg.ChangedGroupBy({
                          groupBy: value === "status" ? "status" : "none",
                        }),
                    },
                    props: {
                      ariaLabel: tr.t("Lists.grouping"),
                      items: [
                        { label: tr.t("Lists.groupNone"), value: "none" },
                        { label: tr.t("Lists.groupStatus"), value: "status" },
                      ],
                      value: model.groupBy,
                    },
                  }),
                  label: tr.t("Lists.grouping"),
                }),
                uiDisplayRow(h, {
                  control: PopoverSelect(h, {
                    key: `blog-display-order-${h.props.channelId}`,
                    onEmit: {
                      Picked: ({ value }) =>
                        BlogChannelMsg.ChangedOrder({
                          order:
                            value === "oldest" || value === "title" ? value : ("newest" as const),
                        }),
                    },
                    props: {
                      ariaLabel: tr.t("Lists.ordering"),
                      items: [
                        { label: tr.t("Lists.orderNewest"), value: "newest" },
                        { label: tr.t("Lists.orderOldest"), value: "oldest" },
                        { label: tr.t("Lists.orderTitle"), value: "title" },
                      ],
                      value: model.order,
                    },
                  }),
                  label: tr.t("Lists.ordering"),
                }),
              ]),
              icon: icon(h, SlidersHorizontal, "size-3.5"),
            },
          }),
          uiLinkButton(h, {
            className: viewBarActionClass,
            href: newHref,
            size: "xs",
            variant: "brand",
          }).children(
            icon(h, Plus, "size-3.5"),
            h.span.class(viewBarActionLabelClass).children(tr.t("Articles.list.new")),
          ),
        ],
      }),
      hasFilter &&
        uiActiveFiltersBar(h, {
          chips: [
            normalizedSearch !== "" &&
              uiFilterChip(h, {
                label: tr.t("Lists.filter"),
                onRemove: BlogChannelMsg.ChangedSearch({ value: "" }),
                removeAriaLabel: tr.t("Lists.remove", { property: tr.t("Lists.filter") }),
                tone: "brand",
                value: model.search.trim(),
              }),
            model.statusTab !== "all" &&
              uiFilterChip(h, {
                label: tr.t("Posts.List.status"),
                onRemove: BlogChannelMsg.ChangedStatusTab({ tab: "all" }),
                removeAriaLabel: tr.t("Lists.remove", { property: tr.t("Posts.List.status") }),
                tone: articleStatusTone(model.statusTab),
                value: localizedArticleState(tr, model.statusTab),
              }),
          ],
          clearLabel: tr.t("Lists.clear"),
          onClear: BlogChannelMsg.ClearedFilters(),
        }),
      Option.match(AsyncResult.value(h.queries.articles), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.articles)
            ? h.div.class("mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 sm:p-6").children(
                readFailureAlert(h, failure, {
                  fallbackKey: "Articles.list.loadFailed",
                  locale: h.props.locale,
                  onRetry: BlogChannelMsg.ClickedRetry(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              )
            : h.div
                .attr("aria-busy", "true")
                .class("mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 sm:p-6")
                .children(uiSkeleton(h, "h-24 w-full")),
        onSome: (page) => {
          const matched = page.items.filter((article) => {
            const status = article.status.toLowerCase();

            if (model.statusTab !== "all") {
              if (model.statusTab === "scheduled") {
                if (status !== "scheduled" && status !== "publishing") {
                  return false;
                }
              } else if (status !== model.statusTab) {
                return false;
              }
            }

            if (normalizedSearch === "") {
              return true;
            }

            return (
              article.title.toLowerCase().includes(normalizedSearch) ||
              status.includes(normalizedSearch)
            );
          });

          const collator = new Intl.Collator(h.props.locale, { sensitivity: "base" });
          const compareSign = (delta: number): -1 | 0 | 1 => (delta < 0 ? -1 : delta > 0 ? 1 : 0);
          const byTime = Order.combine(
            Order.mapInput(Order.Number, (article: (typeof matched)[number]) =>
              DateTime.toEpochMillis(article.createdAt),
            ),
            Order.mapInput(Order.String, (article: (typeof matched)[number]) => article.articleId),
          );
          const byTitle = Order.combine(
            Order.make((one: (typeof matched)[number], other: (typeof matched)[number]) =>
              compareSign(
                collator.compare(
                  one.title || tr.t("Articles.list.untitled"),
                  other.title || tr.t("Articles.list.untitled"),
                ),
              ),
            ),
            Order.flip(byTime),
          );
          const ordered =
            model.order === "oldest"
              ? Arr.sort(matched, byTime)
              : model.order === "title"
                ? Arr.sort(matched, byTitle)
                : Arr.sort(matched, Order.flip(byTime));

          const renderArticleRow = (article: (typeof ordered)[number]) =>
            h.div
              .key(article.articleId)
              .attr("role", "listitem")
              .children(
                uiDataRow(h, {
                  href: localizePath(
                    `/${h.props.workspaceId}/blogs/${h.props.channelId}/${article.articleId}`,
                    h.props.locale,
                  ),
                  rowKey: article.articleId,
                  semantics: "list",
                  timestamp: tr.dateTime(DateTime.toDateUtc(article.createdAt), {
                    dateStyle: "medium",
                  }),
                  timestampDateTime: DateTime.formatIso(article.createdAt),
                  title: article.title || tr.t("Articles.list.untitled"),
                  tone: articleStatusTone(article.status),
                  trailing: uiBadge(
                    h,
                    localizedArticleState(tr, article.status),
                    article.status === "failed"
                      ? "destructive"
                      : article.status === "published"
                        ? "outline"
                        : "secondary",
                  ),
                }),
              );

          const statusGroups = [
            {
              key: "scheduled",
              rows: ordered.filter(
                (a) =>
                  a.status.toLowerCase() === "scheduled" || a.status.toLowerCase() === "publishing",
              ),
              title: localizedArticleState(tr, "scheduled"),
              tone: "brand" as const,
            },
            {
              key: "draft",
              rows: ordered.filter((a) => a.status.toLowerCase() === "draft"),
              title: localizedArticleState(tr, "draft"),
              tone: "neutral" as const,
            },
            {
              key: "failed",
              rows: ordered.filter((a) => a.status.toLowerCase() === "failed"),
              title: localizedArticleState(tr, "failed"),
              tone: "destructive" as const,
            },
            {
              key: "published",
              rows: ordered.filter((a) => a.status.toLowerCase() === "published"),
              title: localizedArticleState(tr, "published"),
              tone: "success" as const,
            },
          ].filter((group) => group.rows.length > 0);

          const failureAlert =
            AsyncResult.isFailure(h.queries.articles) &&
            readFailureAlert(h, failure, {
              fallbackKey: "Articles.list.loadFailed",
              locale: h.props.locale,
              onRetry: BlogChannelMsg.ClickedRetry(),
              tr,
              workspaceId: h.props.workspaceId,
            });

          if (ordered.length === 0) {
            return h.div.class("mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 sm:p-6").children(
              failureAlert,
              uiEmptyState(h, {
                action: hasFilter
                  ? uiButton(h, {
                      onPress: BlogChannelMsg.ClearedFilters(),
                      variant: "ghost",
                    }).children(tr.t("Lists.clear"))
                  : uiLinkButton(h, {
                      className: "rounded-full",
                      href: newHref,
                      size: "sm",
                      variant: "brand",
                    }).children(icon(h, Plus, "size-3.5"), tr.t("Articles.list.new")),
                ...(hasFilter
                  ? { variant: "list" as const }
                  : { illustration: emptyBlogsIllustration(h) }),
                title: hasFilter
                  ? tr.t("Lists.noMatch", { query: model.search.trim() || model.statusTab })
                  : tr.t("Articles.list.emptyTitle"),
              }),
            );
          }

          return h.div.class("flex min-h-0 flex-1 flex-col overflow-y-auto").children(
            failureAlert !== false && h.div.class("p-4 pb-0").children(failureAlert),
            model.groupBy === "status"
              ? h.div.class("flex flex-col gap-(--workspace-group-gap) py-1.5").children(
                  ...statusGroups.map((group) => {
                    const nameId = h.id(`blog-group-${h.props.channelId}-${group.key}`);

                    return h.div
                      .key(group.key)
                      .attr("data-slot", "data-group")
                      .class("flex flex-col")
                      .children(
                        uiDataGroupHeader(h, {
                          count: group.rows.length,
                          nameId,
                          title: group.title,
                          tone: group.tone,
                        }),
                        h.div
                          .attrs({
                            "aria-labelledby": nameId,
                            "data-slot": "data-list",
                            role: "list",
                          })
                          .class("flex flex-col")
                          .children(...group.rows.map(renderArticleRow)),
                      );
                  }),
                )
              : uiDataList(h, {
                  ariaLabel: tr.t("WorkspaceShell.pages.blogs"),
                  children: ordered.map(renderArticleRow),
                  semantics: "list",
                }),
            page.more._tag === "Available" &&
              h.div.class("flex justify-center p-3").children(
                uiButton(h, {
                  className: "rounded-full",
                  disabled: h.queries.articles.waiting,
                  onPress: BlogChannelMsg.ClickedLoadMore(),
                  size: "xs",
                  variant: "outline",
                }).children(tr.t("InboxList.showMore")),
              ),
          );
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Rich HTML <-> Domain Body converter (zero DOM dependency, works in SSR/Node)
// ---------------------------------------------------------------------------

const decodeArticleBody = Schema.decodeUnknownOption(Body);

const emptyBody: Body = { content: [], type: "doc" };

const htmlEscapes = new Map([
  ['"', "&quot;"],
  ["&", "&amp;"],
  ["'", "&#039;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);

const escapeHtml = (text: string): string =>
  text.replaceAll(/["&'<>]/gu, (character) => htmlEscapes.get(character) ?? character);

const namedHtmlEntities: Readonly<Record<string, string>> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: "\u00a0",
  quot: '"',
};

const decodeHtmlEntities = (raw: string): string =>
  raw.replaceAll(/&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));/gu, (match, dec, hex, named) => {
    if (typeof dec === "string") {
      const code = Number.parseInt(dec, 10);

      return Number.isFinite(code) && code > 0 && code <= 0x10_ff_ff
        ? String.fromCodePoint(code)
        : match;
    }

    if (typeof hex === "string") {
      const code = Number.parseInt(hex, 16);

      return Number.isFinite(code) && code > 0 && code <= 0x10_ff_ff
        ? String.fromCodePoint(code)
        : match;
    }

    if (typeof named === "string") {
      return namedHtmlEntities[named.toLowerCase()] ?? match;
    }

    return match;
  });

const linkAddressRegex = /^(?:https?:\/\/[^\s/?#]+[^\s]*|mailto:[^\s]+)$/iu;

interface HtmlElementNode {
  readonly kind: "element";
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: HtmlAstNode[];
}

interface HtmlTextNode {
  readonly kind: "text";
  readonly value: string;
}

type HtmlAstNode = HtmlElementNode | HtmlTextNode;

const voidHtmlTags = new Set(["br", "hr", "img", "input", "meta", "link"]);

const parseAttributes = (raw: string): Record<string, string> => {
  const attrs: Record<string, string> = {};
  const attrPattern = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu;

  for (const match of raw.matchAll(attrPattern)) {
    const name = match[1]?.toLowerCase();

    if (name !== undefined) {
      const val = match[2] ?? match[3] ?? match[4] ?? "";
      attrs[name] = decodeHtmlEntities(val);
    }
  }

  return attrs;
};

const parseHtmlFragment = (html: string): readonly HtmlAstNode[] => {
  const root: HtmlElementNode = { attrs: {}, children: [], kind: "element", tag: "root" };
  const stack: HtmlElementNode[] = [root];
  const tokenPattern = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*?)(\/?)>|([^<]+)/gu;

  for (const match of html.matchAll(tokenPattern)) {
    const parent = stack.at(-1) ?? root;
    const textChunk = match[5];

    if (textChunk !== undefined) {
      const decoded = decodeHtmlEntities(textChunk);

      if (decoded !== "") {
        parent.children.push({ kind: "text", value: decoded });
      }

      continue;
    }

    const isClosing = match[1] === "/";
    const tag = (match[2] ?? "").toLowerCase();
    const attrRaw = match[3] ?? "";
    const selfClosing = match[4] === "/" || voidHtmlTags.has(tag);

    if (isClosing) {
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i]?.tag === tag) {
          stack.length = i;
          break;
        }
      }

      continue;
    }

    const element: HtmlElementNode = {
      attrs: parseAttributes(attrRaw),
      children: [],
      kind: "element",
      tag,
    };

    parent.children.push(element);

    if (!selfClosing) {
      stack.push(element);
    }
  }

  return root.children;
};

const plainTextOf = (nodes: readonly HtmlAstNode[]): string => {
  let out = "";

  for (const node of nodes) {
    if (node.kind === "text") {
      out += node.value;
    } else if (node.tag === "br") {
      out += "\n";
    } else {
      out += plainTextOf(node.children);
    }
  }

  return out;
};

const dedupeMarks = (marks: readonly Mark[]): readonly Mark[] => {
  const seen = new Set<string>();
  const out: Mark[] = [];

  for (const mark of marks) {
    if (!seen.has(mark.type)) {
      seen.add(mark.type);
      out.push(mark);
    }
  }

  return out;
};

const markForTag = (element: HtmlElementNode): Mark | null => {
  switch (element.tag) {
    case "strong":
    case "b": {
      return { type: "bold" };
    }

    case "em":
    case "i": {
      return { type: "italic" };
    }

    case "s":
    case "del":
    case "strike": {
      return { type: "strike" };
    }

    case "code": {
      return { type: "code" };
    }

    case "a": {
      const href = element.attrs["href"]?.trim() ?? "";

      return href.length > 0 && href.length <= 2048 && linkAddressRegex.test(href)
        ? { attrs: { href }, type: "link" }
        : null;
    }

    default: {
      return null;
    }
  }
};

const collectInlines = (
  nodes: readonly HtmlAstNode[],
  activeMarks: readonly Mark[],
): readonly Inline[] => {
  const inlines: Inline[] = [];

  for (const node of nodes) {
    if (node.kind === "text") {
      if (node.value !== "") {
        const marks = dedupeMarks(activeMarks);

        inlines.push(
          marks.length > 0
            ? { marks: [...marks], text: node.value, type: "text" }
            : { text: node.value, type: "text" },
        );
      }

      continue;
    }

    if (node.tag === "br") {
      inlines.push({ type: "hardBreak" });
      continue;
    }

    const mark = markForTag(node);
    const nextMarks = mark === null ? activeMarks : [...activeMarks, mark];

    inlines.push(...collectInlines(node.children, nextMarks));
  }

  return inlines;
};

const blockTags = new Set([
  "blockquote",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "ol",
  "p",
  "pre",
  "ul",
]);

const headingLevelOf = (tag: string): 2 | 3 | 4 => {
  if (tag === "h3") {
    return 3;
  }

  if (tag === "h4" || tag === "h5" || tag === "h6") {
    return 4;
  }

  return 2;
};

const collectBlocks = (nodes: readonly HtmlAstNode[]): Block[] => {
  const blocks: Block[] = [];
  let pendingInlines: HtmlAstNode[] = [];

  const flushPendingInlines = () => {
    if (pendingInlines.length === 0) {
      return;
    }

    const inlines = collectInlines(pendingInlines, []);
    const hasMeaningful = inlines.some(
      (item) => item.type === "hardBreak" || item.text.trim() !== "",
    );

    if (hasMeaningful) {
      blocks.push({ content: [...inlines], type: "paragraph" });
    }

    pendingInlines = [];
  };

  for (const node of nodes) {
    if (node.kind === "text" || !blockTags.has(node.tag)) {
      pendingInlines.push(node);
      continue;
    }

    flushPendingInlines();

    switch (node.tag) {
      case "p": {
        const inlines = collectInlines(node.children, []);

        blocks.push(
          inlines.length > 0 ? { content: [...inlines], type: "paragraph" } : { type: "paragraph" },
        );
        break;
      }

      case "h1":
      case "h2":
      case "h3":
      case "h4":
      case "h5":
      case "h6": {
        const inlines = collectInlines(node.children, []);
        const level = headingLevelOf(node.tag);

        blocks.push(
          inlines.length > 0
            ? { attrs: { level }, content: [...inlines], type: "heading" }
            : { attrs: { level }, type: "heading" },
        );
        break;
      }

      case "hr": {
        blocks.push({ type: "horizontalRule" });
        break;
      }

      case "pre": {
        const text = plainTextOf(node.children);

        blocks.push(
          text === ""
            ? { type: "codeBlock" }
            : { content: [{ text, type: "text" }], type: "codeBlock" },
        );
        break;
      }

      case "blockquote": {
        const inner = collectBlocks(node.children);

        blocks.push({
          content: inner.length > 0 ? inner : [{ type: "paragraph" }],
          type: "blockquote",
        });
        break;
      }

      case "ul":
      case "ol": {
        const items: ListItem[] = [];

        for (const child of node.children) {
          if (child.kind === "element" && child.tag === "li") {
            const itemBlocks = collectBlocks(child.children);

            items.push({
              content: itemBlocks.length > 0 ? itemBlocks : [{ type: "paragraph" }],
              type: "listItem",
            });
          }
        }

        if (items.length > 0) {
          if (node.tag === "ul") {
            blocks.push({ content: items, type: "bulletList" });
          } else {
            const rawStart = node.attrs["start"];
            const parsedStart = rawStart !== undefined ? Number.parseInt(rawStart, 10) : Number.NaN;
            const validStart =
              Number.isInteger(parsedStart) &&
              parsedStart >= 0 &&
              parsedStart <= 1_000_000 &&
              parsedStart !== 1
                ? parsedStart
                : undefined;

            blocks.push(
              validStart !== undefined
                ? { attrs: { start: validStart }, content: items, type: "orderedList" }
                : { content: items, type: "orderedList" },
            );
          }
        }

        break;
      }

      case "div": {
        blocks.push(...collectBlocks(node.children));
        break;
      }

      default: {
        break;
      }
    }
  }

  flushPendingInlines();

  return blocks;
};

const isEmptyDocBlocks = (blocks: readonly Block[]): boolean =>
  blocks.every(
    (block) =>
      block.type === "paragraph" &&
      (block.content === undefined ||
        block.content.every((inline) => inline.type === "text" && inline.text.trim() === "")),
  );

const bodyFromHtml = (html: string): Body => {
  if (html.trim() === "") {
    return emptyBody;
  }

  const parsedNodes = parseHtmlFragment(html);
  const blocks = collectBlocks(parsedNodes);

  if (isEmptyDocBlocks(blocks)) {
    return emptyBody;
  }

  return Option.getOrElse(decodeArticleBody({ content: blocks, type: "doc" }), () => emptyBody);
};

const markOrder: readonly Mark["type"][] = ["link", "bold", "italic", "strike", "code"];

const wrapMark: (mark: Mark) => (html: string) => string = Match.type<Mark>().pipe(
  Match.discriminatorsExhaustive("type")({
    bold: () => (html: string) => `<strong>${html}</strong>`,
    code: () => (html: string) => `<code>${html}</code>`,
    italic: () => (html: string) => `<em>${html}</em>`,
    link:
      ({ attrs }) =>
      (html: string) =>
        `<a href="${escapeHtml(attrs.href)}">${html}</a>`,
    strike: () => (html: string) => `<s>${html}</s>`,
  }),
);

const inlineToHtml = (node: Inline): string => {
  if (node.type === "hardBreak") {
    return "<br>";
  }

  const marks = (node.marks ?? []).toSorted(
    (left, right) => markOrder.indexOf(right.type) - markOrder.indexOf(left.type),
  );

  let html = escapeHtml(node.text);

  for (const mark of marks) {
    html = wrapMark(mark)(html);
  }

  return html;
};

const inlinesToHtml = (content: readonly Inline[] | undefined): string =>
  (content ?? []).map(inlineToHtml).join("");

const blockToHtml = (block: Block): string => {
  const children = (blocks: readonly Block[]) => blocks.map(blockToHtml).join("");
  const items = (list: readonly ListItem[]) =>
    list.map((item) => `<li>${children(item.content)}</li>`).join("");

  return Match.value(block).pipe(
    Match.discriminatorsExhaustive("type")({
      blockquote: ({ content }) => `<blockquote>${children(content)}</blockquote>`,
      bulletList: ({ content }) => `<ul>${items(content)}</ul>`,
      codeBlock: ({ content }) =>
        `<pre><code>${(content ?? []).map(({ text }) => escapeHtml(text)).join("")}</code></pre>`,
      heading: ({ attrs, content }) =>
        `<h${attrs.level}>${inlinesToHtml(content)}</h${attrs.level}>`,
      horizontalRule: () => "<hr>",
      image: () => "",
      orderedList: ({ attrs, content }) => {
        const start = attrs?.start ?? 1;

        return start === 1
          ? `<ol>${items(content)}</ol>`
          : `<ol start="${start}">${items(content)}</ol>`;
      },
      paragraph: ({ content }) => `<p>${inlinesToHtml(content)}</p>`,
    }),
  );
};

const bodyToHtml = (body: Body): string =>
  body.content
    .map(blockToHtml)
    .filter((html) => html !== "")
    .join("");

// ---------------------------------------------------------------------------
// Article Editor (/blogs/:channelId/new & /blogs/:channelId/:articleId)
// ---------------------------------------------------------------------------

const SiteStatusSchema = Schema.Literals(["draft", "future", "publish"]);

const LocalArticleFailureSchema = Schema.Union([
  Schema.TaggedStruct("error", { key: Schema.String }),
  Schema.TaggedStruct("violations", { violations: Schema.Array(Schema.String) }),
]);

const ArticleAction = Schema.Literals([
  "create",
  "delete",
  "edit",
  "retry",
  "schedule",
  "scheduleNow",
  "unpublish",
  "unschedule",
  "update",
]);

const ArticleCommandError = Schema.Union([
  BlogsUI.CreateArticle.error,
  BlogsUI.EditArticle.error,
  BlogsUI.DeleteArticle.error,
  BlogsUI.ScheduleArticle.error,
  BlogsUI.UnscheduleArticle.error,
  BlogsUI.RetryArticle.error,
  BlogsUI.UpdateArticle.error,
  BlogsUI.UnpublishArticle.error,
]);

const ArticleMsg = UiSchema.TaggedEnum({
  AllocatedId: { articleId: Schema.String },
  CanonicalizedChannel: { channelId: Schema.String },
  ChangedCategories: { value: Schema.String },
  ChangedExcerpt: { value: Schema.String },
  ChangedHtml: { html: Schema.String },
  ChangedScheduledAt: { value: Schema.String },
  ChangedSiteStatus: { value: SiteStatusSchema },
  ChangedTags: { value: Schema.String },
  ChangedTitle: { value: Schema.String },
  ClickedConfirmDelete: {},
  ClickedConfirmUnpublish: {},
  ClickedPublishNow: {},
  ClickedRemoveCover: {},
  ClickedRetryArticle: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedSave: {},
  ClickedSchedule: {},
  ClickedUnschedule: {},
  ClickedUpdateOnSite: {},
  ClosedDeleteDialog: {},
  ClosedSiteStatus: {},
  ClosedUnpublishDialog: {},
  Deleted: {},
  // A schedule's failure keeps the time it sent, for a retry to send again.
  Failed: { action: ArticleAction, failure: ArticleCommandError, when: Schema.optionalKey(When) },
  LifecycleDone: { action: ArticleAction },
  OpenedSiteStatus: {},
  RequestedDelete: {},
  RequestedUnpublish: {},
  Saved: { articleId: Schema.String },
});

const retryArticleDetailsCmd = Command.make(
  "ArticleEditor/RetryDetails",
  { args: Schema.Struct({ articleId: Schema.String }) },
  ({ articleId }) => BlogsUI.Details.invalidate({ key: ArticleId.make(articleId) }),
);

const encodeArticleBody = Schema.encodeOption(Body);

const decodeArticleBlocks = Schema.decodeUnknownOption(
  Schema.Array(Schema.Record(Schema.String, Schema.Json)),
);

const htmlToJsonContent = (html: string): JSONContent => ({
  content: Option.match(
    Option.flatMap(encodeArticleBody(bodyFromHtml(html)), (encoded) =>
      decodeArticleBlocks(encoded.content),
    ),
    {
      onNone: () => [],
      onSome: (blocks) => blocks.map((block) => ({ ...block })),
    },
  ),
  type: "doc",
});

const loadedArticleOf = (
  articleId: string | null,
  details: AsyncResult.AsyncResult<{ readonly state: Option.Option<ArticleState> }, unknown>,
): Option.Option<Article> =>
  articleId === null
    ? Option.none()
    : Option.flatMap(AsyncResult.value(details), (snapshot) =>
        Option.fromNullishOr(articleOf(articleId, Option.getOrNull(snapshot.state))),
      );

interface EditorDraftOverrides {
  readonly categories: string | null;
  readonly coverRemoved: boolean;
  readonly excerpt: string | null;
  readonly html: string | null;
  readonly scheduledAt: string | null;
  readonly siteStatus: typeof SiteStatusSchema.Type | null;
  readonly tags: string | null;
  readonly title: string | null;
}

const currentDraftOf = (
  article: Option.Option<Article>,
  channelId: string,
  timeZone: string,
  overrides: EditorDraftOverrides,
): ArticleDraft => {
  const base = draftOf(Option.getOrUndefined(article), channelId, timeZone);

  return {
    body: overrides.html === null ? base.body : htmlToJsonContent(overrides.html),
    categories: overrides.categories ?? base.categories,
    cover: overrides.coverRemoved ? null : base.cover,
    excerpt: (overrides.excerpt ?? base.excerpt).trim(),
    site: base.site,
    siteStatus: overrides.siteStatus ?? base.siteStatus,
    tags: overrides.tags ?? base.tags,
    time: overrides.scheduledAt ?? base.time,
    title: (overrides.title ?? base.title).trim(),
  };
};

const runScheduleArticleWithWhen = (
  articleId: string,
  when: When,
  action: "schedule" | "scheduleNow",
  commandId?: string,
) =>
  BlogsUI.ScheduleArticle.make({
    commandId,
    input: { articleId: ArticleId.make(articleId), when },
  }).pipe(
    Command.match({
      onFailure: (failure) => ArticleMsg.Failed({ action, failure, when }),
      onSuccess: () => ArticleMsg.LifecycleDone({ action }),
    }),
  );

const runUnscheduleArticle = (articleId: string, commandId?: string) =>
  BlogsUI.UnscheduleArticle.make({
    commandId,
    input: { articleId: ArticleId.make(articleId) },
  }).pipe(
    Command.match({
      onFailure: (failure) => ArticleMsg.Failed({ action: "unschedule", failure }),
      onSuccess: () => ArticleMsg.LifecycleDone({ action: "unschedule" }),
    }),
  );

const runRetryArticle = (articleId: string, commandId?: string) =>
  BlogsUI.RetryArticle.make({
    commandId,
    input: { articleId: ArticleId.make(articleId) },
  }).pipe(
    Command.match({
      onFailure: (failure) => ArticleMsg.Failed({ action: "retry", failure }),
      onSuccess: () => ArticleMsg.LifecycleDone({ action: "retry" }),
    }),
  );

const runUnpublishArticle = (articleId: string, commandId?: string) =>
  BlogsUI.UnpublishArticle.make({
    commandId,
    input: { articleId: ArticleId.make(articleId) },
  }).pipe(
    Command.match({
      onFailure: (failure) => ArticleMsg.Failed({ action: "unpublish", failure }),
      onSuccess: () => ArticleMsg.LifecycleDone({ action: "unpublish" }),
    }),
  );

const runUpdateArticle = (articleId: string, content: Content, commandId?: string) =>
  BlogsUI.UpdateArticle.make({
    commandId,
    input: { articleId: ArticleId.make(articleId), content },
  }).pipe(
    Command.match({
      onFailure: (failure) => ArticleMsg.Failed({ action: "update", failure }),
      onSuccess: () => ArticleMsg.LifecycleDone({ action: "update" }),
    }),
  );

const commandArticleFailureOf = (
  failure: typeof ArticleCommandError.Type,
): Option.Option<ArticleFailure> => {
  if (failure._tag === "Rejected") {
    return Exit.fail(failure.rejection).pipe(articleFailureOf);
  }

  if (failure._tag === "Denied") {
    if (denialKindOf(failure) !== "none") {
      return Option.none();
    }

    return Exit.fail(failure.error).pipe(articleFailureOf);
  }

  return Option.none();
};

const toastKeyForAction = (action: typeof ArticleAction.Type): string => {
  switch (action) {
    case "schedule":
    case "scheduleNow": {
      return "Articles.editor.scheduled";
    }

    case "unschedule": {
      return "Articles.editor.unscheduled";
    }

    case "update": {
      return "Articles.editor.updateRequested";
    }

    case "unpublish": {
      return "Articles.editor.unpublishRequested";
    }

    default: {
      return "Articles.editor.saved";
    }
  }
};

export const ArticleEditorPage = Html.component({
  message: ArticleMsg,
  model: Schema.Struct({
    categories: Schema.NullOr(Schema.String),
    confirmDeleteOpen: Schema.Boolean,
    confirmUnpublishOpen: Schema.Boolean,
    coverRemoved: Schema.Boolean,
    excerpt: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(
      Schema.Struct({
        action: ArticleAction,
        error: ArticleCommandError,
        // The time a schedule sent: its retry sends this one, whatever the
        // field holds since.
        when: Schema.NullOr(When),
      }),
    ),
    html: Schema.NullOr(Schema.String),
    localFailure: Schema.NullOr(LocalArticleFailureSchema),
    pendingArticleId: Schema.NullOr(Schema.String),
    scheduledAt: Schema.NullOr(Schema.String),
    siteStatus: Schema.NullOr(SiteStatusSchema),
    siteStatusOpen: Schema.Boolean,
    submitting: Schema.Boolean,
    tags: Schema.NullOr(Schema.String),
    title: Schema.NullOr(Schema.String),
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
  restore: (model) => ({
    ...model,
    confirmDeleteOpen: false,
    confirmUnpublishOpen: false,
    siteStatusOpen: false,
  }),
}).make({
  init: () => ({
    categories: null,
    confirmDeleteOpen: false,
    confirmUnpublishOpen: false,
    coverRemoved: false,
    excerpt: null,
    failure: null,
    html: null,
    localFailure: null,
    pendingArticleId: null,
    scheduledAt: null,
    siteStatus: null,
    siteStatusOpen: false,
    submitting: false,
    tags: null,
    title: null,
  }),
  subscriptions: ({ props, queries }) => {
    if (props.articleId === null) {
      return [];
    }

    const loadedArticle = loadedArticleOf(props.articleId, queries.details);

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
    AllocatedId: ($, { articleId }) => {
      const draft = currentDraftOf(Option.none(), $.props.channelId, browserTimeZone(), $.model);
      const content = contentOf(draft);

      if (Option.isNone(content)) {
        return $.evolve({
          localFailure: { _tag: "violations", violations: ["bodyInvalid"] },
          pendingArticleId: null,
          submitting: false,
        });
      }

      return $.evolve({ pendingArticleId: articleId }).run(
        BlogsUI.CreateArticle.make({
          input: {
            articleId: ArticleId.make(articleId),
            content: content.value,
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
    },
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
    ChangedCategories: ($, { value }) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ categories: value, failure: null, localFailure: null }),
    ChangedExcerpt: ($, { value }) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ excerpt: value, failure: null, localFailure: null }),
    ChangedHtml: ($, { html }) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ failure: null, html, localFailure: null }),
    // An unknown outcome stays: its retry sends the time it sent, under its
    // command id, whatever the field holds now.
    ChangedScheduledAt: ($, { value }) =>
      $.evolve({
        failure: $.model.failure?.error._tag === "Unknown" ? $.model.failure : null,
        localFailure: null,
        scheduledAt: value,
      }),
    ChangedSiteStatus: ($, { value }) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.evolve({ siteStatusOpen: false })
        : $.evolve({ failure: null, localFailure: null, siteStatus: value, siteStatusOpen: false }),
    ChangedTags: ($, { value }) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ failure: null, localFailure: null, tags: value }),
    ChangedTitle: ($, { value }) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ failure: null, localFailure: null, title: value }),
    ClickedConfirmDelete: ($) =>
      $.props.articleId === null || $.model.submitting
        ? $.evolve({ confirmDeleteOpen: false })
        : $.evolve({
            confirmDeleteOpen: false,
            failure: null,
            localFailure: null,
            submitting: true,
          }).run(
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
    ClickedConfirmUnpublish: ($) =>
      $.props.articleId === null || $.model.submitting
        ? $.evolve({ confirmUnpublishOpen: false })
        : $.evolve({
            confirmUnpublishOpen: false,
            failure: null,
            localFailure: null,
            submitting: true,
          }).run(runUnpublishArticle($.props.articleId)),
    ClickedPublishNow: ($) => {
      if ($.props.articleId === null || $.model.submitting) {
        return $.model;
      }

      const when = nowOf(browserTimeZone());

      if (Option.isNone(when)) {
        return $.evolve({ localFailure: { _tag: "error", key: "InvalidTimeZone" } });
      }

      return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
        runScheduleArticleWithWhen($.props.articleId, when.value, "scheduleNow"),
      );
    },
    ClickedRemoveCover: ($) =>
      $.props.articleId !== null &&
      Option.isNone(loadedArticleOf($.props.articleId, $.queries.details))
        ? $.model
        : $.evolve({ coverRemoved: true, failure: null, localFailure: null }),
    ClickedRetryArticle: ($) =>
      $.props.articleId === null || $.model.submitting
        ? $.model
        : $.evolve({ failure: null, localFailure: null, submitting: true }).run(
            runRetryArticle($.props.articleId),
          ),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.failure === null) {
        return $.model;
      }

      const { action } = $.model.failure;
      const zone = browserTimeZone();

      if (action === "delete" && $.props.articleId !== null) {
        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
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
        const draft = currentDraftOf(Option.none(), $.props.channelId, zone, $.model);
        const content = contentOf(draft);

        if (Option.isNone(content)) {
          return $.evolve({ localFailure: { _tag: "violations", violations: ["bodyInvalid"] } });
        }

        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          BlogsUI.CreateArticle.make({
            commandId,
            input: {
              articleId: ArticleId.make(articleId),
              content: content.value,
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
        const loadedArticle = loadedArticleOf($.props.articleId, $.queries.details);

        if (Option.isNone(loadedArticle)) {
          return $.model;
        }

        const content = contentOf(currentDraftOf(loadedArticle, $.props.channelId, zone, $.model));

        if (Option.isNone(content)) {
          return $.evolve({ localFailure: { _tag: "violations", violations: ["bodyInvalid"] } });
        }

        const articleId = $.props.articleId;

        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          BlogsUI.EditArticle.make({
            commandId,
            input: {
              articleId: ArticleId.make(articleId),
              content: content.value,
            },
          }).pipe(
            Command.match({
              onFailure: (failure) => ArticleMsg.Failed({ action: "edit", failure }),
              onSuccess: () => ArticleMsg.Saved({ articleId }),
            }),
          ),
        );
      }

      if ($.props.articleId === null) {
        return $.model;
      }

      if (action === "schedule" || action === "scheduleNow") {
        // The same time under the same command id: the model answers the
        // first call, never a second schedule.
        const { when } = $.model.failure;

        if (when === null) {
          return $.evolve({ localFailure: { _tag: "error", key: "InvalidTime" } });
        }

        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          runScheduleArticleWithWhen($.props.articleId, when, action, commandId),
        );
      }

      if (action === "unschedule") {
        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          runUnscheduleArticle($.props.articleId, commandId),
        );
      }

      if (action === "retry") {
        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          runRetryArticle($.props.articleId, commandId),
        );
      }

      if (action === "unpublish") {
        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          runUnpublishArticle($.props.articleId, commandId),
        );
      }

      if (action === "update") {
        const loadedArticle = loadedArticleOf($.props.articleId, $.queries.details);

        if (Option.isNone(loadedArticle)) {
          return $.model;
        }

        const content = contentOf(currentDraftOf(loadedArticle, $.props.channelId, zone, $.model));

        if (Option.isNone(content)) {
          return $.evolve({ localFailure: { _tag: "violations", violations: ["bodyInvalid"] } });
        }

        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          runUpdateArticle($.props.articleId, content.value, commandId),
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

      const zone = browserTimeZone();

      if ($.props.articleId === null) {
        const content = contentOf(currentDraftOf(Option.none(), $.props.channelId, zone, $.model));

        if (Option.isNone(content)) {
          return $.evolve({ localFailure: { _tag: "violations", violations: ["bodyInvalid"] } });
        }

        return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
          AllocateIdCommand.make({ prefix: "art" }).pipe(
            Command.map((articleId) => ArticleMsg.AllocatedId({ articleId })),
          ),
        );
      }

      const loadedArticle = loadedArticleOf($.props.articleId, $.queries.details);

      if (Option.isNone(loadedArticle)) {
        return $.model;
      }

      const content = contentOf(currentDraftOf(loadedArticle, $.props.channelId, zone, $.model));

      if (Option.isNone(content)) {
        return $.evolve({ localFailure: { _tag: "violations", violations: ["bodyInvalid"] } });
      }

      const articleId = $.props.articleId;

      return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
        BlogsUI.EditArticle.make({
          input: {
            articleId: ArticleId.make(articleId),
            content: content.value,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ArticleMsg.Failed({ action: "edit", failure }),
            onSuccess: () => ArticleMsg.Saved({ articleId }),
          }),
        ),
      );
    },
    ClickedSchedule: ($) => {
      if ($.props.articleId === null || $.model.submitting) {
        return $.model;
      }

      const zone = browserTimeZone();
      const loadedArticle = loadedArticleOf($.props.articleId, $.queries.details);
      const draft = currentDraftOf(loadedArticle, $.props.channelId, zone, $.model);
      const when = whenOf(draft, zone);

      if (Option.isNone(nowOf(zone))) {
        return $.evolve({ localFailure: { _tag: "error", key: "InvalidTimeZone" } });
      }

      // A time it cannot read is refused here, before anything is sent: it
      // never turns into sending now.
      if (Option.isNone(when)) {
        return $.evolve({ localFailure: { _tag: "error", key: "InvalidTime" } });
      }

      return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
        runScheduleArticleWithWhen($.props.articleId, when.value, "schedule"),
      );
    },
    ClickedUnschedule: ($) =>
      $.props.articleId === null || $.model.submitting
        ? $.model
        : $.evolve({ failure: null, localFailure: null, submitting: true }).run(
            runUnscheduleArticle($.props.articleId),
          ),
    ClickedUpdateOnSite: ($) => {
      if ($.props.articleId === null || $.model.submitting) {
        return $.model;
      }

      const loadedArticle = loadedArticleOf($.props.articleId, $.queries.details);

      if (Option.isNone(loadedArticle)) {
        return $.model;
      }

      const content = contentOf(
        currentDraftOf(loadedArticle, $.props.channelId, browserTimeZone(), $.model),
      );

      if (Option.isNone(content)) {
        return $.evolve({ localFailure: { _tag: "violations", violations: ["bodyInvalid"] } });
      }

      return $.evolve({ failure: null, localFailure: null, submitting: true }).run(
        runUpdateArticle($.props.articleId, content.value),
      );
    },
    ClosedDeleteDialog: ($) => $.evolve({ confirmDeleteOpen: false }),
    ClosedSiteStatus: ($) => $.evolve({ siteStatusOpen: false }),
    ClosedUnpublishDialog: ($) => $.evolve({ confirmUnpublishOpen: false }),
    Deleted: ($) =>
      $.evolve({ submitting: false }).run(
        ShowToastCommand.make({
          id: `article-deleted-${$.props.articleId ?? "new"}`,
          title: createTranslator($.props.locale).t("Articles.editor.deleted"),
        }).pipe(Command.asNoop),
        Router.push(
          AppRoute,
          localizedRouteOf(
            AppRoute.WorkspaceBlogChannel({
              params: {
                channelId: $.props.channelId,
                workspaceId: $.props.workspaceId,
              },
            }),
            $.props.locale,
          ),
        ).pipe(Command.asNoop),
      ),
    Failed: ($, { action, failure, when }) => {
      if (failure._tag === "TimedOut") {
        return $.evolve({ failure: null, localFailure: null, submitting: false }).run(
          ShowToastCommand.make({
            id: `article-committed-${action}`,
            title: createTranslator($.props.locale).t(toastKeyForAction(action)),
          }).pipe(Command.asNoop),
        );
      }

      return $.evolve({
        failure: { action, error: failure, when: when ?? null },
        localFailure: null,
        submitting: false,
      });
    },
    LifecycleDone: ($, { action }) =>
      $.evolve({ failure: null, localFailure: null, submitting: false }).run(
        ShowToastCommand.make({
          id: `article-${action}-${$.props.articleId ?? "new"}`,
          title: createTranslator($.props.locale).t(toastKeyForAction(action)),
        }).pipe(Command.asNoop),
      ),
    OpenedSiteStatus: ($) => $.evolve({ siteStatusOpen: true }),
    RequestedDelete: ($) => $.evolve({ confirmDeleteOpen: true }),
    RequestedUnpublish: ($) => $.evolve({ confirmUnpublishOpen: true }),
    Saved: ($, { articleId }) =>
      $.evolve({ pendingArticleId: null, submitting: false }).run(
        ShowToastCommand.make({
          id: `article-saved-${articleId}`,
          title: createTranslator($.props.locale).t("Articles.editor.saved"),
        }).pipe(Command.asNoop),
        Router.push(
          AppRoute,
          localizedRouteOf(
            AppRoute.WorkspaceBlogArticle({
              params: {
                articleId,
                channelId: $.props.channelId,
                workspaceId: $.props.workspaceId,
              },
            }),
            $.props.locale,
          ),
        ).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const zone = browserTimeZone();
    const readFailure = readFailureOf(h.queries.details);
    const loadedArticle = loadedArticleOf(h.props.articleId, h.queries.details);
    const loadingExisting = h.props.articleId !== null && Option.isNone(loadedArticle);
    const baseDraft = draftOf(Option.getOrUndefined(loadedArticle), h.props.channelId, zone);

    const displayedTitle = model.title ?? baseDraft.title;
    const displayedHtml =
      model.html ??
      Option.match(loadedArticle, {
        onNone: () => "",
        onSome: (article) => bodyToHtml(article.content.body),
      });
    const displayedExcerpt = model.excerpt ?? baseDraft.excerpt;
    const displayedTags = model.tags ?? baseDraft.tags;
    const displayedCategories = model.categories ?? baseDraft.categories;
    const displayedSiteStatus = model.siteStatus ?? baseDraft.siteStatus;
    const displayedScheduledAt = model.scheduledAt ?? baseDraft.time;
    const displayedCover = model.coverRemoved ? null : baseDraft.cover;

    const articleStatus = Option.match(loadedArticle, {
      onNone: () => null,
      onSome: (article) => article.status,
    });

    const activeChange = Option.match(loadedArticle, {
      onNone: () => null,
      onSome: (article) => article.change ?? null,
    });

    const scheduledWhen = whenOf({ ...baseDraft, time: displayedScheduledAt }, zone);
    const hasScheduleTime = Option.isSome(scheduledWhen);
    // A time typed that no clock shows: said at the field, never sent.
    const timeUnreadable = displayedScheduledAt.trim() !== "" && !hasScheduleTime;

    const structuredFailure =
      model.localFailure ??
      (model.failure === null
        ? null
        : Option.getOrNull(commandArticleFailureOf(model.failure.error)));

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-4 sm:p-6").children(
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
            "flex items-center justify-between rounded-card border border-hairline bg-card px-3 py-2 text-ui-xs text-ink-muted shadow-panel",
          )
          .children(
            h.span.children(tr.t("Articles.editor.site")),
            uiLinkButton(h, {
              className: "rounded-full",
              href: localizePath(
                `/${h.props.workspaceId}/blogs/${loadedArticle.value.socialAccountId}/${h.props.articleId ?? ""}`,
                h.props.locale,
              ),
              size: "xs",
              variant: "outline",
            }).children(tr.t("CommandPalette.footer.open")),
          ),
      articleStatus !== null &&
        h.div.class("flex flex-wrap items-center justify-between gap-2").children(
          h.div.class("flex items-center gap-2").children(
            uiBadge(
              h,
              localizedArticleState(tr, articleStatus._tag),
              articleStatus._tag === "Failed"
                ? "destructive"
                : articleStatus._tag === "Published"
                  ? "outline"
                  : "secondary",
            ),
            articleStatus._tag === "Published" &&
              isWebAddress(articleStatus.permalink) &&
              h.a
                .attrs({
                  href: articleStatus.permalink,
                  rel: "noopener noreferrer",
                  target: "_blank",
                })
                .class("text-ui-xs font-medium text-brand-text hover:underline")
                .children(tr.t("Articles.editor.permalink")),
          ),
          activeChange !== null &&
            uiBadge(
              h,
              tr.t("Articles.editor.changeUnderway", { change: activeChange._tag }),
              "outline",
            ),
        ),
      articleStatus?._tag === "Failed" &&
        uiAlert(h, {
          description:
            articleStatus.code?.toLowerCase() === "plan_required"
              ? tr.t("Articles.editor.failedPlanRequired")
              : tr.t("Articles.editor.failedNote", {
                  code: articleStatus.code ?? articleStatus.reason,
                }),
          variant: "destructive",
        }),
      articleStatus?._tag === "Unconfirmed" &&
        uiAlert(h, {
          description:
            articleStatus.reason === "severalOnSite"
              ? tr.t("Articles.editor.toCheckSeveral")
              : tr.t("Articles.editor.toCheckNote"),
        }),
      structuredFailure !== null
        ? structuredFailure._tag === "violations"
          ? uiAlert(h, {
              description: structuredFailure.violations
                .map((key) => {
                  const messageKey = `Articles.editor.violations.${key}`;

                  return tr.has(messageKey) ? tr.t(messageKey) : key;
                })
                .join(" "),
              variant: "destructive",
            })
          : uiAlert(h, {
              description: tr.has(`Articles.editor.errors.${structuredFailure.key}`)
                ? tr.t(`Articles.editor.errors.${structuredFailure.key}`)
                : tr.t("Articles.editor.errors.unknown"),
              variant: "destructive",
            })
        : model.failure !== null &&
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
        uiInput(h, {
          disabled: loadingExisting,
          id: "article-title",
          onUpdate: (value) => ArticleMsg.ChangedTitle({ value }),
          type: "text",
          value: displayedTitle,
        }),
      ),
      PealTiptap(h)
        .initialHtml(displayedHtml)
        .editable(!loadingExisting)
        .on("content-change", ({ html }) => ArticleMsg.ChangedHtml({ html })),
      // Metadata card (excerpt, cover, siteStatus, tags, categories, schedule)
      h.div
        .class(
          "grid gap-3 rounded-card border border-hairline bg-card p-4 shadow-panel sm:grid-cols-2",
        )
        .children(
          h.div.class("flex flex-col gap-1.5 sm:col-span-2").children(
            h.label
              .attr("for", "article-excerpt")
              .class(labelClasses)
              .children(tr.t("Articles.editor.excerpt")),
            uiTextarea(h, {
              disabled: loadingExisting,
              id: "article-excerpt",
              onUpdate: (value) => ArticleMsg.ChangedExcerpt({ value }),
              rows: 2,
              value: displayedExcerpt,
            }),
          ),
          displayedCover !== null &&
            h.div.class("flex items-center justify-between gap-2 sm:col-span-2").children(
              h.div
                .class("flex items-center gap-2")
                .children(
                  h.span.class(labelClasses).children(tr.t("Articles.editor.cover")),
                  uiBadge(h, displayedCover, "secondary"),
                ),
              uiButton(h, {
                className: "rounded-full",
                disabled: loadingExisting || model.submitting,
                onPress: ArticleMsg.ClickedRemoveCover(),
                size: "xs",
                variant: "outline",
              }).children(tr.t("Articles.editor.removeCover")),
            ),
          h.div.class("flex flex-col gap-1.5").children(
            h.label
              .attr("for", "article-tags")
              .class(labelClasses)
              .children(tr.t("Articles.editor.tags")),
            uiInput(h, {
              disabled: loadingExisting,
              id: "article-tags",
              onUpdate: (value) => ArticleMsg.ChangedTags({ value }),
              placeholder: tr.t("Articles.editor.termsHint"),
              type: "text",
              value: displayedTags,
            }),
          ),
          h.div.class("flex flex-col gap-1.5").children(
            h.label
              .attr("for", "article-categories")
              .class(labelClasses)
              .children(tr.t("Articles.editor.categories")),
            uiInput(h, {
              disabled: loadingExisting,
              id: "article-categories",
              onUpdate: (value) => ArticleMsg.ChangedCategories({ value }),
              placeholder: tr.t("Articles.editor.termsHint"),
              type: "text",
              value: displayedCategories,
            }),
          ),
          h.div.class("flex flex-col gap-1.5").children(
            h.span
              .attr("aria-hidden", "true")
              .class(labelClasses)
              .children(tr.t("Articles.editor.siteStatus")),
            uiSelect(h, {
              ariaLabel: tr.t("Articles.editor.siteStatus"),
              disabled: loadingExisting,
              items: [
                { label: tr.t("Articles.editor.status.publish"), value: "publish" },
                { label: tr.t("Articles.editor.status.draft"), value: "draft" },
                { label: tr.t("Articles.editor.status.future"), value: "future" },
              ],
              key: "article-site-status",
              onChange: (value) => {
                if (value === "publish" || value === "draft" || value === "future") {
                  return ArticleMsg.ChangedSiteStatus({ value });
                }

                return ArticleMsg.ChangedSiteStatus({ value: "publish" });
              },
              onClose: () => ArticleMsg.ClosedSiteStatus(),
              onOpen: () => ArticleMsg.OpenedSiteStatus(),
              open: model.siteStatusOpen,
              size: "sm",
              value: displayedSiteStatus,
            }),
          ),
          h.props.articleId !== null &&
            (articleStatus?._tag === "Draft" ||
              articleStatus?._tag === "Scheduled" ||
              articleStatus?._tag === "Failed") &&
            h.div.class("flex flex-col gap-1.5").children(
              h.label
                .attr("for", "article-schedule-at")
                .class(labelClasses)
                .children(tr.t("Articles.editor.at")),
              uiInput(h, {
                className: "h-8 text-ui-xs",
                id: "article-schedule-at",
                invalid: timeUnreadable,
                onUpdate: (value) => ArticleMsg.ChangedScheduledAt({ value }),
                type: "datetime-local",
                value: displayedScheduledAt,
              }).attr(
                "aria-describedby",
                timeUnreadable
                  ? "article-schedule-problem article-schedule-hint"
                  : "article-schedule-hint",
              ),
              timeUnreadable &&
                h.p
                  .attr("id", "article-schedule-problem")
                  .class("text-ui-xs text-destructive-text")
                  .children(tr.t("Articles.editor.errors.InvalidTime")),
              h.p
                .attr("id", "article-schedule-hint")
                .class("text-ui-xs text-ink-muted")
                .children(tr.t("Articles.editor.atHint", { zone })),
            ),
        ),
      h.div.class("hairline-t flex flex-wrap items-center justify-between gap-2 pt-3").children(
        h.div.class("flex flex-wrap items-center gap-2").children(
          h.props.articleId !== null &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting,
              onPress: ArticleMsg.RequestedDelete(),
              size: "xs",
              variant: "destructive",
            }).children(icon(h, Trash2, "size-3.5"), tr.t("Articles.editor.delete")),
          h.props.articleId !== null &&
            articleStatus?._tag === "Published" &&
            articleStatus.unpublishedAt === null &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting || activeChange !== null,
              onPress: ArticleMsg.RequestedUnpublish(),
              size: "xs",
              variant: "outline",
            }).children(tr.t("Articles.editor.unpublish")),
        ),
        h.div.class("flex flex-wrap items-center gap-2").children(
          h.props.articleId !== null &&
            articleStatus?._tag === "Scheduled" &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting,
              onPress: ArticleMsg.ClickedUnschedule(),
              size: "xs",
              variant: "outline",
            }).children(icon(h, Undo2, "size-3.5"), tr.t("Articles.editor.unschedule")),
          h.props.articleId !== null &&
            (articleStatus?._tag === "Failed" || articleStatus?._tag === "Unconfirmed") &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting,
              onPress: ArticleMsg.ClickedRetryArticle(),
              size: "xs",
              variant: "outline",
            }).children(icon(h, RefreshCw, "size-3.5"), tr.t("Articles.editor.retry")),
          h.props.articleId !== null &&
            articleStatus?._tag === "Published" &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting || activeChange !== null,
              onPress: ArticleMsg.ClickedUpdateOnSite(),
              size: "xs",
              variant: "secondary",
            }).children(tr.t("Articles.editor.updateOnSite")),
          h.props.articleId !== null &&
            (articleStatus?._tag === "Draft" ||
              articleStatus?._tag === "Scheduled" ||
              articleStatus?._tag === "Failed") &&
            hasScheduleTime &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting,
              onPress: ArticleMsg.ClickedSchedule(),
              size: "xs",
              variant: "secondary",
            }).children(icon(h, Calendar, "size-3.5"), tr.t("Articles.editor.schedule")),
          h.props.articleId !== null &&
            articleStatus?._tag === "Draft" &&
            uiButton(h, {
              className: "rounded-full",
              disabled: model.submitting,
              onPress: ArticleMsg.ClickedPublishNow(),
              size: "xs",
              variant: "brand",
            }).children(icon(h, Send, "size-3.5"), tr.t("Articles.editor.sendNow")),
          uiButton(h, {
            className: "rounded-full",
            disabled: model.submitting || loadingExisting,
            onPress: ArticleMsg.ClickedSave(),
            size: "xs",
            variant: h.props.articleId === null ? "brand" : "secondary",
          }).children(tr.t("Articles.editor.save")),
        ),
      ),
      uiAlertDialog(h, {
        cancelLabel: tr.t("Articles.editor.cancel"),
        confirmLabel: tr.t("Articles.editor.delete"),
        description: tr.t("Articles.editor.deleted"),
        destructive: true,
        key: "article-delete-confirm",
        onCancel: () => ArticleMsg.ClosedDeleteDialog(),
        onConfirm: () => ArticleMsg.ClickedConfirmDelete(),
        open: model.confirmDeleteOpen,
        title: tr.t("Articles.editor.delete"),
      }),
      uiAlertDialog(h, {
        cancelLabel: tr.t("Articles.editor.cancel"),
        confirmLabel: tr.t("Articles.editor.unpublish"),
        description: tr.t("Articles.editor.unpublishDescription"),
        destructive: true,
        key: "article-unpublish-confirm",
        onCancel: () => ArticleMsg.ClosedUnpublishDialog(),
        onConfirm: () => ArticleMsg.ClickedConfirmUnpublish(),
        open: model.confirmUnpublishOpen,
        title: tr.t("Articles.editor.unpublishTitle"),
      }),
    );
  },
});
