import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ImagePlus,
  List,
  PenSquare,
  Plus,
  Send,
  Trash2,
  X,
} from "lucide";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { LocalDate, LocalTime } from "peal-domain-publishing/Schedule/WallClock";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import {
  clearSelection,
  extendSelection,
  initialListSelection,
  ListSelectionState,
  moveCursor,
  selectAll,
  toggleSelected,
} from "peal-ui/effect/keyboard/list-selection";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCheckbox,
  uiEmptyState,
  uiFileInput,
  uiFilterChip,
  uiInput,
  uiKeyValueRow,
  uiLinkButton,
  uiListFrame,
  uiSelectionBar,
  uiSkeleton,
  uiStatusDot,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import type { StatusTone } from "peal-ui/effect/primitives";
import { uiDataGroupHeader, uiDataList, uiDataRow } from "peal-ui/effect/workspace/data-list";
import { uiInspectorPane } from "peal-ui/effect/workspace/split-pane";
import { uiViewBar } from "peal-ui/effect/workspace/view-bar";
import { BrowserClientsLayer, PublishingUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { MediaApi } from "#api/domain.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { browserTransfer, Transfer } from "#media/transfer.ts";
import { uploadApiOf } from "#media/upload-api.ts";
import { uploadFile } from "#media/upload-file.ts";
import { AppRoute, localizePath } from "#routes.ts";

const isSafeExternalUrl = (url: string | null | undefined): url is string =>
  typeof url === "string" && (url.startsWith("https://") || url.startsWith("http://"));

const shortPostCode = (postId: string): string => {
  const tail = postId
    .replace(/^post_/u, "")
    .slice(-4)
    .toUpperCase();

  return `POST-${tail || postId.slice(0, 4).toUpperCase()}`;
};

const localizedPostStatus = (
  tr: ReturnType<typeof createTranslator>,
  status: string,
  result: string | null,
): string => {
  if (result !== null) {
    return tr.t("Posts.outcome", { outcome: result });
  }

  const normalized =
    status === "pendingApproval"
      ? "awaitingApproval"
      : status.charAt(0).toLowerCase() + status.slice(1);

  return tr.t("Posts.status", { status: normalized });
};

// ---------------------------------------------------------------------------
// Posts List / Drafts / Approvals / Calendar Page
// ---------------------------------------------------------------------------

const PostsListMsg = UiSchema.TaggedEnum({
  ChangedCalendarMonth: { delta: Schema.Int },
  ChangedLayout: { layout: Schema.Literals(["calendar", "list"]) },
  ChangedSearch: { value: Schema.String },
  ChangedTab: { tab: Schema.String },
  ClearedFilters: {},
  ClearedSelection: {},
  ClickedMore: {},
  ClickedRetryLoad: {},
  ClosedInspector: {},
  ExtendedSelection: {
    direction: Schema.Literals(["next", "previous"]),
    keys: Schema.Array(Schema.String),
  },
  InspectedPost: { postId: Schema.String },
  MovedCursor: {
    direction: Schema.Literals(["next", "previous"]),
    keys: Schema.Array(Schema.String),
  },
  SelectedAllPosts: { keys: Schema.Array(Schema.String) },
  ToggledPostSelected: { keys: Schema.Array(Schema.String), postId: Schema.String },
});

const retryPostsListCmd = Command.make("PostsPage/RetryList", {}, () =>
  PublishingUI.List.invalidate(),
);

const postStatusTone = (status: string, result: string | null): StatusTone => {
  if (result === "failed") {
    return "destructive";
  }

  if (result === "unconfirmed") {
    return "unconfirmed";
  }

  if (result === "partiallyPublished") {
    return "warning";
  }

  if (status === "scheduled" || status === "publishing") {
    return "brand";
  }

  if (status === "pendingApproval" || status === "awaitingApproval") {
    return "warning";
  }

  if (status === "finished" || status === "published") {
    return "success";
  }

  return "neutral";
};

const formatPostTime = (at: DateTime.Utc, locale: "en" | "fr"): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  }).format(DateTime.toDateUtc(at));

const isoDayOf = (date: Date): string =>
  `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;

const calendarDaysForMonth = (year: number, month: number): readonly Date[] => {
  const first = new Date(Date.UTC(year, month, 1));
  // Monday-first grid (0 = Monday .. 6 = Sunday)
  const leading = (first.getUTCDay() + 6) % 7;
  const start = new Date(Date.UTC(year, month, 1 - leading));

  return Array.from({ length: 42 }, (_, idx) => {
    const d = new Date(start.getTime());
    d.setUTCDate(start.getUTCDate() + idx);

    return d;
  });
};

export const PostsPage = Html.component({
  message: PostsListMsg,
  model: Schema.Struct({
    calendarMonth: Schema.Int,
    calendarYear: Schema.Int,
    inspectedPostId: Schema.NullOr(Schema.String),
    layout: Schema.Literals(["calendar", "list"]),
    search: Schema.String,
    selection: ListSelectionState,
    tab: Schema.String,
  }),
  name: "PostsPage",
  props: Schema.Struct({
    initialLayout: Schema.Literals(["calendar", "list"]),
    initialTab: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    posts: {
      args: () => ({ input: {} }),
      query: PublishingUI.List,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: ($) => {
    const now = new Date();

    return {
      calendarMonth: now.getUTCMonth(),
      calendarYear: now.getUTCFullYear(),
      inspectedPostId: null,
      layout: $.props.initialLayout,
      search: "",
      selection: initialListSelection,
      tab: $.props.initialTab,
    };
  },
  update: {
    ChangedCalendarMonth: ($, { delta }) => {
      const next = new Date(Date.UTC($.model.calendarYear, $.model.calendarMonth + delta, 1));

      return $.evolve({
        calendarMonth: next.getUTCMonth(),
        calendarYear: next.getUTCFullYear(),
      });
    },
    ChangedLayout: ($, { layout }) => $.evolve({ layout }),
    ChangedSearch: ($, { value }) => $.evolve({ search: value }),
    ChangedTab: ($, { tab }) =>
      $.evolve({ inspectedPostId: null, selection: clearSelection($.model.selection), tab }),
    ClearedFilters: ($) => $.evolve({ search: "", tab: "all" }),
    ClearedSelection: ($) => $.evolve({ selection: clearSelection($.model.selection) }),
    ClickedMore: ($) => $.loadMore("posts"),
    ClickedRetryLoad: ($) => $.run(retryPostsListCmd.make().pipe(Command.asNoop)),
    ClosedInspector: ($) => $.evolve({ inspectedPostId: null }),
    ExtendedSelection: ($, { direction, keys }) =>
      $.evolve({ selection: (sel) => extendSelection(sel, keys, direction) }),
    InspectedPost: ($, { postId }) =>
      $.evolve({
        inspectedPostId: $.model.inspectedPostId === postId ? null : postId,
        selection: (sel) => ({ ...sel, activeKey: postId }),
      }),
    MovedCursor: ($, { direction, keys }) =>
      $.evolve({ selection: (sel) => moveCursor(sel, keys, direction) }),
    SelectedAllPosts: ($, { keys }) => $.evolve({ selection: (sel) => selectAll(sel, keys) }),
    ToggledPostSelected: ($, { keys, postId }) =>
      $.evolve({ selection: (sel) => toggleSelected(sel, keys, postId) }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const newPostHref = localizePath(`/${ws}/posts/new`, h.props.locale);

    const accountsById = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () =>
        new Map<
          string,
          {
            readonly displayName: string | null;
            readonly handle: string;
            readonly label: string | null;
            readonly platform: string;
          }
        >(),
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () =>
            new Map<
              string,
              {
                readonly displayName: string | null;
                readonly handle: string;
                readonly label: string | null;
                readonly platform: string;
              }
            >(),
          onSome: (s) => new Map(Object.entries(s.accounts)),
        }),
    });

    const postDisplayTitle = (post: {
      readonly postId: string;
      readonly socialAccountIds: readonly string[];
      readonly status: string;
    }): string => {
      const names = post.socialAccountIds
        .map((id) => {
          const acc = accountsById.get(id);

          return acc !== undefined ? channelTitle(acc) : null;
        })
        .filter((name): name is string => name !== null);

      if (names.length > 0) {
        return names.join(" · ");
      }

      return `${tr.t("WorkspaceShell.pages.post")} ${post.postId.slice(-6)}`;
    };

    const selectedCount = model.selection.selectedKeys.length;
    const hasSearch = model.search.trim() !== "";
    const normalizedSearch = model.search.trim().toLowerCase();

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: [
          uiToggleGroup(h, {
            ariaLabel: tr.t("Posts.List.views"),
            items: [
              { label: tr.t("Posts.List.title"), value: "all" },
              { label: tr.t("Posts.List.view", { view: "drafts" }), value: "drafts" },
              { label: tr.t("Posts.List.view", { view: "scheduled" }), value: "scheduled" },
              { label: tr.t("Posts.List.view", { view: "approval" }), value: "approvals" },
            ],
            key: "posts-view-tabs",
            onChange: (values) => PostsListMsg.ChangedTab({ tab: values[0] ?? "all" }),
            value: [model.tab],
            variant: "pill",
          }),
          h.input
            .attrs({
              "aria-label": tr.t("Lists.filter"),
              "data-slot": "view-bar-search",
              placeholder: tr.t("Lists.filterPlaceholder"),
              type: "search",
              value: model.search,
            })
            .class(
              "hairline h-7 w-44 shrink-0 rounded-full bg-surface-2/50 px-3 text-ui-xs text-foreground placeholder:text-ink-tertiary outline-none transition-[background-color,border-color,box-shadow] duration-150 focus:border-brand-focus focus:bg-surface-1 focus:ring-1 focus:ring-brand-focus/40",
            )
            .on("input", (event) => PostsListMsg.ChangedSearch({ value: event.value })),
          hasSearch &&
            uiFilterChip(h, {
              label: tr.t("Lists.filter"),
              onRemove: PostsListMsg.ChangedSearch({ value: "" }),
              removeAriaLabel: tr.t("Lists.clear"),
              tone: "brand",
              value: model.search.trim(),
            }),
        ],
        right: [
          uiToggleGroup(h, {
            ariaLabel: tr.t("Lists.layout"),
            items: [
              { icon: List, label: tr.t("Posts.List.layoutList"), value: "list" },
              { icon: Calendar, label: tr.t("Posts.List.layoutCalendar"), value: "calendar" },
            ],
            key: "posts-layout-toggle",
            onChange: (values) =>
              PostsListMsg.ChangedLayout({
                layout: values[0] === "calendar" ? "calendar" : "list",
              }),
            value: [model.layout],
            variant: "pill",
          }),
          uiLinkButton(h, {
            href: newPostHref,
            size: "xs",
            variant: "brand",
          }).children(icon(h, Plus, "size-3.5"), tr.t("Posts.List.newPost")),
        ],
      }),
      AsyncResult.isFailure(h.queries.posts) &&
        h.div.class("p-4").children(
          readFailureAlert(h, readFailureOf(h.queries.posts), {
            fallbackKey: "Posts.List.loadFailed",
            locale: h.props.locale,
            onRetry: PostsListMsg.ClickedRetryLoad(),
            tr,
            workspaceId: ws,
          }),
        ),
      Option.match(AsyncResult.value(h.queries.posts), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.posts)
            ? null
            : h.div
                .class("flex flex-col gap-2 p-4")
                .children(
                  uiSkeleton(h, "h-10 w-full"),
                  uiSkeleton(h, "h-10 w-full"),
                  uiSkeleton(h, "h-10 w-full"),
                ),
        onSome: (value) => {
          const all = value.items;
          const byTab =
            model.tab === "drafts"
              ? all.filter((p) => p.status === "draft")
              : model.tab === "scheduled"
                ? all.filter((p) => p.status === "scheduled" || p.status === "publishing")
                : model.tab === "approvals"
                  ? all.filter((p) => p.status === "pendingApproval")
                  : all;

          const items =
            normalizedSearch === ""
              ? byTab
              : byTab.filter((post) => {
                  const label = postDisplayTitle(post).toLowerCase();

                  return (
                    label.includes(normalizedSearch) ||
                    post.postId.toLowerCase().includes(normalizedSearch) ||
                    post.status.toLowerCase().includes(normalizedSearch)
                  );
                });

          const visibleKeys = items.map((p) => p.postId);

          if (model.layout === "calendar") {
            const monthDate = new Date(Date.UTC(model.calendarYear, model.calendarMonth, 1));
            const monthTitle = new Intl.DateTimeFormat(
              h.props.locale === "fr" ? "fr-FR" : "en-US",
              {
                month: "long",
                timeZone: "UTC",
                year: "numeric",
              },
            ).format(monthDate);

            const days = calendarDaysForMonth(model.calendarYear, model.calendarMonth);
            const weekdayLabels = days.slice(0, 7).map((d) =>
              new Intl.DateTimeFormat(h.props.locale === "fr" ? "fr-FR" : "en-US", {
                timeZone: "UTC",
                weekday: "short",
              }).format(d),
            );

            const postsByDay = new Map<string, (typeof items)[number][]>();

            for (const post of items) {
              const targetAt = post.scheduledAt ?? post.createdAt;
              const dayKey = targetAt.pipe(DateTime.toDateUtc, isoDayOf);
              const existing = postsByDay.get(dayKey);

              if (existing !== undefined) {
                existing.push(post);
              } else {
                postsByDay.set(dayKey, [post]);
              }
            }

            const todayKey = isoDayOf(new Date());

            return h.div
              .attr("data-slot", "posts-calendar")
              .class("flex flex-1 flex-col p-3 gap-3")
              .children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.h2
                    .class("text-sm font-semibold capitalize text-foreground")
                    .children(monthTitle),
                  h.div.class("flex items-center gap-1").children(
                    uiButton(h, {
                      ariaLabel: "Previous month",
                      onPress: PostsListMsg.ChangedCalendarMonth({ delta: -1 }),
                      size: "icon-xs",
                      variant: "outline",
                    }).children(icon(h, ChevronLeft, "size-3.5")),
                    uiButton(h, {
                      ariaLabel: "Next month",
                      onPress: PostsListMsg.ChangedCalendarMonth({ delta: 1 }),
                      size: "icon-xs",
                      variant: "outline",
                    }).children(icon(h, ChevronRight, "size-3.5")),
                  ),
                ),
                h.div
                  .class(
                    "grid flex-1 grid-cols-7 gap-px overflow-hidden rounded-lg border border-hairline-tertiary bg-hairline-tertiary",
                  )
                  .children(
                    ...weekdayLabels.map((label) =>
                      h.div
                        .key(`wd-${label}`)
                        .class(
                          "bg-surface-2/60 px-2.5 py-1.5 text-xs font-medium text-ink-tertiary",
                        )
                        .children(label),
                    ),
                    ...days.map((day) => {
                      const key = isoDayOf(day);
                      const inMonth = day.getUTCMonth() === model.calendarMonth;
                      const dayPosts = postsByDay.get(key) ?? [];
                      const isToday = key === todayKey;

                      return h.div
                        .key(key)
                        .class(
                          inMonth
                            ? "group/day flex min-h-28 flex-col gap-1 bg-surface-1 p-1.5"
                            : "group/day flex min-h-28 flex-col gap-1 bg-canvas/80 p-1.5 opacity-60",
                        )
                        .children(
                          h.div.class("flex items-center justify-between gap-1").children(
                            h.span
                              .class(
                                isToday
                                  ? "inline-flex size-5 items-center justify-center rounded-full bg-brand font-mono text-xs font-semibold tabular-nums text-white"
                                  : "px-0.5 font-mono text-xs tabular-nums text-ink-tertiary",
                              )
                              .children(String(day.getUTCDate())),
                            h.a
                              .attr(
                                "href",
                                localizePath(`/${ws}/posts/new?date=${key}`, h.props.locale),
                              )
                              .attr("aria-label", `${tr.t("Posts.List.newPost")} (${key})`)
                              .class(
                                "inline-grid size-5 place-items-center rounded-md text-ink-tertiary opacity-0 transition-opacity group-hover/day:opacity-100 focus-visible:opacity-100 hover:bg-surface-3 hover:text-foreground",
                              )
                              .children(icon(h, Plus, "size-3")),
                          ),
                          ...dayPosts.slice(0, 3).map((post) =>
                            h.a
                              .key(post.postId)
                              .attr(
                                "href",
                                localizePath(`/${ws}/posts/${post.postId}`, h.props.locale),
                              )
                              .class(
                                "flex items-center gap-1.5 truncate rounded-md border border-hairline-tertiary bg-surface-2/80 px-1.5 py-0.5 text-xs text-foreground transition-colors hover:border-hairline-strong hover:bg-surface-3",
                              )
                              .children(
                                uiStatusDot(h, postStatusTone(post.status, post.result)),
                                h.span.class("truncate").children(postDisplayTitle(post)),
                              ),
                          ),
                          dayPosts.length > 3 &&
                            h.span
                              .class("px-1 font-mono text-xs tabular-nums text-ink-tertiary")
                              .children(`+${dayPosts.length - 3}`),
                        );
                    }),
                  ),
              );
          }

          if (items.length === 0) {
            return h.div.class("p-6").children(
              hasSearch || model.tab !== "all"
                ? uiEmptyState(h, {
                    action: uiButton(h, {
                      onPress: PostsListMsg.ClearedFilters(),
                      size: "sm",
                      variant: "outline",
                    }).children(tr.t("Posts.List.clearFilters")),
                    description: tr.t("Posts.List.filteredEmpty"),
                    title: tr.t("Posts.List.filteredEmptyTitle"),
                  })
                : uiEmptyState(h, {
                    action: uiLinkButton(h, {
                      href: newPostHref,
                      size: "sm",
                    }).children(icon(h, PenSquare, "size-3.5"), tr.t("Posts.List.newPost")),
                    description: tr.t("Posts.List.empty"),
                    title: tr.t("Posts.List.emptyTitle"),
                  }),
            );
          }

          const inspected =
            model.inspectedPostId !== null
              ? (items.find((p) => p.postId === model.inspectedPostId) ?? null)
              : null;

          const rawGroups: readonly {
            readonly key: string;
            readonly title: string;
            readonly tone: StatusTone;
            readonly rows: typeof items;
          }[] = [
            {
              key: "pendingApproval",
              rows: items.filter((p) => p.status === "pendingApproval"),
              title: tr.t("Posts.List.view", { view: "approval" }),
              tone: "warning",
            },
            {
              key: "scheduled",
              rows: items.filter((p) => p.status === "scheduled" || p.status === "publishing"),
              title: tr.t("Posts.List.view", { view: "scheduled" }),
              tone: "brand",
            },
            {
              key: "draft",
              rows: items.filter((p) => p.status === "draft"),
              title: tr.t("Posts.List.view", { view: "drafts" }),
              tone: "neutral",
            },
            {
              key: "other",
              rows: items.filter(
                (p) =>
                  p.status !== "pendingApproval" &&
                  p.status !== "scheduled" &&
                  p.status !== "publishing" &&
                  p.status !== "draft",
              ),
              title: tr.t("Posts.outcome", { outcome: "published" }),
              tone: "success",
            },
          ];

          const groups = rawGroups.filter((g) => g.rows.length > 0);

          return h.div.class("flex min-h-0 flex-1").children(
            h.div.class("flex min-w-0 flex-1 flex-col overflow-y-auto").children(
              uiDataList(h, {
                ariaLabel: tr.t("Posts.List.title"),
                children: groups.flatMap((group) => [
                  uiDataGroupHeader(h, {
                    count: group.rows.length,
                    title: group.title,
                    tone: group.tone,
                  }),
                  ...group.rows.map((post) => {
                    const platforms = [
                      ...new Set(
                        post.socialAccountIds
                          .map((id) => accountsById.get(id)?.platform)
                          .filter((p): p is string => p !== undefined),
                      ),
                    ];
                    const timeLabel = formatPostTime(
                      post.scheduledAt ?? post.createdAt,
                      h.props.locale,
                    );

                    return uiDataRow(h, {
                      active: model.selection.activeKey === post.postId,
                      identifier: shortPostCode(post.postId),
                      leading:
                        platforms.length > 0
                          ? h.span
                              .class("inline-flex shrink-0 items-center gap-1")
                              .children(
                                ...platforms
                                  .slice(0, 3)
                                  .map((platform) =>
                                    platformMark(h, platform, "size-3.5 shrink-0"),
                                  ),
                              )
                          : undefined,
                      onOpen: PostsListMsg.InspectedPost({ postId: post.postId }),
                      onToggleSelect: PostsListMsg.ToggledPostSelected({
                        keys: visibleKeys,
                        postId: post.postId,
                      }),
                      rowKey: post.postId,
                      selectable: true,
                      selected: model.selection.selectedKeys.includes(post.postId),
                      timestamp: timeLabel,
                      title: postDisplayTitle(post),
                      tone: postStatusTone(post.status, post.result),
                      trailing: [
                        post.tagIds.length > 0 && uiBadge(h, String(post.tagIds.length), "outline"),
                        post.result !== null &&
                          post.result !== "published" &&
                          uiBadge(
                            h,
                            localizedPostStatus(tr, post.status, post.result),
                            post.result === "failed"
                              ? "destructive"
                              : post.result === "unconfirmed"
                                ? "unconfirmed"
                                : "warning",
                          ),
                        h.a
                          .attr("href", localizePath(`/${ws}/posts/${post.postId}`, h.props.locale))
                          .attr("aria-label", tr.t("WorkspaceShell.pages.post"))
                          .class(
                            "inline-grid size-6 place-items-center rounded-full text-ink-tertiary opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 group-focus-within/row:opacity-100 hover:bg-surface-3 hover:text-foreground",
                          )
                          .children(icon(h, ExternalLink, "size-3")),
                      ],
                    });
                  }),
                ]),
                multiselectable: true,
              }),
              value.more._tag === "Available" &&
                h.div.class("flex justify-center p-3").children(
                  uiButton(h, {
                    onPress: PostsListMsg.ClickedMore(),
                    size: "sm",
                    variant: "outline",
                  }).children(tr.t("Posts.List.loadMore")),
                ),
              selectedCount > 0 &&
                uiSelectionBar(h, {
                  actions: uiButton(h, {
                    onPress: PostsListMsg.SelectedAllPosts({ keys: visibleKeys }),
                    size: "xs",
                    variant: "outline",
                  }).children(tr.t("Posts.List.title")),
                  clearLabel: tr.t("Lists.clear"),
                  count: selectedCount,
                  countLabel: `${selectedCount}`,
                  onClear: PostsListMsg.ClearedSelection(),
                }),
            ),
            inspected !== null &&
              uiInspectorPane(h, {
                actions: uiLinkButton(h, {
                  href: localizePath(`/${ws}/posts/${inspected.postId}`, h.props.locale),
                  size: "xs",
                  variant: "outline",
                }).children(tr.t("Posts.Import.openPost")),
                body: [
                  uiKeyValueRow(h, {
                    children: h.span.class("font-mono text-xs").children(inspected.postId),
                    label: "ID",
                  }),
                  uiKeyValueRow(h, {
                    children: uiBadge(
                      h,
                      localizedPostStatus(tr, inspected.status, null),
                      "secondary",
                    ),
                    label: tr.t("Posts.List.status"),
                  }),
                  inspected.result !== null &&
                    uiKeyValueRow(h, {
                      children: uiBadge(
                        h,
                        tr.t("Posts.outcome", { outcome: inspected.result }),
                        "outline",
                      ),
                      label: tr.t("Posts.List.outcome"),
                    }),
                  uiKeyValueRow(h, {
                    children: h.span
                      .class("font-mono text-xs tabular-nums")
                      .children(
                        inspected.scheduledAt !== null
                          ? formatPostTime(inspected.scheduledAt, h.props.locale)
                          : tr.t("Posts.List.noTime"),
                      ),
                    label: tr.t("Posts.List.orderScheduled"),
                  }),
                  uiKeyValueRow(h, {
                    children: h.span
                      .class("font-mono text-xs tabular-nums")
                      .children(formatPostTime(inspected.createdAt, h.props.locale)),
                    label: tr.t("Posts.List.orderCreated"),
                  }),
                  uiKeyValueRow(h, {
                    children: h.span
                      .class("truncate text-xs")
                      .children(
                        inspected.socialAccountIds.length > 0
                          ? postDisplayTitle(inspected)
                          : tr.t("Posts.List.noChannel"),
                      ),
                    label: tr.t("Posts.List.channels"),
                  }),
                ],
                closeLabel: tr.t("Shortcuts.close"),
                onClose: PostsListMsg.ClosedInspector(),
                subtitle: shortPostCode(inspected.postId),
                title: postDisplayTitle(inspected),
              }),
          );
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Post Composer Page (/posts/new)
// ---------------------------------------------------------------------------

const ComposerActionKind = Schema.Literals(["draft", "publishNow", "schedule"]);

const PendingTarget = Schema.Struct({
  socialAccountId: Schema.String,
  targetId: Schema.String,
});

const PendingAttachment = Schema.Struct({
  altText: Schema.String,
  assetId: Schema.String,
});

const PendingSubmit = Schema.Struct({
  action: ComposerActionKind,
  attachments: Schema.Array(PendingAttachment),
  commandId: Schema.NullOr(Schema.String),
  postId: Schema.String,
  scheduledAt: Schema.String,
  targets: Schema.Array(PendingTarget),
  text: Schema.String,
});

const ComposerAttachmentSchema = Schema.Struct({
  altText: Schema.String,
  assetId: Schema.NullOr(Schema.String),
  contentType: Schema.String,
  error: Schema.NullOr(Schema.String),
  fileName: Schema.String,
  localId: Schema.String,
  status: Schema.Literals(["uploading", "ready", "failed"]),
});

const ComposerFailure = Schema.Union([PublishingUI.CreatePost.error, PublishingUI.SendPost.error]);

const ComposerMsg = UiSchema.TaggedEnum({
  Allocated: {
    action: ComposerActionKind,
    postId: Schema.String,
    targets: Schema.Array(PendingTarget),
  },
  ChangedAttachmentAlt: { localId: Schema.String, value: Schema.String },
  ChangedScheduledAt: { value: Schema.String },
  ChangedText: { value: Schema.String },
  ChangedTitle: { value: Schema.String },
  ChoseMediaFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  ClickedPublishNow: {},
  ClickedRemoveAttachment: { localId: Schema.String },
  ClickedRetry: { commandId: Schema.String },
  ClickedSaveDraft: {},
  ClickedSchedule: {},
  Failed: { failure: ComposerFailure },
  MediaUploaded: { assetId: Schema.String, localId: Schema.String },
  MediaUploadFailed: { localId: Schema.String, message: Schema.String },
  Saved: { postId: Schema.String },
  ToggledChannel: { accountId: Schema.String, checked: Schema.Boolean },
});

const newLocalId = (): string =>
  `att_${globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;

const uploadAttachmentCmd = Command.make(
  "Posts/UploadAttachment",
  {
    args: Schema.Struct({
      file: Schema.instanceOf(File),
      localId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ file, localId, workspaceId }) =>
    MediaApi.Client.pipe(
      Effect.flatMap((client) =>
        uploadFile(uploadApiOf(client, workspaceId), file, {
          altText: "",
          events: {
            onCompleting: () => {},
            onPrepared: () => {},
            onProgress: () => {},
          },
        }),
      ),
      Effect.provide(BrowserClientsLayer),
      Effect.provideService(Transfer, browserTransfer),
      Effect.match({
        onFailure: (err) =>
          ComposerMsg.MediaUploadFailed({
            localId,
            message: err.reason,
          }),
        onSuccess: (media) =>
          ComposerMsg.MediaUploaded({
            assetId: media.id,
            localId,
          }),
      }),
    ),
);

const allocatePostIdsCmd = Command.make(
  "PostComposer/AllocateIds",
  {
    args: Schema.Struct({
      action: ComposerActionKind,
      channels: Schema.Array(Schema.String),
    }),
  },
  ({ action, channels }) =>
    Effect.gen(function* allocate() {
      const next = yield* NewEntitySuffix;
      const postSuffix = yield* next;
      const targets: { readonly socialAccountId: string; readonly targetId: string }[] = [];

      for (const socialAccountId of channels) {
        const suffix = yield* next;

        targets.push({ socialAccountId, targetId: `tgt_${suffix}` });
      }

      return ComposerMsg.Allocated({
        action,
        postId: `post_${postSuffix}`,
        targets,
      });
    }),
);

const parseWallClock = (raw: string) => {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/u.exec(raw.trim());

  if (match === null) {
    return Option.none();
  }

  const datePart = match[1];
  const timePart = match[2];

  if (datePart === undefined || timePart === undefined) {
    return Option.none();
  }

  const date = Schema.decodeUnknownOption(LocalDate)(datePart);
  const time = Schema.decodeUnknownOption(LocalTime)(timePart);

  if (Option.isNone(date) || Option.isNone(time)) {
    return Option.none();
  }

  return Option.some({
    _tag: "WallClock" as const,
    date: date.value,
    time: time.value,
    timeZone: TimeZone.make("UTC"),
  });
};

const pendingAttachmentsOf = (
  attachments: readonly (typeof ComposerAttachmentSchema.Type)[],
): readonly (typeof PendingAttachment.Type)[] =>
  attachments
    .filter(
      (att): att is typeof att & { readonly assetId: string } =>
        att.status === "ready" && att.assetId !== null,
    )
    .map((att) => ({
      altText: att.altText.trim(),
      assetId: att.assetId,
    }));

const contentFromSnapshot = (snapshot: {
  readonly attachments: readonly (typeof PendingAttachment.Type)[];
  readonly text: string;
}) => {
  const media = snapshot.attachments.map((att) => MediaAssetId.make(att.assetId));
  const altTexts = snapshot.attachments
    .filter((att) => att.altText !== "")
    .map((att) => ({
      assetId: MediaAssetId.make(att.assetId),
      text: att.altText,
    }));

  return {
    parts: [
      {
        ...(altTexts.length > 0 ? { altTexts } : {}),
        delaySeconds: 0,
        media,
        text: snapshot.text,
      },
    ],
  };
};

const sameChannels = (
  selectedChannels: readonly string[],
  targets: readonly (typeof PendingTarget.Type)[],
): boolean =>
  selectedChannels.length === targets.length &&
  selectedChannels.every((accountId, index) => targets[index]?.socialAccountId === accountId);

const sameAttachments = (
  current: readonly (typeof PendingAttachment.Type)[],
  pending: readonly (typeof PendingAttachment.Type)[],
): boolean =>
  current.length === pending.length &&
  current.every(
    (att, index) =>
      pending[index]?.assetId === att.assetId && pending[index]?.altText === att.altText,
  );

const sameSchedule = (action: typeof ComposerActionKind.Type, a: string, b: string): boolean => {
  if (action !== "schedule") {
    return true;
  }

  const parsedA = parseWallClock(a);
  const parsedB = parseWallClock(b);

  if (Option.isNone(parsedA) || Option.isNone(parsedB)) {
    return a === b;
  }

  return parsedA.value.date === parsedB.value.date && parsedA.value.time === parsedB.value.time;
};

const matchesPendingSubmit = (
  action: typeof ComposerActionKind.Type,
  model: {
    readonly attachments: readonly (typeof ComposerAttachmentSchema.Type)[];
    readonly scheduledAt: string;
    readonly selectedChannels: readonly string[];
    readonly text: string;
  },
  pending: typeof PendingSubmit.Type,
): boolean =>
  pending.action === action &&
  pending.text === model.text &&
  sameChannels(model.selectedChannels, pending.targets) &&
  sameAttachments(pendingAttachmentsOf(model.attachments), pending.attachments) &&
  sameSchedule(action, model.scheduledAt, pending.scheduledAt);

const issueComposerCommand = (snapshot: typeof PendingSubmit.Type, workspaceId: string) => {
  const typedPostId = PostId.make(snapshot.postId);
  const typedWorkspaceId = WorkspaceId.make(workspaceId);
  const typedTargets = snapshot.targets.map((t) => ({
    socialAccountId: SocialAccountId.make(t.socialAccountId),
    targetId: PostTargetId.make(t.targetId),
  }));
  const content = contentFromSnapshot({
    attachments: snapshot.attachments,
    text: snapshot.text,
  });
  const commandId = snapshot.commandId ?? undefined;

  if (snapshot.action === "draft") {
    return PublishingUI.CreatePost.make({
      commandId,
      input: {
        content,
        postId: typedPostId,
        targets: typedTargets,
        workspaceId: typedWorkspaceId,
      },
    }).pipe(
      Command.match({
        onFailure: (failure) => ComposerMsg.Failed({ failure }),
        onSuccess: () => ComposerMsg.Saved({ postId: snapshot.postId }),
      }),
    );
  }

  const wallClock =
    snapshot.action === "schedule" ? parseWallClock(snapshot.scheduledAt) : Option.none();
  const when = Option.getOrElse(wallClock, () => ({
    _tag: "Now" as const,
    timeZone: TimeZone.make("UTC"),
  }));

  return PublishingUI.SendPost.make({
    commandId,
    input: {
      allowDuplicate: false,
      content,
      postId: typedPostId,
      queueId: null,
      targets: typedTargets,
      when,
      workspaceId: typedWorkspaceId,
    },
  }).pipe(
    Command.match({
      onFailure: (failure) => ComposerMsg.Failed({ failure }),
      onSuccess: () => ComposerMsg.Saved({ postId: snapshot.postId }),
    }),
  );
};

const isUnknownComposerFailure = (failure: typeof ComposerFailure.Type | null): boolean =>
  failure !== null && failure._tag === "Unknown";

const finishCommittedPost = (locale: "en" | "fr", workspaceId: string, postId: string) => {
  const tr = createTranslator(locale);

  return [
    ShowToastCommand.make({
      id: `draft-saved-${postId}`,
      title: tr.t("Posts.Composer.saved"),
      type: "success",
    }).pipe(Command.asNoop),
    Router.push(
      AppRoute,
      AppRoute.WorkspacePostDetail({
        params: { postId, workspaceId },
      }),
    ).pipe(Command.asNoop),
  ] as const;
};

export const PostComposerPage = Html.component({
  message: ComposerMsg,
  model: Schema.Struct({
    attachments: Schema.Array(ComposerAttachmentSchema),
    failure: Schema.NullOr(ComposerFailure),
    pendingSubmit: Schema.NullOr(PendingSubmit),
    scheduledAt: Schema.String,
    selectedChannels: Schema.Array(Schema.String),
    submitting: Schema.Boolean,
    text: Schema.String,
    title: Schema.String,
  }),
  name: "PostComposerPage",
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
  init: () => ({
    attachments: [],
    failure: null,
    pendingSubmit: null,
    scheduledAt: "",
    selectedChannels: [],
    submitting: false,
    text: "",
    title: "",
  }),
  update: {
    Allocated: ($, { action, postId, targets }) => {
      const pendingSubmit: typeof PendingSubmit.Type = {
        action,
        attachments: pendingAttachmentsOf($.model.attachments),
        commandId: null,
        postId,
        scheduledAt: $.model.scheduledAt,
        targets,
        text: $.model.text,
      };

      return $.evolve({ pendingSubmit }).run(
        issueComposerCommand(pendingSubmit, $.props.workspaceId),
      );
    },
    ChangedAttachmentAlt: ($, { localId, value }) =>
      $.evolve({
        attachments: $.model.attachments.map((att) =>
          att.localId === localId ? { ...att, altText: value } : att,
        ),
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
      }),
    ChangedScheduledAt: ($, { value }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        scheduledAt: value,
      }),
    ChangedText: ($, { value }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        text: value,
      }),
    ChangedTitle: ($, { value }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        title: value,
      }),
    ChoseMediaFiles: ($, { files }) => {
      if (files.length === 0) {
        return $.model;
      }

      const entries = files.map((file) => ({
        file,
        item: {
          altText: "",
          assetId: null,
          contentType: file.type || "application/octet-stream",
          error: null,
          fileName: file.name,
          localId: newLocalId(),
          status: "uploading" as const,
        },
      }));

      return $.evolve({
        attachments: [...$.model.attachments, ...entries.map((e) => e.item)],
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
      }).run(
        ...entries.map((e) =>
          uploadAttachmentCmd.make({
            file: e.file,
            localId: e.item.localId,
            workspaceId: $.props.workspaceId,
          }),
        ),
      );
    },
    ClickedPublishNow: ($) => {
      if ($.model.submitting || $.model.attachments.some((att) => att.status === "uploading")) {
        return $.model;
      }

      if (
        $.model.pendingSubmit !== null &&
        $.model.pendingSubmit.commandId !== null &&
        matchesPendingSubmit("publishNow", $.model, $.model.pendingSubmit)
      ) {
        return $.evolve({ failure: null, submitting: true }).run(
          issueComposerCommand($.model.pendingSubmit, $.props.workspaceId),
        );
      }

      return $.evolve({ failure: null, pendingSubmit: null, submitting: true }).run(
        allocatePostIdsCmd.make({
          action: "publishNow",
          channels: $.model.selectedChannels,
        }),
      );
    },
    ClickedRemoveAttachment: ($, { localId }) =>
      $.evolve({
        attachments: $.model.attachments.filter((att) => att.localId !== localId),
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
      }),
    ClickedRetry: ($, { commandId }) => {
      if ($.model.submitting || $.model.pendingSubmit === null) {
        return $.model;
      }

      const retrySubmit: typeof PendingSubmit.Type = {
        ...$.model.pendingSubmit,
        commandId,
      };

      return $.evolve({ failure: null, pendingSubmit: retrySubmit, submitting: true }).run(
        issueComposerCommand(retrySubmit, $.props.workspaceId),
      );
    },
    ClickedSaveDraft: ($) => {
      if ($.model.submitting || $.model.attachments.some((att) => att.status === "uploading")) {
        return $.model;
      }

      if (
        $.model.pendingSubmit !== null &&
        $.model.pendingSubmit.commandId !== null &&
        matchesPendingSubmit("draft", $.model, $.model.pendingSubmit)
      ) {
        return $.evolve({ failure: null, submitting: true }).run(
          issueComposerCommand($.model.pendingSubmit, $.props.workspaceId),
        );
      }

      return $.evolve({ failure: null, pendingSubmit: null, submitting: true }).run(
        allocatePostIdsCmd.make({
          action: "draft",
          channels: $.model.selectedChannels,
        }),
      );
    },
    ClickedSchedule: ($) => {
      if (
        $.model.submitting ||
        $.model.attachments.some((att) => att.status === "uploading") ||
        Option.isNone(parseWallClock($.model.scheduledAt))
      ) {
        return $.model;
      }

      if (
        $.model.pendingSubmit !== null &&
        $.model.pendingSubmit.commandId !== null &&
        matchesPendingSubmit("schedule", $.model, $.model.pendingSubmit)
      ) {
        return $.evolve({ failure: null, submitting: true }).run(
          issueComposerCommand($.model.pendingSubmit, $.props.workspaceId),
        );
      }

      return $.evolve({ failure: null, pendingSubmit: null, submitting: true }).run(
        allocatePostIdsCmd.make({
          action: "schedule",
          channels: $.model.selectedChannels,
        }),
      );
    },
    Failed: ($, { failure }) => {
      if (failure._tag === "TimedOut") {
        const committedPostId = $.model.pendingSubmit?.postId ?? null;
        if (committedPostId === null) {
          return $.evolve({
            failure,
            pendingSubmit: null,
            submitting: false,
          });
        }

        return $.evolve({
          failure: null,
          pendingSubmit: null,
          submitting: false,
        }).run(...finishCommittedPost($.props.locale, $.props.workspaceId, committedPostId));
      }

      if (failure._tag === "Unknown" && $.model.pendingSubmit !== null) {
        return $.evolve({
          failure,
          pendingSubmit: {
            ...$.model.pendingSubmit,
            commandId: failure.commandId,
          },
          submitting: false,
        });
      }

      return $.evolve({
        failure,
        pendingSubmit: null,
        submitting: false,
      });
    },
    MediaUploaded: ($, { assetId, localId }) =>
      $.evolve({
        attachments: $.model.attachments.map((att) =>
          att.localId === localId
            ? { ...att, assetId, error: null, status: "ready" as const }
            : att,
        ),
      }),
    MediaUploadFailed: ($, { localId, message }) =>
      $.evolve({
        attachments: $.model.attachments.map((att) =>
          att.localId === localId ? { ...att, error: message, status: "failed" as const } : att,
        ),
      }),
    Saved: ($, { postId }) =>
      $.evolve({
        failure: null,
        pendingSubmit: null,
        submitting: false,
      }).run(...finishCommittedPost($.props.locale, $.props.workspaceId, postId)),
    ToggledChannel: ($, { accountId, checked }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        selectedChannels: checked
          ? [...new Set([...$.model.selectedChannels, accountId])]
          : $.model.selectedChannels.filter((id) => id !== accountId),
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    const channels = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () => [],
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => [],
          onSome: (s) =>
            Object.entries(s.accounts)
              .map(([socialAccountId, info]) => ({ ...info, socialAccountId }))
              .filter((a) => a.status === "active"),
        }),
    });

    const hasScheduleTime = Option.isSome(parseWallClock(model.scheduledAt));

    return h.div.class("mx-auto flex w-full max-w-2xl flex-col gap-4 px-6 py-8").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => ComposerMsg.ClickedRetry({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      h.div
        .attr("data-slot", "post-composer-card")
        .class("hairline rounded-dialog bg-surface-2/45 shadow-card flex flex-col overflow-hidden")
        .children(
          // Borderless editorial title & body surface
          h.div.class("flex flex-col gap-2 px-5 pt-5 pb-3").children(
            h.label
              .attr("for", "post-title")
              .class("sr-only")
              .children(tr.t("Articles.editor.title")),
            h.input
              .attrs({
                id: "post-title",
                placeholder: tr.t("Articles.editor.title"),
                type: "text",
                value: model.title,
              })
              .class(
                "w-full bg-transparent text-lg font-semibold tracking-tight text-foreground placeholder:text-ink-tertiary outline-none",
              )
              .on("input", ({ value }) => ComposerMsg.ChangedTitle({ value })),
            h.label
              .attr("for", "post-text")
              .class("sr-only")
              .children(tr.t("Posts.Composer.textLabel")),
            h.textarea
              .attrs({
                id: "post-text",
                placeholder: tr.t("Posts.Composer.textPlaceholder"),
                rows: "6",
              })
              .prop("value", model.text)
              .class(
                "min-h-36 w-full resize-none bg-transparent text-sm leading-relaxed text-foreground placeholder:text-ink-tertiary outline-none",
              )
              .on("input", ({ value }) => ComposerMsg.ChangedText({ value })),
          ),
          // Channel selector pill bar
          h.div.class("flex flex-col gap-2 px-5 pb-4").children(
            h.p
              .class("text-ui-xs font-medium text-ink-tertiary")
              .children(tr.t("Posts.Composer.channelsLegend")),
            channels.length === 0
              ? h.p
                  .class("text-ui-xs text-ink-tertiary")
                  .children(tr.t("Posts.Composer.channelsEmpty"))
              : h.div.class("flex flex-wrap gap-1.5").children(
                  ...channels.map((ch) => {
                    const checked = model.selectedChannels.includes(ch.socialAccountId);

                    return h.label
                      .key(ch.socialAccountId)
                      .class(
                        checked
                          ? "hairline inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-brand-tint px-2.5 text-ui-xs font-medium text-brand-text transition-colors duration-150"
                          : "hairline inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-surface-2/75 px-2.5 text-ui-xs font-medium text-ink-muted transition-colors duration-150 hover:bg-surface-3 hover:text-foreground",
                      )
                      .children(
                        uiCheckbox(h, {
                          checked,
                          id: `composer-channel-${ch.socialAccountId}`,
                          onToggle: (next) =>
                            ComposerMsg.ToggledChannel({
                              accountId: ch.socialAccountId,
                              checked: next,
                            }),
                        }),
                        platformMark(h, ch.platform, "size-3.5 shrink-0"),
                        h.span(ch.handle ?? ch.platform),
                      );
                  }),
                ),
          ),
          // Uploaded media list (when present)
          model.attachments.length > 0 &&
            h.div.class("hairline-t flex flex-col gap-2 px-5 py-3").children(
              ...model.attachments.map((att, index) =>
                h.div
                  .key(att.localId)
                  .class(
                    "hairline rounded-card flex flex-col gap-2 bg-surface-1 px-3 py-2.5 text-ui-xs",
                  )
                  .children(
                    h.div.class("flex items-center justify-between gap-2").children(
                      h.div
                        .class("flex min-w-0 items-center gap-2")
                        .children(
                          h.span
                            .class("truncate font-medium text-foreground")
                            .children(att.fileName || `Image ${String(index + 1)}`),
                          uiBadge(
                            h,
                            att.status === "uploading"
                              ? tr.t("Media.uploader.phase.sending")
                              : att.status === "ready"
                                ? tr.t("Media.uploader.phase.done")
                                : (att.error ?? tr.t("Media.uploader.phase.failed")),
                            att.status === "failed"
                              ? "destructive"
                              : att.status === "ready"
                                ? "outline"
                                : "secondary",
                          ),
                        ),
                      uiButton(h, {
                        ariaLabel: tr.t("Media.uploader.removeLabel", { name: att.fileName }),
                        onPress: ComposerMsg.ClickedRemoveAttachment({ localId: att.localId }),
                        size: "icon-xs",
                        variant: "ghost",
                      }).children(icon(h, X, "size-3")),
                    ),
                    att.status === "ready" &&
                      att.contentType.startsWith("image/") &&
                      uiInput(h, {
                        ariaLabel: tr.t("Media.uploader.altText"),
                        onUpdate: (value) =>
                          ComposerMsg.ChangedAttachmentAlt({ localId: att.localId, value }),
                        placeholder: tr.t("Media.uploader.altTextHint"),
                        type: "text",
                        value: att.altText,
                      }),
                  ),
              ),
            ),
          // Sculpted footer toolbar
          h.div
            .class(
              "hairline-t flex flex-wrap items-center justify-between gap-2 bg-surface-2/30 px-4 py-2.5",
            )
            .children(
              h.div.class("flex items-center gap-2").children(
                h.label
                  .class(
                    "hairline inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-surface-2/75 px-2.5 text-ui-xs font-medium text-ink-muted transition-colors duration-150 hover:bg-surface-3 hover:text-foreground",
                  )
                  .children(
                    icon(h, ImagePlus, "size-3.5"),
                    tr.t("Media.library.upload"),
                    uiFileInput(h, {
                      accept: "image/*,video/*",
                      multiple: true,
                    }).on("change", ({ files }) =>
                      ComposerMsg.ChoseMediaFiles({ files: [...files] }),
                    ),
                  ),
                h.input
                  .attrs({
                    "aria-label": tr.t("Posts.Composer.scheduleLegend"),
                    type: "datetime-local",
                    value: model.scheduledAt,
                  })
                  .class(
                    "hairline h-7 w-44 shrink-0 rounded-full bg-surface-2/60 px-2.5 text-ui-xs text-ink-muted outline-none transition-[background-color,border-color,box-shadow] duration-150 focus:border-brand-focus focus:bg-surface-1 focus:text-foreground focus:ring-1 focus:ring-brand-focus/40",
                  )
                  .on("input", ({ value }) => ComposerMsg.ChangedScheduledAt({ value })),
              ),
              h.div.class("flex items-center gap-2").children(
                uiButton(h, {
                  disabled:
                    model.submitting || model.attachments.some((att) => att.status === "uploading"),
                  onPress: ComposerMsg.ClickedSaveDraft(),
                  size: "xs",
                  variant: "secondary",
                }).children(tr.t("Posts.Composer.saveDraft")),
                hasScheduleTime &&
                  uiButton(h, {
                    disabled:
                      model.submitting ||
                      model.attachments.some((att) => att.status === "uploading"),
                    onPress: ComposerMsg.ClickedSchedule(),
                    size: "xs",
                    variant: "secondary",
                  }).children(tr.t("Posts.Composer.schedule")),
                uiButton(h, {
                  disabled:
                    model.submitting || model.attachments.some((att) => att.status === "uploading"),
                  onPress: ComposerMsg.ClickedPublishNow(),
                  size: "xs",
                  variant: "brand",
                }).children(icon(h, Send, "size-3.5"), tr.t("Posts.Composer.publishNow")),
              ),
            ),
        ),
    );
  },
});

// ---------------------------------------------------------------------------
// Post Detail Page (/posts/:postId)
// ---------------------------------------------------------------------------

const PostDetailAction = Schema.Union([
  Schema.TaggedStruct("Delete", {}),
  Schema.TaggedStruct("ScheduleNow", {}),
  Schema.TaggedStruct("RetryTarget", { targetId: Schema.String }),
  Schema.TaggedStruct("ConfirmTarget", { found: Schema.Boolean, targetId: Schema.String }),
]);

const PostDetailFailure = Schema.Union([
  PublishingUI.DeletePost.error,
  PublishingUI.SchedulePost.error,
  PublishingUI.RetryTarget.error,
  PublishingUI.ConfirmTarget.error,
]);

const PostDetailMsg = UiSchema.TaggedEnum({
  ClickedConfirmTarget: { found: Schema.Boolean, targetId: Schema.String },
  ClickedDelete: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedRetryTarget: { targetId: Schema.String },
  ClickedSendNow: {},
  Deleted: {},
  Failed: { action: PostDetailAction, failure: PostDetailFailure },
  Sent: {},
});

const retryPostDetailsCmd = Command.make(
  "PostDetail/RetryRead",
  { args: Schema.Struct({ postId: Schema.String }) },
  ({ postId }) => PublishingUI.Details.invalidate({ key: PostId.make(postId) }),
);

const runDeletePost = (postId: string, commandId?: string) =>
  PublishingUI.DeletePost.make({
    commandId,
    input: { postId: PostId.make(postId) },
  }).pipe(
    Command.match({
      onFailure: (failure) => PostDetailMsg.Failed({ action: { _tag: "Delete" }, failure }),
      onSuccess: () => PostDetailMsg.Deleted(),
    }),
  );

const runScheduleNow = (postId: string, workspaceId: string, commandId?: string) =>
  PublishingUI.SchedulePost.make({
    commandId,
    input: {
      postId: PostId.make(postId),
      queueId: null,
      when: { _tag: "Now", timeZone: TimeZone.make("UTC") },
      workspaceId: WorkspaceId.make(workspaceId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) => PostDetailMsg.Failed({ action: { _tag: "ScheduleNow" }, failure }),
      onSuccess: () => PostDetailMsg.Sent(),
    }),
  );

const runRetryTarget = (postId: string, targetId: string, commandId?: string) =>
  PublishingUI.RetryTarget.make({
    commandId,
    input: {
      postId: PostId.make(postId),
      targetId: PostTargetId.make(targetId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        PostDetailMsg.Failed({ action: { _tag: "RetryTarget", targetId }, failure }),
      onSuccess: () => PostDetailMsg.Sent(),
    }),
  );

const runConfirmTarget = (postId: string, targetId: string, found: boolean, commandId?: string) =>
  PublishingUI.ConfirmTarget.make({
    commandId,
    input: {
      found,
      permalink: null,
      platformPostId: null,
      postId: PostId.make(postId),
      targetId: PostTargetId.make(targetId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        PostDetailMsg.Failed({ action: { _tag: "ConfirmTarget", found, targetId }, failure }),
      onSuccess: () => PostDetailMsg.Sent(),
    }),
  );

export const PostDetailPage = Html.component({
  message: PostDetailMsg,
  model: Schema.Struct({
    failedAction: Schema.NullOr(PostDetailAction),
    failure: Schema.NullOr(PostDetailFailure),
  }),
  name: "PostDetailPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    postId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    details: {
      args: ({ props }) => ({ key: PostId.make(props.postId) }),
      query: PublishingUI.Details,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({ failedAction: null, failure: null }),
  update: {
    ClickedConfirmTarget: ($, { found, targetId }) =>
      $.evolve({ failedAction: null, failure: null }).run(
        runConfirmTarget($.props.postId, targetId, found),
      ),
    ClickedDelete: ($) =>
      $.evolve({ failedAction: null, failure: null }).run(runDeletePost($.props.postId)),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.failedAction === null) {
        return $.model;
      }

      if ($.model.failedAction._tag === "Delete") {
        return $.evolve({ failedAction: null, failure: null }).run(
          runDeletePost($.props.postId, commandId),
        );
      }

      if ($.model.failedAction._tag === "ScheduleNow") {
        return $.evolve({ failedAction: null, failure: null }).run(
          runScheduleNow($.props.postId, $.props.workspaceId, commandId),
        );
      }

      if ($.model.failedAction._tag === "RetryTarget") {
        return $.evolve({ failedAction: null, failure: null }).run(
          runRetryTarget($.props.postId, $.model.failedAction.targetId, commandId),
        );
      }

      return $.evolve({ failedAction: null, failure: null }).run(
        runConfirmTarget(
          $.props.postId,
          $.model.failedAction.targetId,
          $.model.failedAction.found,
          commandId,
        ),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(retryPostDetailsCmd.make({ postId: $.props.postId }).pipe(Command.asNoop)),
    ClickedRetryTarget: ($, { targetId }) =>
      $.evolve({ failedAction: null, failure: null }).run(runRetryTarget($.props.postId, targetId)),
    ClickedSendNow: ($) =>
      $.evolve({ failedAction: null, failure: null }).run(
        runScheduleNow($.props.postId, $.props.workspaceId),
      ),
    Deleted: ($) =>
      $.run(
        Router.push(
          AppRoute,
          AppRoute.WorkspacePosts({
            params: { workspaceId: $.props.workspaceId },
            search: {},
          }),
        ).pipe(Command.asNoop),
      ),
    Failed: ($, { action, failure }) => $.evolve({ failedAction: action, failure }),
    Sent: ($) => $.evolve({ failedAction: null, failure: null }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const snapshot = AsyncResult.value(h.queries.details);
    const readFailure = readFailureOf(h.queries.details);

    const accountsById = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () =>
        new Map<
          string,
          {
            readonly displayName: string | null;
            readonly handle: string;
            readonly label: string | null;
            readonly platform: string;
          }
        >(),
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () =>
            new Map<
              string,
              {
                readonly displayName: string | null;
                readonly handle: string;
                readonly label: string | null;
                readonly platform: string;
              }
            >(),
          onSome: (s) => new Map(Object.entries(s.accounts)),
        }),
    });

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-6").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => PostDetailMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      Option.match(snapshot, {
        onNone: () =>
          AsyncResult.isFailure(h.queries.details)
            ? readFailureAlert(h, readFailure, {
                fallbackKey: "Posts.Composer.loadFailed",
                locale: h.props.locale,
                onRetry: PostDetailMsg.ClickedRetryRead(),
                tr,
                workspaceId: h.props.workspaceId,
              })
            : uiSkeleton(h, "h-40 w-full"),
        onSome: ({ state }) =>
          h.div.class("flex flex-col gap-3").children(
            AsyncResult.isFailure(h.queries.details) &&
              readFailureAlert(h, readFailure, {
                fallbackKey: "Posts.Composer.loadFailed",
                locale: h.props.locale,
                onRetry: PostDetailMsg.ClickedRetryRead(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            Option.match(state, {
              onNone: () =>
                uiAlert(h, {
                  description: tr.t("PostDetail.errors.notFound"),
                  variant: "destructive",
                }),
              onSome: (post) => {
                if (post._tag !== "Created") {
                  return uiAlert(h, {
                    description: tr.t("PostDetail.errors.notFound"),
                    variant: "destructive",
                  });
                }

                const firstPart = post.content.parts[0];
                const mediaCount = firstPart?.media.length ?? 0;

                return h.div.class("flex flex-col gap-5").children(
                  h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.h2
                          .class(
                            "font-mono text-[15px] font-semibold tracking-tight text-foreground",
                          )
                          .children(shortPostCode(h.props.postId)),
                        uiBadge(
                          h,
                          localizedPostStatus(
                            tr,
                            post.status._tag,
                            post.status._tag === "Finished" ? post.status.result : null,
                          ),
                          post.status._tag === "Finished" && post.status.result === "failed"
                            ? "destructive"
                            : "secondary",
                        ),
                        h.span
                          .class("hidden font-mono text-xs text-ink-tertiary sm:inline")
                          .children(h.props.postId),
                        h.queries.details.waiting &&
                          uiBadge(h, tr.t("ChannelsPage.reconnecting"), "outline"),
                      ),
                    h.div.class("flex items-center gap-2").children(
                      post.status._tag === "Draft" &&
                        uiButton(h, {
                          onPress: PostDetailMsg.ClickedSendNow(),
                          size: "sm",
                          variant: "brand",
                        }).children(icon(h, Send, "size-3.5"), tr.t("Posts.Composer.publishNow")),
                      post.status._tag === "Draft" &&
                        uiButton(h, {
                          onPress: PostDetailMsg.ClickedDelete(),
                          size: "sm",
                          variant: "destructive",
                        }).children(icon(h, Trash2, "size-3.5"), tr.t("Posts.Composer.discard")),
                    ),
                  ),
                  post.status._tag === "Publishing" &&
                    uiAlert(h, { description: tr.t("PostDetail.going") }),
                  h.div
                    .class(
                      "hairline rounded-card flex flex-col gap-2 bg-surface-2/45 p-4 shadow-card",
                    )
                    .children(
                      h.p
                        .class("whitespace-pre-wrap text-sm text-foreground")
                        .children(firstPart?.text || tr.t("PostDetail.noText")),
                      mediaCount > 0 &&
                        h.p
                          .class("text-xs text-muted-foreground")
                          .children(tr.t("PostDetail.media", { count: mediaCount })),
                    ),
                  post.targets.length > 0 &&
                    h.section.class("flex flex-col gap-2.5").children(
                      h.h3
                        .class("text-sm font-medium text-foreground")
                        .children(tr.t("PostDetail.channelsTitle")),
                      uiListFrame(
                        h,
                        ...post.targets.map((target) => {
                          const acc = accountsById.get(target.socialAccountId);
                          const platform = acc?.platform ?? "unknown";
                          const platformName = tr.t("ChannelsPage.platform", { platform });
                          const name =
                            acc !== undefined ? channelTitle(acc) : target.socialAccountId;

                          return h.div
                            .key(target.targetId)
                            .class("flex flex-col gap-2 px-4 py-3 text-sm")
                            .children(
                              h.div
                                .class("flex flex-wrap items-center justify-between gap-2")
                                .children(
                                  h.div
                                    .class("flex items-center gap-2")
                                    .children(
                                      acc !== undefined &&
                                        platformMark(h, acc.platform, "size-4 shrink-0"),
                                      h.span.class("font-medium text-foreground").children(name),
                                      acc !== undefined && uiBadge(h, platformName, "secondary"),
                                    ),
                                  uiBadge(
                                    h,
                                    tr.t("Posts.targetStatus", {
                                      status:
                                        target.status._tag.charAt(0).toLowerCase() +
                                        target.status._tag.slice(1),
                                    }),
                                    target.status._tag === "Failed"
                                      ? "destructive"
                                      : target.status._tag === "Published"
                                        ? "outline"
                                        : "secondary",
                                  ),
                                ),
                              target.status._tag === "Published" &&
                                h.div
                                  .class(
                                    "flex flex-wrap items-center gap-3 text-xs text-muted-foreground",
                                  )
                                  .children(
                                    h.span(
                                      tr.t("PostDetail.publishedAt", {
                                        at: DateTime.toDateUtc(target.status.publishedAt),
                                      }),
                                    ),
                                    isSafeExternalUrl(target.status.permalink) &&
                                      h.a
                                        .attrs({
                                          href: target.status.permalink,
                                          rel: "noopener noreferrer",
                                          target: "_blank",
                                        })
                                        .class(
                                          "inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline",
                                        )
                                        .children(
                                          tr.t("PostDetail.viewPost", { platform: platformName }),
                                          icon(h, ExternalLink, "size-3"),
                                        ),
                                  ),
                              target.status._tag === "Failed" &&
                                h.div
                                  .class("flex flex-wrap items-center justify-between gap-2")
                                  .children(
                                    h.p.class("text-xs text-destructive").children(
                                      tr.t("PostDetail.failed", {
                                        reason: tr.t("PostDetail.result", {
                                          result: target.status.reason,
                                        }),
                                      }),
                                    ),
                                    uiButton(h, {
                                      onPress: PostDetailMsg.ClickedRetryTarget({
                                        targetId: target.targetId,
                                      }),
                                      size: "xs",
                                      variant: "outline",
                                    }).children(tr.t("PostDetail.repost")),
                                  ),
                              target.status._tag === "Unconfirmed" &&
                                h.div
                                  .class("flex flex-wrap items-center justify-between gap-2")
                                  .children(
                                    h.p.class("text-xs text-muted-foreground").children(
                                      tr.t("PostDetail.unconfirmed", {
                                        platform: platformName,
                                        reason: tr.t("PostDetail.unconfirmedReason", {
                                          reason: target.status.reason,
                                        }),
                                      }),
                                    ),
                                    h.div.class("flex items-center gap-1.5").children(
                                      uiButton(h, {
                                        onPress: PostDetailMsg.ClickedConfirmTarget({
                                          found: true,
                                          targetId: target.targetId,
                                        }),
                                        size: "xs",
                                        variant: "outline",
                                      }).children(tr.t("PostDetail.foundIt")),
                                      uiButton(h, {
                                        onPress: PostDetailMsg.ClickedConfirmTarget({
                                          found: false,
                                          targetId: target.targetId,
                                        }),
                                        size: "xs",
                                        variant: "ghost",
                                      }).children(tr.t("PostDetail.notThere")),
                                    ),
                                  ),
                            );
                        }),
                      ),
                    ),
                );
              },
            }),
          ),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// CSV Post Import Page (/posts/import)
// ---------------------------------------------------------------------------

const PostImportMsg = UiSchema.TaggedEnum({
  ClickedRetryRead: {},
});

const retryImportRosterCmd = Command.make(
  "PostImport/RetryRoster",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => SocialAccountsUI.Roster.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

export const PostImportPage = Html.component({
  message: PostImportMsg,
  model: Schema.Struct({}),
  name: "PostImportPage",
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
    ClickedRetryRead: ($) =>
      $.run(retryImportRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const snapshot = AsyncResult.value(h.queries.roster);

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-6").children(
      Option.match(snapshot, {
        onNone: () =>
          AsyncResult.isFailure(h.queries.roster)
            ? readFailureAlert(h, readFailureOf(h.queries.roster), {
                fallbackKey: "ChannelsPage.loadFailed",
                locale: h.props.locale,
                onRetry: PostImportMsg.ClickedRetryRead(),
                tr,
                workspaceId: h.props.workspaceId,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: ({ state }) => {
          const accounts = Option.match(state, {
            onNone: () => [],
            onSome: (s) => Object.values(s.accounts),
          });

          if (accounts.length === 0) {
            return uiAlert(h, {
              description: tr.t("Posts.Import.channels.none"),
            });
          }

          return h.div.class("flex flex-col gap-4").children(
            h.p.class("text-sm text-muted-foreground").children(tr.t("Posts.Import.fileHint")),
            h.div
              .class(
                "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border p-10 text-center",
              )
              .children(
                uiFileInput(h, {
                  accept: ".csv,text/csv",
                  ariaLabel: tr.t("Posts.Import.file"),
                  visible: true,
                }),
              ),
          );
        },
      }),
    );
  },
});
