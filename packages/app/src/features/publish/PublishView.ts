import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import type { PealActionMenuItem, PealFilterBarMenu } from "@peal/ui/app";
import {
  cx,
  formatViewingCount,
  PealActionMenu,
  PealBadge,
  PealButton,
  PealEmptyState,
  PealFilterSortBar,
  pealIcons,
  PealSettingsListCard,
  PealTabs,
  socialPlatformMeta,
} from "@peal/ui/app";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { Html } from "effect/ui/html";
import type { PostStatus, SamplePost } from "../../state/WorkspaceData.ts";
import type { ComposerViewOptions } from "../composer/ComposerView.ts";
import {
  ComposerStickyFooter,
  ComposerView,
  evaluateComposerDraft,
} from "../composer/ComposerView.ts";

export type PublishViewMode = "list" | "calendar";
export type PublishDensity = "cards" | "rows";
export type CalendarRange = "week" | "month";
export type PublishStatusFilter = "all" | PostStatus;
export type PublishPlatformFilter = "all" | SocialPlatform;
export type PublishSort = "soonest" | "latest" | "status" | "title";

export const defaultPublishDisplayProps: readonly string[] = [
  "preview",
  "platforms",
  "schedule",
  "verification",
];

const publishPropertyLabels: readonly { readonly id: string; readonly label: string }[] = [
  { id: "preview", label: "Preview" },
  { id: "platforms", label: "Platforms" },
  { id: "schedule", label: "Schedule" },
  { id: "verification", label: "Verification" },
];

const DAY_ORDER: readonly SamplePost["dayOfWeek"][] = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
];

const MONTH_FULL_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MONTH_SHORT_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const daysInMonthUtc = (year: number, monthOneBased: number): number => {
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const lengths = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

  return lengths[monthOneBased - 1] ?? 31;
};

const computeWeekModel = (offsetWeeks: number, useCurrentDate: boolean) => {
  const anchorMs = useCurrentDate
    ? Effect.runSync(Clock.currentTimeMillis)
    : DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-16T12:00:00Z"));
  const todayParts = DateTime.toPartsUtc(DateTime.makeUnsafe(anchorMs));
  const mondayMs = useCurrentDate
    ? anchorMs - ((todayParts.weekDay + 6) % 7) * 86_400_000 + offsetWeeks * 7 * 86_400_000
    : DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-15T12:00:00Z")) +
      offsetWeeks * 7 * 86_400_000;

  const days = DAY_ORDER.map((day, idx) => {
    const dt = DateTime.makeUnsafe(mondayMs + idx * 86_400_000);
    const parts = DateTime.toPartsUtc(dt);
    const isToday =
      parts.year === todayParts.year &&
      parts.month === todayParts.month &&
      parts.day === todayParts.day;

    return {
      dateNumber: String(parts.day),
      day,
      isToday,
      month: parts.month,
      year: parts.year,
    };
  });

  const first = days[0];
  const last = days[6];
  const startMonth = MONTH_SHORT_NAMES[(first?.month ?? 12) - 1] ?? "Dec";
  const endMonth = MONTH_SHORT_NAMES[(last?.month ?? 12) - 1] ?? "Dec";
  let rangeLabel = "Week of Dec 15–21, 2026";
  if (first !== undefined && last !== undefined) {
    rangeLabel =
      first.month === last.month
        ? `Week of ${startMonth} ${first.dateNumber}–${last.dateNumber}, ${String(last.year)}`
        : `Week of ${startMonth} ${first.dateNumber}–${endMonth} ${last.dateNumber}, ${String(last.year)}`;
  }

  return { days, rangeLabel };
};

const computeMonthModel = (offsetMonths: number, useCurrentDate: boolean) => {
  const anchorMs = useCurrentDate
    ? Effect.runSync(Clock.currentTimeMillis)
    : DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-16T12:00:00Z"));
  const todayParts = DateTime.toPartsUtc(DateTime.makeUnsafe(anchorMs));
  const totalMonths = todayParts.year * 12 + (todayParts.month - 1) + offsetMonths;
  const year = Math.floor(totalMonths / 12);
  const month = (((totalMonths % 12) + 12) % 12) + 1;
  const totalDays = daysInMonthUtc(year, month);
  const firstDayParts = DateTime.toPartsUtc(
    DateTime.makeUnsafe({ day: 1, hours: 12, minutes: 0, month, seconds: 0, year }),
  );
  const leadingBlanks = (firstDayParts.weekDay + 6) % 7;
  const monthTitle = `${MONTH_FULL_NAMES[month - 1] ?? "December"} ${String(year)}`;

  const cells: readonly {
    readonly dateNumber: number | null;
    readonly dayOfWeek: SamplePost["dayOfWeek"];
    readonly isToday: boolean;
    readonly key: string;
  }[] = [
    ...Array.from({ length: leadingBlanks }, (_, idx) => ({
      dateNumber: null,
      dayOfWeek: DAY_ORDER[idx % 7] ?? "Mon",
      isToday: false,
      key: `blank-lead-${String(idx)}`,
    })),
    ...Array.from({ length: totalDays }, (_, idx) => {
      const dateNumber = idx + 1;
      const dayOfWeek = DAY_ORDER[(leadingBlanks + idx) % 7] ?? "Mon";
      const isToday =
        year === todayParts.year && month === todayParts.month && dateNumber === todayParts.day;

      return {
        dateNumber,
        dayOfWeek,
        isToday,
        key: `day-${String(year)}-${String(month)}-${String(dateNumber)}`,
      };
    }),
  ];

  return { cells, monthTitle };
};

const statusLabel: Readonly<Record<PostStatus, string>> = {
  draft: "Draft",
  failed: "Failed",
  inReview: "In review",
  published: "Published",
  scheduled: "Scheduled",
};

const statusTone: Readonly<
  Record<PostStatus, "neutral" | "blue" | "lavender" | "success" | "danger">
> = {
  draft: "neutral",
  failed: "danger",
  inReview: "lavender",
  published: "success",
  scheduled: "blue",
};

const statusDotClass: Readonly<Record<PostStatus, string>> = {
  draft: "bg-zinc-400",
  failed: "bg-red-500",
  inReview: "bg-[#9278f5]",
  published: "bg-emerald-500",
  scheduled: "bg-[#415eee]",
};

const MONTH_DAY_NUM_REGEX = /\b(\d{1,2})\b/u;

const statusSortRank: Readonly<Record<PostStatus, number>> = {
  draft: 3,
  failed: 0,
  inReview: 1,
  published: 4,
  scheduled: 2,
};

export interface PublishViewOptions<M> {
  readonly activeFilterCategory: string | null;
  readonly calendarPeriodOffset?: number;
  readonly calendarRange: CalendarRange;
  readonly composer: ComposerViewOptions<M>;
  readonly composerOpen: boolean;
  readonly density: PublishDensity;
  readonly displayProps: readonly string[];
  readonly filterQuery: string;
  readonly onBackFilterCategory: M;
  readonly onBoostPost: (postId: string) => M;
  readonly onCalendarStep?: (delta: -1 | 0 | 1) => M;
  readonly onChangeDensity: (density: PublishDensity) => M;
  readonly onChangeFilterQuery: (query: string) => M;
  readonly onChangePlatformFilter: (platform: PublishPlatformFilter) => M;
  readonly onChangeSearchQuery: (query: string) => M;
  readonly onChangeSort: (sort: PublishSort) => M;
  readonly onChangeStatusFilter: (status: PublishStatusFilter) => M;
  readonly onClearFilters: M;
  readonly onCloseComposer: M;
  readonly onCloseMenus: M;
  readonly onCreateForDay: (day: SamplePost["dayOfWeek"]) => M;
  readonly onCreatePost: M;
  readonly onDeletePost: (postId: string) => M;
  readonly onDuplicatePost: (postId: string) => M;
  readonly onOpenFilterCategory: (categoryId: string) => M;
  readonly onOpenPost: (postId: string) => M;
  readonly onResetDisplay: M;
  readonly onRetryFailedPost: (postId: string) => M;
  readonly onSelectCalendarRange: (range: CalendarRange) => M;
  readonly onSelectViewMode: (view: PublishViewMode) => M;
  readonly onToggleDisplayProp: (propId: string) => M;
  readonly onToggleFilterBarMenu: (menu: PealFilterBarMenu) => M;
  readonly onToggleRowMenu: (rowId: string) => M;
  readonly onToggleShowPublished: (show: boolean) => M;
  readonly openFilterBarMenu: PealFilterBarMenu | null;
  readonly openRowMenuId: string | null;
  readonly platformFilter: PublishPlatformFilter;
  readonly posts: readonly SamplePost[];
  readonly searchQuery: string;
  readonly showPublished: boolean;
  readonly sort: PublishSort;
  readonly statusFilter: PublishStatusFilter;
  readonly timezone: string;
  readonly useCurrentDate?: boolean;
  readonly viewMode: PublishViewMode;
}

const isPublishStatusFilter = (value: string): value is PublishStatusFilter =>
  value === "all" ||
  value === "draft" ||
  value === "inReview" ||
  value === "scheduled" ||
  value === "published" ||
  value === "failed";

const isPublishPlatformFilter = (value: string): value is PublishPlatformFilter =>
  value === "all" || allSocialPlatforms.some((platform) => platform === value);

const isPublishSort = (value: string): value is PublishSort =>
  value === "soonest" || value === "latest" || value === "status" || value === "title";

const sortPosts = (posts: readonly SamplePost[], sort: PublishSort): readonly SamplePost[] =>
  posts.toSorted((left, right) => {
    if (sort === "soonest") {
      return left.sortOrder - right.sortOrder;
    }

    if (sort === "latest") {
      return right.sortOrder - left.sortOrder;
    }

    if (sort === "status") {
      return (
        statusSortRank[left.status] - statusSortRank[right.status] ||
        left.sortOrder - right.sortOrder
      );
    }

    return left.title.localeCompare(right.title);
  });

/**
 * Unified `Publish` screen combining reusable 2-level searchable Filter, Display popover
 * (`Cards` / `Rows` density, Ordering, Published toggle, Display Properties), hairline
 * Week/Month Calendar, and wide slide-over Composer drawer.
 */
export const PublishView = <M>(h: Html.H<M>, options: PublishViewOptions<M>) => {
  const query = options.searchQuery.trim().toLowerCase();
  const filtered = options.posts.filter((post) => {
    if (!options.showPublished && options.statusFilter === "all" && post.status === "published") {
      return false;
    }

    if (options.statusFilter !== "all" && post.status !== options.statusFilter) {
      return false;
    }

    if (options.platformFilter !== "all" && !post.platforms.includes(options.platformFilter)) {
      return false;
    }

    if (query.length > 0) {
      const platformText = post.platforms.map((p) => socialPlatformMeta[p].label).join(" ");
      const haystack = `${post.title} ${post.text} ${platformText} ${statusLabel[post.status]}`;

      if (!haystack.toLowerCase().includes(query)) {
        return false;
      }
    }

    return true;
  });

  const sorted = sortPosts(filtered, options.sort);
  const showPreview = options.displayProps.includes("preview");
  const showPlatforms = options.displayProps.includes("platforms");
  const showSchedule = options.displayProps.includes("schedule");
  const showVerification = options.displayProps.includes("verification");
  const displayDirty =
    options.viewMode !== "list" ||
    options.density !== "cards" ||
    options.sort !== "soonest" ||
    !options.showPublished ||
    options.displayProps.length !== defaultPublishDisplayProps.length;

  const statusCounts: Record<PostStatus, number> = {
    draft: 0,
    failed: 0,
    inReview: 0,
    published: 0,
    scheduled: 0,
  };
  const platformCounts: Record<SocialPlatform, number> = {
    bluesky: 0,
    facebook: 0,
    instagram: 0,
    linkedin: 0,
    threads: 0,
    tiktok: 0,
    x: 0,
    youtube: 0,
  };
  for (const post of options.posts) {
    statusCounts[post.status] += 1;
    for (const platform of post.platforms) {
      platformCounts[platform] += 1;
    }
  }
  const statusCount = (status: PostStatus): number => statusCounts[status];
  const platformCount = (platform: SocialPlatform): number => platformCounts[platform];

  const buildMenuItems = (post: SamplePost): readonly PealActionMenuItem<M>[] => {
    const canBoost =
      post.status === "published" &&
      (post.platforms.includes("instagram") || post.platforms.includes("facebook"));

    return [
      { id: "edit", label: "Edit post", onSelect: options.onOpenPost(post.id) },
      {
        id: "duplicate",
        label: "Duplicate as draft",
        onSelect: options.onDuplicatePost(post.id),
      },
      ...(canBoost
        ? [{ id: "boost", label: "Boost as Meta Ad", onSelect: options.onBoostPost(post.id) }]
        : []),
      {
        danger: true,
        id: "delete",
        label: "Delete post",
        onSelect: options.onDeletePost(post.id),
      },
    ];
  };

  return h.div.class("space-y-4").children(
    PealFilterSortBar(h, {
      activeFilterCategory: options.activeFilterCategory,
      display: {
        isDirty: displayDirty,
        onReset: options.onResetDisplay,
        ordering: {
          id: "publish-sort",
          label: "Ordering",
          onChange: (value) => options.onChangeSort(isPublishSort(value) ? value : "soonest"),
          options: [
            { label: "Soonest first", value: "soonest" },
            { label: "Latest first", value: "latest" },
            { label: "By status", value: "status" },
            { label: "Title A–Z", value: "title" },
          ],
          value: options.sort,
        },
        properties: publishPropertyLabels.map((prop) => ({
          active: options.displayProps.includes(prop.id),
          id: prop.id,
          label: prop.label,
          onToggle: options.onToggleDisplayProp(prop.id),
        })),
        toggles: [
          {
            checked: options.showPublished,
            id: "show-published",
            label: "Show published posts",
            onToggle: options.onToggleShowPublished,
          },
        ],
        viewModes: [
          {
            active: options.viewMode === "list" && options.density === "cards",
            icon: pealIcons.rows3,
            id: "cards",
            label: "Cards",
            onSelect: options.onChangeDensity("cards"),
          },
          {
            active: options.viewMode === "list" && options.density === "rows",
            icon: pealIcons.layoutList,
            id: "rows",
            label: "Rows",
            onSelect: options.onChangeDensity("rows"),
          },
          {
            active: options.viewMode === "calendar",
            icon: pealIcons.calendar,
            id: "calendar",
            label: "Calendar",
            onSelect: options.onSelectViewMode("calendar"),
          },
        ],
      },
      filterQuery: options.filterQuery,
      filters: [
        {
          ...(options.statusFilter !== "all"
            ? { activeLabel: statusLabel[options.statusFilter] }
            : {}),
          icon: pealIcons.clock,
          id: "publish-status-filter",
          label: "Status",
          onChange: (value) =>
            options.onChangeStatusFilter(isPublishStatusFilter(value) ? value : "all"),
          onClear: options.onChangeStatusFilter("all"),
          options: [
            { count: options.posts.length, label: "All statuses", value: "all" },
            {
              count: statusCount("draft"),
              dotClass: statusDotClass.draft,
              label: "Draft",
              value: "draft",
            },
            {
              count: statusCount("inReview"),
              dotClass: statusDotClass.inReview,
              label: "In review",
              value: "inReview",
            },
            {
              count: statusCount("scheduled"),
              dotClass: statusDotClass.scheduled,
              label: "Scheduled",
              value: "scheduled",
            },
            {
              count: statusCount("published"),
              dotClass: statusDotClass.published,
              label: "Published",
              value: "published",
            },
            {
              count: statusCount("failed"),
              dotClass: statusDotClass.failed,
              label: "Failed",
              value: "failed",
            },
          ],
          value: options.statusFilter,
        },
        {
          ...(options.platformFilter !== "all"
            ? { activeLabel: socialPlatformMeta[options.platformFilter].label }
            : {}),
          icon: pealIcons.globe,
          id: "publish-platform-filter",
          label: "Platform",
          onChange: (value) =>
            options.onChangePlatformFilter(isPublishPlatformFilter(value) ? value : "all"),
          onClear: options.onChangePlatformFilter("all"),
          options: [
            { count: options.posts.length, label: "All platforms", value: "all" },
            ...allSocialPlatforms.map((platform) => ({
              count: platformCount(platform),
              dotClass: socialPlatformMeta[platform].dotClass,
              label: socialPlatformMeta[platform].label,
              value: platform,
            })),
          ],
          value: options.platformFilter,
        },
      ],
      ...(options.viewMode === "calendar"
        ? {
            leftActions: [
              PealTabs(h, {
                active: options.calendarRange,
                ariaLabel: "Calendar range",
                items: [
                  { id: "week", label: "Week" },
                  { id: "month", label: "Month" },
                ],
                onSelect: options.onSelectCalendarRange,
              }),
            ],
          }
        : {}),
      onBackFilterCategory: options.onBackFilterCategory,
      onChangeFilterQuery: options.onChangeFilterQuery,
      onChangeSearch: options.onChangeSearchQuery,
      onClearAll: options.onClearFilters,
      onCloseMenu: options.onCloseMenus,
      onOpenFilterCategory: options.onOpenFilterCategory,
      onToggleMenu: options.onToggleFilterBarMenu,
      openMenu: options.openFilterBarMenu,
      searchAriaLabel: "Search posts",
      searchPlaceholder: "Search posts…",
      searchValue: options.searchQuery,
    }),

    // Empty state for List view
    options.viewMode === "list" &&
      sorted.length === 0 &&
      PealEmptyState(h, {
        action: [
          ...(query.length > 0 || options.statusFilter !== "all" || options.platformFilter !== "all"
            ? [
                PealButton(h, {
                  children: ["Clear filters"],
                  onPress: options.onClearFilters,
                  size: "sm",
                  variant: "secondary",
                }),
              ]
            : []),
          PealButton(h, {
            children: ["New post"],
            onPress: options.onCreatePost,
            size: "sm",
            variant: "primary",
          }),
        ],
        description:
          query.length > 0 || options.statusFilter !== "all" || options.platformFilter !== "all"
            ? "No posts match the current search or filters."
            : "Schedule your first post across all 8 social platforms.",
        title: "No posts found",
      }),

    // List view: Compact Rows density
    options.viewMode === "list" &&
      sorted.length > 0 &&
      options.density === "rows" &&
      PealSettingsListCard(h, {
        children: sorted.map((post) => {
          const canBoost =
            post.status === "published" &&
            (post.platforms.includes("instagram") || post.platforms.includes("facebook"));

          return h.div
            .key(`row-${post.id}`)
            .class(
              "flex flex-col gap-2 px-5 py-3 text-[13px] transition-colors hover:bg-sidebar/50 md:grid md:grid-cols-12 md:items-center md:gap-4",
            )
            .children(
              h.button
                .attrs({ type: "button" })
                .class("min-w-0 text-left md:col-span-5 cursor-pointer focus-visible:outline-none")
                .on("click", options.onOpenPost(post.id))
                .children(
                  h.p
                    .class("truncate font-medium text-foreground hover:underline")
                    .children(post.title),
                  showPreview &&
                    h.p.class("truncate text-xs text-muted-foreground").children(post.text),
                ),
              h.div.class("flex flex-wrap items-center gap-1.5 md:col-span-2").children(
                PealBadge(h, {
                  label: statusLabel[post.status],
                  tone: statusTone[post.status],
                }),
                showVerification &&
                  post.liveVerified &&
                  PealBadge(h, { label: "Verified", tone: "success" }),
              ),
              h.div
                .class("flex flex-wrap items-center gap-1 md:col-span-2")
                .children(
                  showPlatforms &&
                    post.platforms.map((platform) =>
                      h.span
                        .key(`row-plat-${post.id}-${platform}`)
                        .class(
                          `inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${socialPlatformMeta[platform].badgeClass}`,
                        )
                        .children(socialPlatformMeta[platform].shortLabel),
                    ),
                ),
              h.div
                .class("flex items-center justify-between gap-2 md:col-span-3 md:justify-end")
                .children(
                  showSchedule &&
                    h.span
                      .class("text-xs tabular-nums text-muted-foreground")
                      .children(post.scheduledAtLabel),
                  post.status === "failed" &&
                    PealButton(h, {
                      children: ["Retry"],
                      onPress: options.onRetryFailedPost(post.id),
                      size: "sm",
                      variant: "primary",
                    }),
                  canBoost &&
                    PealButton(h, {
                      children: ["Boost"],
                      onPress: options.onBoostPost(post.id),
                      size: "sm",
                      variant: "secondary",
                    }),
                  PealActionMenu(h, {
                    ariaLabel: `Actions for ${post.title}`,
                    items: buildMenuItems(post),
                    onClose: options.onCloseMenus,
                    onToggle: options.onToggleRowMenu(`post-${post.id}`),
                    open: options.openRowMenuId === `post-${post.id}`,
                  }),
                ),
            );
        }),
        columns: [
          { className: "md:col-span-5", label: "Post" },
          { className: "md:col-span-2", label: "Status" },
          { className: "md:col-span-2", label: "Platforms" },
          { align: "right", className: "md:col-span-3", label: "Schedule" },
        ],
        footerText: `${formatViewingCount(sorted.length, options.posts.length, "post")} · ${options.timezone}`,
        headerClassName: "md:grid-cols-12",
      }),

    // List view: Spacious Cards density (default)
    options.viewMode === "list" &&
      sorted.length > 0 &&
      options.density === "cards" &&
      h.div.class("space-y-2.5").children(
        ...sorted.map((post) => {
          const canBoost =
            post.status === "published" &&
            (post.platforms.includes("instagram") || post.platforms.includes("facebook"));
          const leadPlatform = post.platforms[0];

          return h.article
            .key(post.id)
            .class(
              "group flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3.5 transition-colors hover:border-zinc-300 dark:hover:border-zinc-700",
            )
            .children(
              h.div
                .class("flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between")
                .children(
                  h.div.class("flex min-w-0 flex-1 items-start gap-3").children(
                    h.span
                      .attr("aria-hidden", "true")
                      .class(
                        cx(
                          "mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold",
                          leadPlatform !== undefined
                            ? socialPlatformMeta[leadPlatform].badgeClass
                            : "border-border bg-sidebar text-muted-foreground",
                        ),
                      )
                      .children(
                        leadPlatform !== undefined
                          ? socialPlatformMeta[leadPlatform].shortLabel
                          : "P",
                      ),
                    h.button
                      .attrs({ type: "button" })
                      .class(
                        "min-w-0 flex-1 space-y-1 text-left cursor-pointer focus-visible:outline-none",
                      )
                      .on("click", options.onOpenPost(post.id))
                      .children(
                        h.div.class("flex flex-wrap items-center gap-2").children(
                          h.span
                            .class(
                              "truncate text-[14px] font-semibold tracking-[-0.01em] text-foreground group-hover:underline",
                            )
                            .children(post.title),
                          PealBadge(h, {
                            label: statusLabel[post.status],
                            tone: statusTone[post.status],
                          }),
                          showVerification &&
                            post.liveVerified &&
                            PealBadge(h, { label: "Live verified", tone: "success" }),
                          post.linkedAdCampaignId !== null &&
                            PealBadge(h, { label: "Meta Ad", tone: "lavender" }),
                        ),
                        showPreview &&
                          h.p
                            .class("line-clamp-1 text-[13px] text-muted-foreground")
                            .children(post.text),
                      ),
                  ),
                  h.div.class("flex shrink-0 flex-wrap items-center gap-2").children(
                    showSchedule &&
                      h.span
                        .class(
                          "inline-flex items-center rounded-md border border-border bg-sidebar px-2 py-1 text-xs tabular-nums text-muted-foreground",
                        )
                        .children(post.scheduledAtLabel),
                    canBoost &&
                      PealButton(h, {
                        children: ["Boost"],
                        onPress: options.onBoostPost(post.id),
                        size: "sm",
                        variant: "secondary",
                      }),
                    PealActionMenu(h, {
                      ariaLabel: `Actions for ${post.title}`,
                      items: buildMenuItems(post),
                      onClose: options.onCloseMenus,
                      onToggle: options.onToggleRowMenu(`post-${post.id}`),
                      open: options.openRowMenuId === `post-${post.id}`,
                    }),
                  ),
                ),
              (showPlatforms || (showVerification && post.liveVerifiedNote !== null)) &&
                h.div
                  .class("flex flex-wrap items-center justify-between gap-2 pl-0 sm:pl-11")
                  .children(
                    showPlatforms &&
                      h.div.class("flex flex-wrap items-center gap-1.5").children(
                        post.platforms.map((platform) =>
                          h.span
                            .key(`${post.id}-${platform}`)
                            .class(
                              `inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium ${socialPlatformMeta[platform].badgeClass}`,
                            )
                            .children(
                              h.span
                                .attr("aria-hidden", "true")
                                .class(
                                  `h-1.5 w-1.5 rounded-full ${socialPlatformMeta[platform].dotClass}`,
                                ),
                              socialPlatformMeta[platform].label,
                            ),
                        ),
                      ),
                    showVerification &&
                      post.liveVerifiedNote !== null &&
                      h.span
                        .class("text-xs text-emerald-700 dark:text-emerald-400")
                        .children(`✓ ${post.liveVerifiedNote}`),
                  ),
              post.status === "failed" &&
                post.failureReason !== null &&
                h.div
                  .class(
                    "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50/70 px-3.5 py-2.5 text-xs sm:ml-11 dark:border-red-900/50 dark:bg-red-950/30",
                  )
                  .children(
                    h.div
                      .class("space-y-0.5")
                      .children(
                        h.p
                          .class("font-medium text-red-800 dark:text-red-300")
                          .children("Draft saved"),
                        h.p.class("text-red-700 dark:text-red-300/90").children(post.failureReason),
                      ),
                    PealButton(h, {
                      children: ["Retry"],
                      onPress: options.onRetryFailedPost(post.id),
                      size: "sm",
                      variant: "primary",
                    }),
                  ),
            );
        }),
        h.div
          .class(
            "flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs text-muted-foreground",
          )
          .children(
            h.span
              .class("tabular-nums")
              .children(
                `${formatViewingCount(sorted.length, options.posts.length, "post")} · ${options.timezone}`,
              ),
          ),
      ),

    // Calendar Week view
    options.viewMode === "calendar" &&
      options.calendarRange === "week" &&
      (() => {
        const weekModel = computeWeekModel(
          options.calendarPeriodOffset ?? 0,
          options.useCurrentDate === true,
        );
        const postsByDay = new Map<SamplePost["dayOfWeek"], SamplePost[]>();
        for (const post of sorted) {
          const list = postsByDay.get(post.dayOfWeek);
          if (list !== undefined) {
            list.push(post);
          } else {
            postsByDay.set(post.dayOfWeek, [post]);
          }
        }

        return h.div.class("space-y-2").children(
          h.div
            .class(
              "flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground",
            )
            .children(
              h.div.class("flex items-center gap-2").children(
                h.span.class("font-medium text-foreground").children(weekModel.rangeLabel),
                options.onCalendarStep !== undefined &&
                  h.div
                    .attrs({ "aria-label": "Navigate weeks", role: "group" })
                    .class("inline-flex items-center rounded-md border border-border bg-card p-0.5")
                    .children(
                      h.button
                        .attrs({ "aria-label": "Previous week", type: "button" })
                        .class(
                          "h-6 rounded px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer",
                        )
                        .on("click", options.onCalendarStep(-1))
                        .children("‹"),
                      h.button
                        .attrs({ type: "button" })
                        .class(
                          "h-6 rounded px-2 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer",
                        )
                        .on("click", options.onCalendarStep(0))
                        .children("Today"),
                      h.button
                        .attrs({ "aria-label": "Next week", type: "button" })
                        .class(
                          "h-6 rounded px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer",
                        )
                        .on("click", options.onCalendarStep(1))
                        .children("›"),
                    ),
              ),
              h.span.class("tabular-nums").children(options.timezone),
            ),
          h.div
            .class(
              "grid grid-cols-1 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card md:grid-cols-2 lg:grid-cols-7 lg:divide-x lg:divide-y-0",
            )
            .children(
              weekModel.days.map(({ dateNumber, day, isToday }) => {
                const dayPosts = postsByDay.get(day) ?? [];

                return h.section
                  .key(day)
                  .class(cx("group/day flex min-h-56 flex-col p-2.5", isToday && "bg-sidebar/70"))
                  .children(
                    h.header.class("mb-2.5 flex items-center justify-between px-1").children(
                      h.div
                        .class("flex items-center gap-1.5")
                        .children(
                          h.span
                            .class(
                              cx(
                                "text-xs font-medium",
                                isToday ? "text-foreground" : "text-muted-foreground",
                              ),
                            )
                            .children(day),
                          h.span
                            .class(
                              cx(
                                "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-medium tabular-nums",
                                isToday
                                  ? "bg-primary text-primary-foreground"
                                  : "text-muted-foreground",
                              ),
                            )
                            .children(dateNumber),
                        ),
                      h.button
                        .attrs({ "aria-label": `Schedule post on ${day}`, type: "button" })
                        .class(
                          "inline-flex h-5 w-5 items-center justify-center rounded text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer",
                        )
                        .on("click", options.onCreateForDay(day))
                        .children("+"),
                    ),
                    dayPosts.length === 0 &&
                      h.button
                        .attrs({ "aria-label": `Add post on ${day}`, type: "button" })
                        .class(
                          "flex flex-1 items-center justify-center rounded-lg border border-dashed border-transparent py-6 text-[11px] text-muted-foreground/70 opacity-60 transition-all group-hover/day:opacity-100 hover:border-border hover:bg-sidebar hover:text-foreground cursor-pointer",
                        )
                        .on("click", options.onCreateForDay(day))
                        .children("+ Add"),
                    dayPosts.length > 0 &&
                      h.div.class("space-y-2").children(
                        dayPosts.map((post) =>
                          h.button
                            .key(post.id)
                            .attrs({ type: "button" })
                            .class(
                              "group w-full rounded-lg border border-border bg-background p-2.5 text-left transition-colors hover:border-zinc-300 hover:bg-sidebar/70 dark:hover:border-zinc-700 cursor-pointer",
                            )
                            .on("click", options.onOpenPost(post.id))
                            .children(
                              h.div
                                .class(
                                  "flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground",
                                )
                                .children(
                                  h.span
                                    .attr("aria-hidden", "true")
                                    .class(
                                      `h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass[post.status]}`,
                                    ),
                                  h.span.children(statusLabel[post.status]),
                                ),
                              h.p
                                .class(
                                  "mt-1.5 line-clamp-2 text-xs font-medium leading-snug text-foreground",
                                )
                                .children(post.title),
                              showSchedule &&
                                h.p
                                  .class("mt-1 text-[11px] tabular-nums text-muted-foreground")
                                  .children(post.scheduledAtLabel),
                              showPlatforms &&
                                h.div.class("mt-2 flex flex-wrap gap-1").children(
                                  post.platforms.map((platform) =>
                                    h.span
                                      .key(`cal-${post.id}-${platform}`)
                                      .class(
                                        "inline-flex items-center gap-1 rounded border border-border bg-sidebar px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground",
                                      )
                                      .children(
                                        h.span
                                          .attr("aria-hidden", "true")
                                          .class(
                                            `h-1.5 w-1.5 rounded-full ${socialPlatformMeta[platform].dotClass}`,
                                          ),
                                        socialPlatformMeta[platform].shortLabel,
                                      ),
                                  ),
                                ),
                            ),
                        ),
                      ),
                  );
              }),
            ),
        );
      })(),

    // Calendar Month view (7-column calendar grid)
    options.viewMode === "calendar" &&
      options.calendarRange === "month" &&
      (() => {
        const monthModel = computeMonthModel(
          options.calendarPeriodOffset ?? 0,
          options.useCurrentDate === true,
        );
        const postsByDateNumber = new Map<number, SamplePost[]>();
        const fallbackPostsByDay = new Map<SamplePost["dayOfWeek"], SamplePost[]>();
        for (const post of sorted) {
          const numMatch = MONTH_DAY_NUM_REGEX.exec(post.scheduledAtLabel);
          if (numMatch !== null) {
            const dayNum = Number(numMatch[1]);
            const bucket = postsByDateNumber.get(dayNum);
            if (bucket !== undefined) {
              bucket.push(post);
            } else {
              postsByDateNumber.set(dayNum, [post]);
            }
          } else {
            const bucket = fallbackPostsByDay.get(post.dayOfWeek);
            if (bucket !== undefined) {
              bucket.push(post);
            } else {
              fallbackPostsByDay.set(post.dayOfWeek, [post]);
            }
          }
        }

        return h.div.class("space-y-2").children(
          h.div
            .class(
              "flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground",
            )
            .children(
              h.div.class("flex items-center gap-2").children(
                h.span.class("font-medium text-foreground").children(monthModel.monthTitle),
                options.onCalendarStep !== undefined &&
                  h.div
                    .attrs({ "aria-label": "Navigate months", role: "group" })
                    .class("inline-flex items-center rounded-md border border-border bg-card p-0.5")
                    .children(
                      h.button
                        .attrs({ "aria-label": "Previous month", type: "button" })
                        .class(
                          "h-6 rounded px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer",
                        )
                        .on("click", options.onCalendarStep(-1))
                        .children("‹"),
                      h.button
                        .attrs({ type: "button" })
                        .class(
                          "h-6 rounded px-2 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer",
                        )
                        .on("click", options.onCalendarStep(0))
                        .children("Today"),
                      h.button
                        .attrs({ "aria-label": "Next month", type: "button" })
                        .class(
                          "h-6 rounded px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer",
                        )
                        .on("click", options.onCalendarStep(1))
                        .children("›"),
                    ),
              ),
              h.span
                .class("tabular-nums")
                .children(
                  `${formatViewingCount(sorted.length, options.posts.length, "post")} · ${options.timezone}`,
                ),
            ),
          h.div.class("overflow-hidden rounded-xl border border-border bg-card").children(
            h.div
              .class(
                "grid grid-cols-7 border-b border-border bg-sidebar text-center text-[11px] font-medium text-muted-foreground",
              )
              .children(
                DAY_ORDER.map((day) => h.div.key(`month-hdr-${day}`).class("py-2").children(day)),
              ),
            h.div.class("grid grid-cols-7 divide-x divide-y divide-border").children(
              monthModel.cells.map((cell) => {
                const cellDateNumber = cell.dateNumber;
                if (cellDateNumber === null) {
                  return h.div.key(cell.key).class("min-h-24 bg-sidebar/40 p-2");
                }

                const datedPosts = postsByDateNumber.get(cellDateNumber);
                const fallbackPosts =
                  cellDateNumber <= 7 ? fallbackPostsByDay.get(cell.dayOfWeek) : undefined;
                let matchingPosts: readonly SamplePost[];
                if (datedPosts !== undefined && fallbackPosts !== undefined) {
                  matchingPosts = [...datedPosts, ...fallbackPosts];
                } else {
                  matchingPosts = datedPosts ?? fallbackPosts ?? [];
                }

                return h.div
                  .key(cell.key)
                  .class(cx("flex min-h-24 flex-col gap-1 p-2", cell.isToday && "bg-sidebar/70"))
                  .children(
                    h.div.class("flex items-center justify-between").children(
                      h.span
                        .class(
                          cx(
                            "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-medium tabular-nums",
                            cell.isToday
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground",
                          ),
                        )
                        .children(String(cell.dateNumber)),
                      h.button
                        .attrs({
                          "aria-label": `Add post on ${monthModel.monthTitle} ${String(cell.dateNumber)}`,
                          type: "button",
                        })
                        .class(
                          "inline-flex h-5 w-5 items-center justify-center rounded text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer",
                        )
                        .on("click", options.onCreateForDay(cell.dayOfWeek))
                        .children("+"),
                    ),
                    ...matchingPosts
                      .slice(0, 3)
                      .map((post) =>
                        h.button
                          .key(`mcell-${cell.key}-${post.id}`)
                          .attrs({ type: "button" })
                          .class(
                            "w-full truncate rounded border border-border bg-background px-1.5 py-0.5 text-left text-[11px] font-medium text-foreground hover:border-zinc-400 dark:hover:border-zinc-600 cursor-pointer",
                          )
                          .on("click", options.onOpenPost(post.id))
                          .children(post.title),
                      ),
                    matchingPosts.length > 3 &&
                      h.span
                        .class("text-[10px] text-muted-foreground")
                        .children(`+${String(matchingPosts.length - 3)} more`),
                  );
              }),
            ),
          ),
        );
      })(),

    // Slide-over Composer drawer
    options.composerOpen &&
      (() => {
        const composerEvaluation = evaluateComposerDraft(
          options.composer.draft,
          options.composer.mediaAssets,
          options.composer.xLinkPostsBlockedOnCloud,
          options.composer.connections,
        );

        return h.div
          .attrs({
            "aria-label":
              options.composer.draft.editingPostId === null
                ? "New post composer"
                : "Edit post composer",
            "aria-modal": "true",
            role: "dialog",
          })
          .class("fixed inset-0 z-40 flex justify-end")
          .children(
            h.button
              .attrs({ "aria-label": "Close composer", type: "button" })
              .class("fixed inset-0 bg-zinc-100/60 backdrop-blur-md dark:bg-black/65")
              .on("click", options.onCloseComposer),
            h.div
              .class(
                "relative z-50 flex h-full w-full max-w-5xl flex-col border-l border-border bg-background shadow-2xl",
              )
              .children(
                h.header
                  .class(
                    "flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-6",
                  )
                  .children(
                    h.div
                      .class("flex items-center gap-2.5 text-[14px]")
                      .children(
                        h.button
                          .attrs({ type: "button" })
                          .class(
                            "font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer",
                          )
                          .on("click", options.onCloseComposer)
                          .children("Publish"),
                        h.span
                          .attr("aria-hidden", "true")
                          .class("text-zinc-300 dark:text-zinc-700")
                          .children("›"),
                        h.span
                          .class("font-semibold text-foreground")
                          .children(
                            options.composer.draft.editingPostId === null
                              ? "New post"
                              : "Edit post",
                          ),
                      ),
                    h.button
                      .attrs({ "aria-label": "Close composer drawer", type: "button" })
                      .class(
                        "inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer",
                      )
                      .on("click", options.onCloseComposer)
                      .children("×"),
                  ),
                h.div
                  .class("flex-1 overflow-y-auto px-5 py-6 md:px-7")
                  .children(ComposerView(h, options.composer, composerEvaluation)),
                ComposerStickyFooter(h, options.composer, composerEvaluation),
              ),
          );
      })(),
  );
};
