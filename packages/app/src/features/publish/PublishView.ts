import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import type { PealActionMenuItem } from "@peal/ui/app";
import {
  cx,
  pealActionMenu,
  pealBadge,
  pealButton,
  pealEmptyState,
  pealIcon,
  pealIcons,
  pealPlatformIcon,
  pealSelect,
  pealSettingsGroup,
  pealSettingsGroupItem,
  pealSettingsGroupRow,
  pealTable,
  pealTableRowClass,
  pealSegmented,
  pealTabs,
  pealToolbar,
  socialPlatformMeta,
} from "@peal/ui/app";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import {
  DEFAULT_LIST_PAGE_SIZE,
  isLongList,
  memoizeLast,
  selectListWindow,
  showMoreLabel,
} from "../../app/ListWindow.ts";
import {
  addCalendarDays,
  daysInCalendarMonth,
  formatDateKey,
  formatDateTimeInZone,
  localDateKeyInZone,
  scheduledEpochMsOf,
  zonedPartsOfEpochMs,
} from "../../app/ScheduleTime.ts";
import type { SectionNoticeContent } from "../../app/views/SectionNotice.ts";

export const PUBLISH_PAGE_SIZE = DEFAULT_LIST_PAGE_SIZE;
import type { ReviewPart, ReviewTarget } from "../../state/ReviewContent.ts";
import type {
  PostStatus,
  SampleConnection,
  SampleMediaAsset,
  SamplePost,
  SampleQueueSlot,
  SampleReviewBatchSummary,
} from "../../state/WorkspaceData.ts";
import type { ComposerViewOptions } from "../composer/ComposerView.ts";
import {
  composerStickyFooter,
  composerView,
  evaluateComposerFromOptions,
} from "../composer/ComposerView.ts";
import { tikTokApprovalConsent } from "../composer/TikTokConsent.ts";
import { resolveReviewParts } from "../review/ExternalReviewView.ts";
import type { ReviewMediaItem } from "../review/PostVersions.ts";
import { missingReviewMedia, renderPostVersions } from "../review/PostVersions.ts";
import { formatFirstCommentLines } from "./FirstCommentDisplay.ts";

export type PublishViewMode = "list" | "calendar" | "queue";
type CalendarRange = "week" | "month";
type PublishStatusFilter = "all" | PostStatus;
type PublishPlatformFilter = "all" | SocialPlatform;
type PublishSort = "soonest" | "latest";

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

const resolveCalendarTodayKey = (useCurrentDate: boolean, timezone: string): string => {
  const anchorMs = useCurrentDate
    ? Effect.runSync(Clock.currentTimeMillis)
    : DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-16T12:00:00Z"));
  const todayParts = zonedPartsOfEpochMs(anchorMs, timezone);

  return formatDateKey(todayParts);
};

const parseCalendarTodayParts = (todayDateKey: string) => {
  const [yearPart, monthPart, dayPart] = todayDateKey.split("-");
  const year = Number(yearPart);
  const month = Number(monthPart);
  const day = Number(dayPart);
  const valid =
    Number.isInteger(year) &&
    Number.isInteger(month) &&
    Number.isInteger(day) &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= 31;
  const resolvedYear = valid ? year : 2026;
  const resolvedMonth = valid ? month : 12;
  const resolvedDay = valid ? day : 16;
  const { weekDay } = DateTime.toPartsUtc(
    DateTime.makeUnsafe({
      day: resolvedDay,
      hour: 12,
      minute: 0,
      month: resolvedMonth,
      second: 0,
      year: resolvedYear,
    }),
  );

  return { day: resolvedDay, month: resolvedMonth, weekDay, year: resolvedYear };
};

const computeWeekModel = (offsetWeeks: number, todayDateKey: string) => {
  const todayParts = parseCalendarTodayParts(todayDateKey);
  const monday = addCalendarDays(todayParts, -((todayParts.weekDay + 6) % 7) + offsetWeeks * 7);

  const days = DAY_ORDER.map((day, index) => {
    const date = addCalendarDays(monday, index);
    const isToday =
      date.year === todayParts.year &&
      date.month === todayParts.month &&
      date.day === todayParts.day;

    return {
      dateKey: formatDateKey(date),
      dateNumber: String(date.day),
      day,
      isToday,
      month: date.month,
      year: date.year,
    };
  });

  const first = days[0];
  const last = days[6];
  const startMonth = MONTH_SHORT_NAMES[(first?.month ?? 12) - 1] ?? "Dec";
  const endMonth = MONTH_SHORT_NAMES[(last?.month ?? 12) - 1] ?? "Dec";
  let rangeLabel = "Dec 14–20, 2026";
  if (first !== undefined && last !== undefined) {
    rangeLabel =
      first.month === last.month
        ? `${startMonth} ${first.dateNumber}–${last.dateNumber}, ${String(last.year)}`
        : `${startMonth} ${first.dateNumber}–${endMonth} ${last.dateNumber}, ${String(last.year)}`;
  }

  return { days, rangeLabel };
};

/** Whole weeks between the week holding today and the week holding `dateKey`. */
const weekOffsetOf = (dateKey: string, todayDateKey: string): number => {
  const mondayMsOf = (key: string): number => {
    const { day, month, weekDay, year } = parseCalendarTodayParts(key);
    const monday = addCalendarDays({ day, month, year }, -((weekDay + 6) % 7));

    return DateTime.toEpochMillis(
      DateTime.makeUnsafe({ day: monday.day, month: monday.month, year: monday.year }),
    );
  };

  return Math.round((mondayMsOf(dateKey) - mondayMsOf(todayDateKey)) / 604_800_000);
};

const computeMonthModel = (offsetMonths: number, todayDateKey: string) => {
  const todayParts = parseCalendarTodayParts(todayDateKey);
  const totalMonths = todayParts.year * 12 + (todayParts.month - 1) + offsetMonths;
  const year = Math.floor(totalMonths / 12);
  const month = (((totalMonths % 12) + 12) % 12) + 1;
  const totalDays = daysInCalendarMonth(year, month);
  const firstDayParts = DateTime.toPartsUtc(
    DateTime.makeUnsafe({ day: 1, hour: 12, minute: 0, month, second: 0, year }),
  );
  const leadingBlanks = (firstDayParts.weekDay + 6) % 7;
  const trailingBlanks = (7 - ((leadingBlanks + totalDays) % 7)) % 7;
  const monthTitle = `${MONTH_FULL_NAMES[month - 1] ?? "December"} ${String(year)}`;

  const cells: readonly {
    readonly dateKey: string | null;
    readonly dateNumber: number | null;
    readonly dayOfWeek: SamplePost["dayOfWeek"];
    readonly isToday: boolean;
    readonly key: string;
  }[] = [
    ...globalThis.Array.from({ length: leadingBlanks }, (_, index) => ({
      dateKey: null,
      dateNumber: null,
      dayOfWeek: DAY_ORDER[index % 7] ?? "Mon",
      isToday: false,
      key: `blank-lead-${String(index)}`,
    })),
    ...globalThis.Array.from({ length: totalDays }, (_, index) => {
      const dateNumber = index + 1;
      const dayOfWeek = DAY_ORDER[(leadingBlanks + index) % 7] ?? "Mon";
      const isToday =
        year === todayParts.year && month === todayParts.month && dateNumber === todayParts.day;

      return {
        dateKey: formatDateKey({ day: dateNumber, month, year }),
        dateNumber,
        dayOfWeek,
        isToday,
        key: `day-${String(year)}-${String(month)}-${String(dateNumber)}`,
      };
    }),
    ...globalThis.Array.from({ length: trailingBlanks }, (_, index) => ({
      dateKey: null,
      dateNumber: null,
      dayOfWeek: DAY_ORDER[(leadingBlanks + totalDays + index) % 7] ?? "Sun",
      isToday: false,
      key: `blank-trail-${String(index)}`,
    })),
  ];

  return { cells, monthTitle };
};

const statusLabel: Readonly<Record<PostStatus, string>> = {
  approved: "Approved",
  draft: "Draft",
  failed: "Failed",
  inReview: "In review",
  published: "Published",
  scheduled: "Scheduled",
};

const statusFilterOrder: readonly PostStatus[] = [
  "draft",
  "inReview",
  "approved",
  "scheduled",
  "published",
  "failed",
];

const statusDotClass: Readonly<Record<PostStatus, string>> = {
  approved: "bg-teal-500",
  draft: "bg-gray-400",
  failed: "bg-red-500",
  inReview: "bg-[#9278f5]",
  published: "bg-emerald-500",
  scheduled: "bg-[#415eee]",
};

const displayScheduleLabel = (post: SamplePost, timezone: string): string => {
  if (post.scheduledAt !== undefined && post.scheduledAt !== null) {
    return formatDateTimeInZone(post.scheduledAt, timezone, post.scheduledAtLabel);
  }

  return post.status === "approved" && post.scheduledAtLabel === "Draft"
    ? "Not scheduled"
    : post.scheduledAtLabel;
};

/** Clock time alone, for places where the day is already the column. */
const scheduleTimeLabel = (post: SamplePost, timezone: string): string =>
  displayScheduleLabel(post, timezone).split(" · ").at(-1) ?? "";

export interface PublishRowActions<M> {
  readonly onBoostPost: (postId: string) => M;
  readonly onCloseMenus: M;
  readonly onDeletePost: (postId: string) => M;
  readonly onDuplicatePost: (postId: string) => M;
  readonly onOpenPost: (postId: string) => M;
  readonly onRetryFailedPost: (postId: string) => M;
  readonly onReviewPost?: (postId: string, decision: "approved" | "changesRequested") => M;
  readonly onToggleRowMenu: (rowId: string) => M;
}

interface PublishViewOptions<M> {
  /** Shown instead of "No posts yet", or above an empty calendar, when the posts haven't loaded. */
  readonly notice?: SectionNoticeContent<M>;
  readonly calendarPeriodOffset?: number;
  readonly calendarRange: CalendarRange;
  readonly composer: ComposerViewOptions<M>;
  readonly composerOpen: boolean;
  readonly onAddQueueSlot?: M;
  readonly onBoostPost: (postId: string) => M;
  readonly onCalendarStep?: (delta: -1 | 0 | 1) => M;
  readonly onChangePlatformFilter: (platform: PublishPlatformFilter) => M;
  readonly onChangeQueueSlotDay?: (dayOfWeek: number) => M;
  readonly onChangeQueueSlotTime?: (time: string) => M;
  readonly onChangeSearchQuery: (query: string) => M;
  readonly onChangeSort: (sort: PublishSort) => M;
  readonly onChangeStatusFilter: (status: PublishStatusFilter) => M;
  readonly onClearFilters: M;
  readonly onCloseComposer: M;
  readonly onCloseMenus: M;
  readonly onCreateForDate: (dateIso: string) => M;
  readonly onCreatePost: M;
  readonly onDeletePost: (postId: string) => M;
  readonly onDuplicatePost: (postId: string) => M;
  readonly onLoadMore?: M;
  readonly onOpenPost: (postId: string) => M;
  readonly onRemoveQueueSlot?: (dayOfWeek: number, time: string) => M;
  readonly onRequestComposerDismiss?: M;
  readonly onRetryFailedPost: (postId: string) => M;
  readonly onReviewPost?: (postId: string, decision: "approved" | "changesRequested") => M;
  readonly onRevokeReviewBatch?: (reviewBatchId: string) => M;
  /** `periodOffset` counts weeks or months from today; it defaults to the current period. */
  readonly onSelectCalendarRange: (range: CalendarRange, periodOffset?: number) => M;
  readonly onSelectViewMode: (view: PublishViewMode) => M;
  readonly onShareReviewBatch?: M;
  readonly onToggleRowMenu: (rowId: string) => M;
  readonly openRowMenuId: string | null;
  readonly pinnedPostId?: string | null;
  readonly platformFilter: PublishPlatformFilter;
  readonly posts: readonly SamplePost[];
  readonly queueSlotDayDraft?: number;
  readonly queueSlotTimeDraft?: string;
  readonly queueSlots?: readonly SampleQueueSlot[];
  readonly reviewBatches?: readonly SampleReviewBatchSummary[];
  /** Files that posts in review use and the media library list left out. */
  readonly reviewMedia?: readonly SampleMediaAsset[];
  /** Optional stable action table for `h.lazy` row memoization across renders. */
  readonly rowActions?: PublishRowActions<M>;
  readonly searchQuery: string;
  readonly sort: PublishSort;
  readonly statusFilter: PublishStatusFilter;
  readonly timezone: string;
  readonly useCurrentDate?: boolean;
  readonly viewMode: PublishViewMode;
  readonly visibleCount?: number;
}

const isPublishStatusFilter = (value: string): value is PublishStatusFilter =>
  value === "all" ||
  value === "draft" ||
  value === "inReview" ||
  value === "approved" ||
  value === "scheduled" ||
  value === "published" ||
  value === "failed";

const isPublishPlatformFilter = (value: string): value is PublishPlatformFilter =>
  value === "all" || allSocialPlatforms.some((platform) => platform === value);

const isPublishSort = (value: string): value is PublishSort =>
  value === "soonest" || value === "latest";

/** Orders posts by date. Posts without one come last, in the order of the list. */
export const compareScheduledOrder = (
  left: SamplePost,
  right: SamplePost,
  direction: "asc" | "desc",
): number => {
  const sign = direction === "asc" ? 1 : -1;
  const leftMs = scheduledEpochMsOf(left.scheduledAt);
  const rightMs = scheduledEpochMsOf(right.scheduledAt);

  if (leftMs !== null && rightMs !== null) {
    return (leftMs - rightMs) * sign;
  }

  if (leftMs !== null) {
    return -1;
  }

  if (rightMs !== null) {
    return 1;
  }

  return (left.sortOrder - right.sortOrder) * sign;
};

const groupPostsByLocalDate = (
  posts: readonly SamplePost[],
  timezone: string,
): ReadonlyMap<string, readonly SamplePost[]> => {
  const postsByDate = new Map<string, SamplePost[]>();
  for (const post of posts) {
    const dateKey = localDateKeyInZone(post.scheduledAt, timezone);
    if (dateKey === null) {
      continue;
    }
    const bucket = postsByDate.get(dateKey);
    if (bucket !== undefined) {
      bucket.push(post);
    } else {
      postsByDate.set(dateKey, [post]);
    }
  }

  return postsByDate;
};

const calendarStepClass =
  "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-300 dark:hover:bg-obsidian-800 dark:hover:text-white";

const renderCalendarToolbar = <M>(
  h: Html.H<M>,
  config: {
    readonly onCalendarStep: ((delta: -1 | 0 | 1) => M) | undefined;
    readonly onSelectRange: (range: CalendarRange) => M;
    readonly range: CalendarRange;
    readonly timezone: string;
    readonly title: string;
  },
) =>
  h.div.class("flex flex-wrap items-center justify-between gap-x-4 gap-y-2").children(
    h.div.class("flex flex-wrap items-center gap-x-3 gap-y-1").children(
      h.h2
        .class("min-w-40 text-base tabular-nums text-gray-950 dark:text-white")
        .children(config.title),
      config.onCalendarStep !== undefined &&
        h.div
          .attrs({ "aria-label": `Change ${config.range}`, role: "group" })
          .class("inline-flex items-center")
          .children(
            h.button
              .attrs({
                "aria-label": `Previous ${config.range}`,
                "data-slot": "icon-button",
                type: "button",
              })
              .class(calendarStepClass)
              .on("click", config.onCalendarStep(-1))
              .children(pealIcon(h, pealIcons.chevronLeft, "h-4 w-4")),
            h.button
              .attrs({
                "aria-label": `Next ${config.range}`,
                "data-slot": "icon-button",
                type: "button",
              })
              .class(calendarStepClass)
              .on("click", config.onCalendarStep(1))
              .children(pealIcon(h, pealIcons.chevronRight, "h-4 w-4")),
            pealButton(h, {
              children: ["Today"],
              onPress: config.onCalendarStep(0),
              size: "sm",
              variant: "ghost",
            }),
          ),
    ),
    h.div.class("flex items-center gap-4 text-sm text-gray-500 dark:text-obsidian-400").children(
      h.span.class("max-sm:hidden").children(config.timezone),
      pealSegmented(h, {
        ariaLabel: "Calendar range",
        items: [
          { children: ["Week"], id: "week" },
          { children: ["Month"], id: "month" },
        ],
        onSelect: config.onSelectRange,
        value: config.range,
      }),
    ),
  );

const sortPosts = (posts: readonly SamplePost[], sort: PublishSort): readonly SamplePost[] =>
  posts.toSorted((left, right) =>
    compareScheduledOrder(left, right, sort === "soonest" ? "asc" : "desc"),
  );

interface PostReview {
  readonly mediaById: ReadonlyMap<string, ReviewMediaItem>;
  readonly missingMedia: readonly string[];
  readonly shared: readonly ReviewPart[];
  readonly targets: readonly ReviewTarget[] | undefined;
}

/** Everything a reviewer has to see on the card of a post waiting for review. */
const resolvePostReview = (
  post: SamplePost,
  connections: readonly SampleConnection[],
  mediaAssets: readonly SampleMediaAsset[],
): PostReview => {
  const mediaById = new Map<string, ReviewMediaItem>(
    mediaAssets.map((asset) => [asset.id, { ...asset, fileName: asset.filename }]),
  );
  const handles = new Map(connections.map((connection) => [connection.id, connection.handle]));
  const targets = post.reviewContent?.targets.map((target) => {
    const handle = handles.get(target.accountId);

    return handle !== undefined ? { ...target, accountLabel: handle } : target;
  });
  const shared = resolveReviewParts(post, post.reviewContent?.parts);

  return {
    mediaById,
    missingMedia: targets !== undefined ? missingReviewMedia(shared, targets, mediaById) : [],
    shared,
    targets,
  };
};

const renderPostCardReview = <M>(h: Html.H<M>, post: SamplePost, review: PostReview) =>
  h.div.class("space-y-3").children(
    renderPostVersions(h, {
      keyPrefix: `card-${post.id}`,
      mediaById: review.mediaById,
      post,
      shared: review.shared,
      targets: review.targets,
    }),
    Array.isReadonlyArrayNonEmpty(review.missingMedia) &&
      h.p
        .class("text-xs text-red-700 dark:text-red-300")
        .children(
          "Some media in this post can't be shown here, so it can't be approved yet. Check it in Media.",
        ),
  );

const renderFirstComment = <M>(
  h: Html.H<M>,
  post: SamplePost,
  connections: readonly SampleConnection[],
) => {
  const lines = formatFirstCommentLines({
    connections,
    firstComment: post.firstComment,
    platforms: post.platforms,
    targetFirstComments: post.targetFirstComments,
    targetIdByKey: post.targetIdByKey,
  });

  return (
    lines.length > 0 &&
    h.div
      .class("space-y-1 text-sm break-words text-gray-500 dark:text-obsidian-300")
      .children(lines.map((line) => h.p.key(`fc-${post.id}-${line.key}`).children(line.formatted)))
  );
};

const UNCONFIRMED_RETRY_NOTICE = "Check there before you post it again, or it may go out twice.";

const failureReasonOf = (post: SamplePost): string => {
  const canRetry = post.canRetry !== false;
  const reason = post.failureReason?.trim() ?? "";
  if (reason.length === 0) {
    return canRetry
      ? "Publishing failed. Your draft is saved."
      : `The network didn't confirm this post. ${UNCONFIRMED_RETRY_NOTICE}`;
  }

  return !canRetry && !/before (?:reposting|you (?:retry|post it again))/iu.test(reason)
    ? `${reason} ${UNCONFIRMED_RETRY_NOTICE}`
    : reason;
};

const renderPostFailure = <M>(h: Html.H<M>, actions: PublishRowActions<M>, post: SamplePost) =>
  h.div.class("flex flex-wrap items-center justify-between gap-3 px-4 pb-3 text-sm").children(
    h.p.class("text-red-600 dark:text-red-400").children(failureReasonOf(post)),
    post.canRetry !== false &&
      pealButton(h, {
        children: ["Retry"],
        onPress: actions.onRetryFailedPost(post.id),
        size: "sm",
        variant: "secondary",
      }),
  );

/** The whole post and the decision on it. Nobody can approve what isn't on screen. */
const renderPostDecision = <M>(
  h: Html.H<M>,
  actions: PublishRowActions<M>,
  post: SamplePost,
  review: PostReview,
  connections: readonly SampleConnection[],
) =>
  h.div.class("space-y-4 px-4 pb-4").children(
    renderPostCardReview(h, post, review),
    renderFirstComment(h, post, connections),
    actions.onReviewPost !== undefined && tikTokApprovalConsent(h, review.targets),
    actions.onReviewPost !== undefined &&
      h.div.class("flex flex-wrap items-center gap-2").children(
        pealButton(h, {
          children: ["Approve"],
          disabled: Array.isReadonlyArrayNonEmpty(review.missingMedia),
          focusableWhenDisabled: true,
          onPress: actions.onReviewPost(post.id, "approved"),
          size: "sm",
          variant: "primary",
        }),
        pealButton(h, {
          children: ["Request changes"],
          onPress: actions.onReviewPost(post.id, "changesRequested"),
          size: "sm",
          variant: "secondary",
        }),
      ),
  );

const EMPTY_CONNECTIONS: readonly SampleConnection[] = [];
const EMPTY_MEDIA_ASSETS: readonly SampleMediaAsset[] = [];

/** The server refuses edits to a post that went out, or that may have. */
const isSentPost = (post: SamplePost): boolean =>
  post.status === "published" || post.canRetry === false;

const buildPostMenuItems = <M>(
  actions: PublishRowActions<M>,
  post: SamplePost,
): readonly PealActionMenuItem<M>[] => {
  const canBoost =
    post.status === "published" &&
    (post.platforms.includes("instagram") || post.platforms.includes("facebook"));

  return [
    ...(post.status === "approved"
      ? [{ id: "schedule", label: "Schedule post", onSelect: actions.onOpenPost(post.id) }]
      : []),
    {
      id: "edit",
      label: isSentPost(post) ? "View post" : "Edit post",
      onSelect: actions.onOpenPost(post.id),
    },
    {
      id: "duplicate",
      label: "Duplicate as draft",
      onSelect: actions.onDuplicatePost(post.id),
    },
    ...(canBoost
      ? [{ id: "boost", label: "Boost as Meta Ad", onSelect: actions.onBoostPost(post.id) }]
      : []),
    // Peal can't take a post off a network, so a published one stays listed.
    ...(post.status === "published"
      ? []
      : [
          {
            danger: true,
            id: "delete",
            label: "Delete post",
            onSelect: actions.onDeletePost(post.id),
          },
        ]),
  ];
};

const PUBLISH_GRID_CLASS =
  "md:grid-cols-[minmax(0,1fr)_5.5rem_6rem_9rem_2rem] xl:grid-cols-[minmax(0,1fr)_6rem_9rem_10rem_2rem]";

/** States that need someone get a badge. The rest is plain text. */
const renderPostStatus = <M>(h: Html.H<M>, post: SamplePost) =>
  post.status === "failed" || post.status === "inReview"
    ? pealBadge(h, {
        label: statusLabel[post.status],
        tone: post.status === "failed" ? "danger" : "lavender",
      })
    : h.span
        .class("inline-flex items-center gap-1.5 text-gray-500 dark:text-obsidian-300")
        .children(
          statusLabel[post.status],
          post.liveVerified &&
            h.span
              .attr("title", post.liveVerifiedNote ?? "Live verified")
              .children(
                pealIcon(h, pealIcons.check, "h-3.5 w-3.5"),
                h.span.class("sr-only").children("Live verified"),
              ),
        );

const renderPlatformIcons = <M>(
  h: Html.H<M>,
  keyPrefix: string,
  platforms: readonly SocialPlatform[],
  className: string,
) =>
  h.span.class(cx("flex flex-wrap gap-2", className)).children(
    platforms.map((platform) =>
      h.span
        .key(`${keyPrefix}-${platform}`)
        .attrs({
          "aria-label": socialPlatformMeta[platform].label,
          role: "img",
          title: socialPlatformMeta[platform].label,
        })
        .children(pealPlatformIcon(h, platform)),
    ),
  );

const renderLazyPostRow = <M>(
  h: Html.H<M>,
  post: SamplePost,
  actions: PublishRowActions<M>,
  menuOpen: boolean,
  timezone: string,
  connections: readonly SampleConnection[],
  reviewMedia: readonly SampleMediaAsset[],
  mediaAssets: readonly SampleMediaAsset[],
) =>
  h.article.key(post.id).children(
    h.div.class(pealTableRowClass(PUBLISH_GRID_CLASS)).children(
      h.button
        .attrs({ type: "button" })
        .attr("title", post.title)
        .class(
          "min-w-0 flex-1 cursor-pointer truncate rounded-sm text-left font-medium text-gray-950 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-3 dark:text-white",
        )
        .on("click", actions.onOpenPost(post.id))
        .children(post.title),
      h.div.class("order-last flex justify-end").children(
        pealActionMenu(h, {
          ariaLabel: `Actions for ${post.title}`,
          items: buildPostMenuItems(actions, post),
          // Two posts can have the same title.
          key: `post-menu-${post.id}`,
          onClose: actions.onCloseMenus,
          onToggle: actions.onToggleRowMenu(`post-${post.id}`),
          open: menuOpen,
        }),
      ),
      h.div
        .class("order-last flex w-full flex-wrap items-center gap-x-4 gap-y-1 md:contents")
        .children(
          h.div.children(renderPostStatus(h, post)),
          renderPlatformIcons(
            h,
            `row-plat-${post.id}`,
            post.platforms,
            "text-gray-700 dark:text-obsidian-100",
          ),
          h.span
            .class("tabular-nums text-gray-500 dark:text-obsidian-300")
            .children(displayScheduleLabel(post, timezone)),
        ),
    ),
    post.status === "inReview" &&
      renderPostDecision(
        h,
        actions,
        post,
        resolvePostReview(post, connections, [...reviewMedia, ...mediaAssets]),
        connections,
      ),
    post.status === "failed" && renderPostFailure(h, actions, post),
  );

const renderLazyPostTable = <M>(
  h: Html.H<M>,
  _cacheKey: string,
  sorted: readonly SamplePost[],
  visibleCount: number,
  pinnedPostId: string | null,
  actions: PublishRowActions<M>,
  openRowMenuId: string | null,
  timezone: string,
  connections: readonly SampleConnection[],
  reviewMedia: readonly SampleMediaAsset[],
  mediaAssets: readonly SampleMediaAsset[],
  onLoadMore: M | undefined,
) => {
  const visible = selectListWindow(sorted, visibleCount, pinnedPostId);

  return pealTable(h, {
    children: visible.map((post) => {
      const isInReview = post.status === "inReview";

      return h.lazy(
        renderLazyPostRow<M>,
        post,
        actions,
        openRowMenuId === `post-${post.id}`,
        timezone,
        isInReview ? connections : EMPTY_CONNECTIONS,
        isInReview ? reviewMedia : EMPTY_MEDIA_ASSETS,
        isInReview ? mediaAssets : EMPTY_MEDIA_ASSETS,
      );
    }),
    columns: [
      { label: "Post" },
      { label: "Status" },
      { label: "Networks" },
      { label: "Date" },
      { label: "" },
    ],
    ...(visible.length < sorted.length && onLoadMore !== undefined
      ? {
          footer: [
            pealButton(h, {
              children: [showMoreLabel(visible.length, sorted.length)],
              key: "publish-show-more",
              onPress: onLoadMore,
              size: "sm",
              variant: "ghost",
            }),
          ],
        }
      : {}),
    gridClassName: PUBLISH_GRID_CLASS,
  });
};

const selectVisiblePosts = memoizeLast(
  (
    posts: readonly SamplePost[],
    query: string,
    statusFilter: PublishStatusFilter,
    platformFilter: PublishPlatformFilter,
    sort: PublishSort,
  ): readonly SamplePost[] => {
    const filtered = posts.filter((post) => {
      if (statusFilter !== "all" && post.status !== statusFilter) {
        return false;
      }

      if (platformFilter !== "all" && !post.platforms.includes(platformFilter)) {
        return false;
      }

      if (query.length > 0) {
        const platformText = post.platforms
          .map((platform) => socialPlatformMeta[platform].label)
          .join(" ");
        const haystack = `${post.title} ${post.text} ${platformText} ${statusLabel[post.status]}`;

        if (!haystack.toLowerCase().includes(query)) {
          return false;
        }
      }

      return true;
    });

    return sortPosts(filtered, sort);
  },
);

const groupPostsByLocalDateMemo = memoizeLast(groupPostsByLocalDate);

const renderLazyCalendarWeek = <M>(
  h: Html.H<M>,
  _cacheKey: string,
  sorted: readonly SamplePost[],
  calendarPeriodOffset: number,
  todayDateKey: string,
  timezone: string,
  onCalendarStep: ((delta: -1 | 0 | 1) => M) | undefined,
  onCreateForDate: (dateIso: string) => M,
  onOpenPost: (postId: string) => M,
  onSelectCalendarRange: (range: CalendarRange) => M,
) => {
  const weekModel = computeWeekModel(calendarPeriodOffset, todayDateKey);
  const postsByDate = groupPostsByLocalDateMemo(sorted, timezone);

  return h.div.class("space-y-4").children(
    renderCalendarToolbar(h, {
      onCalendarStep,
      onSelectRange: onSelectCalendarRange,
      range: "week",
      timezone,
      title: weekModel.rangeLabel,
    }),
    h.div
      .class(
        "grid grid-cols-1 divide-y divide-border overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-obsidian-700 dark:bg-obsidian-900 lg:min-h-[max(28rem,calc(100dvh-20rem))] lg:grid-cols-7 lg:divide-x lg:divide-y-0",
      )
      .children(
        weekModel.days.map(({ dateKey, dateNumber, day, isToday }) => {
          const dayPosts = postsByDate.get(dateKey) ?? [];

          return h.section
            .key(dateKey)
            .attrs(isToday ? { "aria-current": "date" } : {})
            .class(
              cx(
                "group/day flex min-w-0 flex-col p-2.5",
                isToday && "bg-gray-50 dark:bg-obsidian-800/50",
              ),
            )
            .children(
              h.header.class("flex items-center justify-between px-1 lg:mb-2.5").children(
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
                          isToday ? "bg-primary text-primary-foreground" : "text-muted-foreground",
                        ),
                      )
                      .children(dateNumber),
                  ),
                h.button
                  .attrs({
                    "aria-label": `Schedule post on ${dateKey}`,
                    "data-slot": "icon-button",
                    type: "button",
                  })
                  .class(
                    "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-gray-200/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-obsidian-700",
                  )
                  .on("click", onCreateForDate(dateKey))
                  .children(pealIcon(h, pealIcons.plus, "h-3.5 w-3.5")),
              ),
              dayPosts.length > 0 &&
                h.div.class("mt-2 space-y-2 lg:mt-0").children(
                  dayPosts.map((post) =>
                    renderCalendarDayPostCard(h, {
                      key: post.id,
                      onOpenPost,
                      platformKeyPrefix: `cal-${post.id}`,
                      post,
                      timezone,
                      variant: "week",
                    }),
                  ),
                ),
            );
        }),
      ),
  );
};

const renderCalendarDayPostCard = <M>(
  h: Html.H<M>,
  params: {
    readonly key: string;
    readonly onOpenPost: (postId: string) => M;
    readonly platformKeyPrefix: string;
    readonly post: SamplePost;
    readonly timezone: string;
    readonly variant: "week" | "agenda";
  },
) => {
  const { post, variant } = params;
  const isWeek = variant === "week";
  const label = statusLabel[post.status];

  return h.button
    .key(params.key)
    .attrs({ type: "button" })
    .class(
      isWeek
        ? "w-full cursor-pointer rounded-xl border border-border bg-card p-2.5 text-left transition-colors hover:border-gray-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:border-obsidian-500"
        : "flex w-full cursor-pointer flex-col gap-1.5 px-4 py-3 text-left transition-colors hover:bg-gray-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:hover:bg-obsidian-800/40",
    )
    .on("click", params.onOpenPost(post.id))
    .children(
      h.span
        .class(
          isWeek
            ? "flex items-center justify-between gap-2 text-[11px] text-muted-foreground"
            : "flex w-full items-center justify-between gap-2 text-[11px] text-muted-foreground",
        )
        .children(
          isWeek
            ? h.span
                .attr("title", label)
                .class("inline-flex min-w-0 items-center gap-1.5")
                .children(
                  h.span
                    .attrs({ "aria-hidden": "true", title: label })
                    .class(`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass[post.status]}`),
                  h.span.class("truncate lg:max-[86rem]:sr-only").children(label),
                )
            : h.span
                .class("inline-flex items-center gap-1.5")
                .children(
                  h.span
                    .attr("aria-hidden", "true")
                    .class(`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass[post.status]}`),
                  label,
                ),
          h.span.class("shrink-0 tabular-nums").children(scheduleTimeLabel(post, params.timezone)),
        ),
      h.span
        .class(
          isWeek
            ? "mt-1.5 line-clamp-2 text-xs leading-snug break-words text-foreground"
            : "text-sm text-foreground",
        )
        .children(post.title),
      renderPlatformIcons(
        h,
        params.platformKeyPrefix,
        post.platforms,
        cx("text-muted-foreground", isWeek && "mt-2"),
      ),
    );
};

const QUEUE_DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const resolveQueueSlotHint = (
  slots: readonly SampleQueueSlot[],
  dayDraft: number,
  trimmedTime: string,
): string | null => {
  if (!/^\d{2}:\d{2}$/u.test(trimmedTime)) {
    return "Choose a time";
  }

  return slots.some((slot) => slot.dayOfWeek === dayDraft && slot.time === trimmedTime)
    ? "This slot exists"
    : null;
};

const slotKeyOf = (slot: SampleQueueSlot): string => `${String(slot.dayOfWeek)}-${slot.time}`;

const renderQueueSlot = <M>(
  h: Html.H<M>,
  slot: SampleQueueSlot,
  onRemove: ((dayOfWeek: number, time: string) => M) | undefined,
) => {
  const label = `${QUEUE_DAY_LABELS[slot.dayOfWeek] ?? "Mon"} ${slot.time}`;

  return h.li
    .key(`qslot-${slotKeyOf(slot)}`)
    .class(
      "inline-flex h-8 items-center gap-1 rounded-full bg-gray-100 pr-1.5 pl-3 text-sm tabular-nums text-gray-950 dark:bg-obsidian-700 dark:text-white",
    )
    .children(
      label,
      onRemove !== undefined &&
        h.button
          .attrs({
            "aria-label": `Remove ${label}`,
            "data-slot": "filter-chip-remove",
            type: "button",
          })
          .class(
            "relative inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-200 hover:text-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 dark:text-obsidian-300 dark:hover:bg-obsidian-600 dark:hover:text-white",
          )
          .on("click", onRemove(slot.dayOfWeek, slot.time))
          .children(pealIcon(h, pealIcons.x, "h-3 w-3")),
    );
};

const renderQueueSlotForm = <M>(h: Html.H<M>, options: PublishViewOptions<M>, onAdd: M) => {
  const { onChangeQueueSlotDay, onChangeQueueSlotTime } = options;
  const dayDraft = options.queueSlotDayDraft ?? 1;
  const timeDraft = options.queueSlotTimeDraft ?? "09:00";
  const hint = resolveQueueSlotHint(options.queueSlots ?? [], dayDraft, timeDraft.trim());

  return h.div.class("flex flex-wrap items-center gap-2").children(
    pealSelect(h, {
      className: "w-24",
      hideLabel: true,
      id: "queue-slot-day",
      label: "Queue slot day",
      onChange: (value) => {
        const parsed = Number(value);

        return onChangeQueueSlotDay !== undefined && !Number.isNaN(parsed)
          ? onChangeQueueSlotDay(parsed)
          : undefined;
      },
      options: QUEUE_DAY_LABELS.map((label, index) => ({ label, value: String(index) })),
      value: String(dayDraft),
    }),
    h.input
      .attrs({
        "aria-describedby": hint !== null ? "queue-slot-hint" : undefined,
        "aria-label": "Queue slot time",
        "data-slot": "input",
        id: "queue-slot-time",
        type: "time",
      })
      .class(
        "h-10 rounded-xl border border-gray-200 bg-white px-3 text-sm tabular-nums text-gray-950 shadow-xs focus:border-blue-400 focus:outline-none focus:ring-[3px] focus:ring-blue-500/15 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-white",
      )
      .value(timeDraft)
      .on("input", ({ value }) =>
        onChangeQueueSlotTime !== undefined ? onChangeQueueSlotTime(value) : undefined,
      ),
    pealButton(h, {
      children: ["Add slot"],
      disabled: hint !== null,
      focusableWhenDisabled: true,
      onPress: onAdd,
      variant: "secondary",
    }),
    hint !== null &&
      h.p
        .attr("id", "queue-slot-hint")
        .class("text-sm text-gray-500 dark:text-obsidian-400")
        .children(hint),
  );
};

const renderQueueScheduleGroup = <M>(h: Html.H<M>, options: PublishViewOptions<M>) => {
  const slots = options.queueSlots ?? [];

  return pealSettingsGroup(h, {
    children: [
      pealSettingsGroupRow(h, {
        children: [
          slots.length > 0 &&
            h.ul
              .attr("aria-label", "Weekly slots")
              .class("flex flex-wrap gap-2")
              .children(slots.map((slot) => renderQueueSlot(h, slot, options.onRemoveQueueSlot))),
          options.onAddQueueSlot !== undefined &&
            renderQueueSlotForm(h, options, options.onAddQueueSlot),
        ],
      }),
    ],
    description: `Queued posts take the next free slot. Times are in ${options.timezone}.`,
    key: "queue-schedule-group",
    title: "Weekly slots",
  });
};

const batchProgressLabel = (batch: SampleReviewBatchSummary): string => {
  if (batch.status === "revoked") {
    return "Revoked";
  }

  return batch.status === "completed"
    ? "Completed"
    : `${String(batch.decidedCount)} of ${String(batch.postCount)} decided`;
};

const renderReviewBatchesGroup = <M>(h: Html.H<M>, options: PublishViewOptions<M>) => {
  const batches = options.reviewBatches ?? [];
  const { onRevokeReviewBatch, onShareReviewBatch } = options;

  if (batches.length === 0) {
    return onShareReviewBatch === undefined
      ? null
      : pealSettingsGroup(h, {
          children: [
            pealSettingsGroupItem(h, {
              children: [
                pealButton(h, {
                  children: ["Create link"],
                  onPress: onShareReviewBatch,
                  size: "sm",
                  variant: "secondary",
                }),
              ],
              description: "Clients approve posts or ask for changes without an account.",
              key: "review-batches-empty",
              layout: "inline",
              title: "Share posts with a client",
            }),
          ],
          key: "review-batches-group",
          title: "Review links",
        });
  }

  return pealSettingsGroup(h, {
    children: batches.map((batch) =>
      pealSettingsGroupItem(h, {
        children: [
          // A completed batch's link still opens until it expires.
          batch.status !== "revoked" &&
            onRevokeReviewBatch !== undefined &&
            pealButton(h, {
              ariaLabel: `Revoke ${batch.title}`,
              children: ["Revoke"],
              onPress: onRevokeReviewBatch(batch.id),
              size: "sm",
              variant: "secondary",
            }),
        ],
        description: `${batchProgressLabel(batch)} · Expires ${batch.expiresAtLabel}`,
        key: `batch-row-${batch.id}`,
        layout: "inline",
        title: batch.title,
      }),
    ),
    key: "review-batches-group",
    title: "Review links",
  });
};

const renderPublishQueueView = <M>(h: Html.H<M>, options: PublishViewOptions<M>) =>
  h.div
    .class("flex max-w-3xl flex-col gap-8")
    .children(renderQueueScheduleGroup(h, options), renderReviewBatchesGroup(h, options));

const renderLiveLinks = <M>(h: Html.H<M>, post: SamplePost) => {
  const links = post.liveLinks ?? [];

  return (
    links.length > 0 &&
    h.div
      .class("flex flex-wrap gap-x-4 gap-y-2 text-sm")
      .children(
        links.map(({ platform, url }) =>
          h.a
            .key(url)
            .attrs({ href: url, rel: "noopener noreferrer", target: "_blank" })
            .class(
              "rounded-sm text-blue-600 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-blue-300",
            )
            .children(`View on ${socialPlatformMeta[platform].label}`),
        ),
      )
  );
};

/** A post that went out, as it was sent. */
const renderSentPost = <M>(h: Html.H<M>, options: PublishViewOptions<M>, post: SamplePost) => {
  const connections = options.composer.connections;
  const review = resolvePostReview(post, connections, options.composer.mediaAssets);

  return h.div
    .class("space-y-6")
    .children(
      h.div
        .class(
          "flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-500 dark:text-obsidian-300",
        )
        .children(
          renderPostStatus(h, post),
          renderPlatformIcons(
            h,
            `sent-plat-${post.id}`,
            post.platforms,
            "text-gray-700 dark:text-obsidian-100",
          ),
          h.span.children(
            formatDateTimeInZone(post.scheduledAt, options.timezone, post.scheduledAtLabel),
          ),
        ),
      post.status === "failed" &&
        h.p.class("text-sm text-red-600 dark:text-red-400").children(failureReasonOf(post)),
      renderLiveLinks(h, post),
      renderPostCardReview(h, post, review),
      renderFirstComment(h, post, connections),
    );
};

const renderSentPostFooter = <M>(h: Html.H<M>, options: PublishViewOptions<M>, post: SamplePost) =>
  h.footer
    .class(
      "flex shrink-0 justify-end border-t border-gray-200 bg-white px-5 py-2.5 sm:py-3.5 md:px-8 dark:border-obsidian-800 dark:bg-obsidian-900",
    )
    .children(
      pealButton(h, {
        children: ["Duplicate as draft"],
        onPress: options.onDuplicatePost(post.id),
        size: "sm",
        variant: "secondary",
      }),
    );

const renderComposerDrawerContent = <M>(
  h: Html.H<M>,
  dialog: Parameters<Parameters<typeof Dialog<M>>[1]["view"]>[0],
  options: PublishViewOptions<M>,
) => {
  const portal = dialog.portal(h.div);
  if (portal === undefined) {
    return h.text("");
  }

  const { editingPostId } = options.composer.draft;
  const openedPost = options.posts.find((post) => post.id === editingPostId);
  const sentPost = openedPost !== undefined && isSentPost(openedPost) ? openedPost : undefined;
  const composerEvaluation = evaluateComposerFromOptions(options.composer);
  let drawerTitle = editingPostId === null ? "New post" : "Edit post";
  if (sentPost !== undefined) {
    drawerTitle = sentPost.title;
  }

  return portal.children(
    dialog.backdrop(h.div.class("fixed inset-0 z-40 bg-black/50")),
    dialog
      .viewport(h.div.class("pointer-events-none fixed inset-0 z-40 flex justify-end p-0 sm:p-2"))
      .children(
        dialog
          .popup(
            h.div
              .attrs({
                "aria-label": sentPost === undefined ? `${drawerTitle} composer` : drawerTitle,
              })
              .class(
                cx(
                  "pointer-events-auto relative z-50 flex h-full w-full flex-col overflow-hidden bg-white shadow-2xl focus:outline-none sm:rounded-2xl sm:border sm:border-gray-200 dark:bg-obsidian-900 dark:sm:border-obsidian-800 max-lg:[@media(max-height:30rem)]:overflow-y-auto",
                  sentPost === undefined ? "max-w-5xl" : "max-w-xl",
                ),
              ),
          )
          .children(
            h.header
              .class(
                "sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-gray-200 bg-white px-5 md:px-8 dark:border-obsidian-800 dark:bg-obsidian-900",
              )
              .children(
                dialog
                  .title(h.h2.class("min-w-0 truncate text-base text-gray-950 dark:text-white"))
                  .children(drawerTitle),
                dialog
                  .close(
                    h.button
                      .attrs({
                        "aria-label": "Close composer drawer",
                        "data-slot": "dialog-close",
                        type: "button",
                      })
                      .class(
                        "inline-flex h-8 w-8 items-center justify-center rounded-full text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-400 dark:hover:bg-obsidian-800 dark:hover:text-white cursor-pointer",
                      )
                      .on("click", options.onCloseComposer),
                  )
                  .children(pealIcon(h, pealIcons.x, "h-4 w-4")),
              ),
            h.div
              .class(
                "flex-1 overflow-y-auto px-5 py-6 md:px-8 max-lg:[@media(max-height:30rem)]:flex-none max-lg:[@media(max-height:30rem)]:overflow-visible",
              )
              .children(
                sentPost === undefined
                  ? composerView(h, options.composer, composerEvaluation)
                  : renderSentPost(h, options, sentPost),
              ),
            sentPost === undefined
              ? composerStickyFooter(h, options.composer, composerEvaluation)
              : renderSentPostFooter(h, options, sentPost),
          ),
      ),
  );
};

const renderPublishToolbar = <M>(h: Html.H<M>, options: PublishViewOptions<M>) =>
  pealToolbar(h, {
    ...(options.viewMode === "queue" || Array.isReadonlyArrayEmpty(options.posts)
      ? {}
      : {
          filters: [
            {
              id: "publish-status-filter",
              label: "Status",
              onChange: (value) =>
                options.onChangeStatusFilter(isPublishStatusFilter(value) ? value : "all"),
              options: [
                { label: "All statuses", value: "all" },
                ...statusFilterOrder.map((status) => ({
                  label: statusLabel[status],
                  value: status,
                })),
              ],
              value: options.statusFilter,
            },
            {
              id: "publish-platform-filter",
              label: "Network",
              onChange: (value) =>
                options.onChangePlatformFilter(isPublishPlatformFilter(value) ? value : "all"),
              options: [
                { label: "All networks", value: "all" },
                ...allSocialPlatforms.map((platform) => ({
                  label: socialPlatformMeta[platform].label,
                  value: platform,
                })),
              ],
              value: options.platformFilter,
            },
            ...(options.viewMode === "list" && isLongList(options.posts.length)
              ? [
                  {
                    id: "publish-sort",
                    label: "Order",
                    onChange: (value: string) =>
                      options.onChangeSort(isPublishSort(value) ? value : "soonest"),
                    options: [
                      { label: "Soonest first", value: "soonest" },
                      { label: "Latest first", value: "latest" },
                    ],
                    value: options.sort,
                  },
                ]
              : []),
          ],
          search: {
            label: "Search posts",
            onChange: options.onChangeSearchQuery,
            value: options.searchQuery,
          },
        }),
    leading: [
      pealTabs(h, {
        active: options.viewMode,
        ariaLabel: "Publish view",
        items: [
          { id: "list", label: "List" },
          { id: "calendar", label: "Calendar" },
          { id: "queue", label: "Queue" },
        ],
        onSelect: options.onSelectViewMode,
      }),
    ],
  });

const renderLazyCalendarMonth = <M>(
  h: Html.H<M>,
  _cacheKey: string,
  sorted: readonly SamplePost[],
  calendarPeriodOffset: number,
  todayDateKey: string,
  timezone: string,
  onCalendarStep: ((delta: -1 | 0 | 1) => M) | undefined,
  onCreateForDate: (dateIso: string) => M,
  onOpenPost: (postId: string) => M,
  onSelectCalendarRange: (range: CalendarRange, periodOffset?: number) => M,
) => {
  const monthModel = computeMonthModel(calendarPeriodOffset, todayDateKey);
  const postsByDate = groupPostsByLocalDateMemo(sorted, timezone);
  const agendaDays = monthModel.cells.flatMap((cell) => {
    if (cell.dateKey === null || cell.dateNumber === null) {
      return [];
    }
    const matchingPosts = postsByDate.get(cell.dateKey) ?? [];
    if (matchingPosts.length === 0) {
      return [];
    }

    return [
      {
        dateKey: cell.dateKey,
        dateNumber: cell.dateNumber,
        dayOfWeek: cell.dayOfWeek,
        isToday: cell.isToday,
        posts: matchingPosts,
      },
    ];
  });
  const firstMonthDateKey =
    monthModel.cells.find((cell) => cell.dateKey !== null)?.dateKey ?? todayDateKey;
  const mobileScheduleDateKey = monthModel.cells.some((cell) => cell.dateKey === todayDateKey)
    ? todayDateKey
    : firstMonthDateKey;
  const shortMonth = MONTH_SHORT_NAMES[(Number(firstMonthDateKey.split("-")[1]) || 1) - 1] ?? "Dec";

  return h.div.class("space-y-4").children(
    renderCalendarToolbar(h, {
      onCalendarStep,
      onSelectRange: onSelectCalendarRange,
      range: "month",
      timezone,
      title: monthModel.monthTitle,
    }),
    // Mobile agenda view (< sm) so every post in the month is readable with title, time, status, and platforms
    h.div.class("space-y-3 sm:hidden").children(
      Array.match(agendaDays, {
        onEmpty: () =>
          h.div
            .class(
              "flex flex-col items-start gap-3 rounded-2xl border border-gray-200 bg-white dark:border-obsidian-700 dark:bg-obsidian-900 p-4",
            )
            .children(
              h.p.class("text-sm text-muted-foreground").children("No posts scheduled this month."),
              pealButton(h, {
                children: ["Schedule a post"],
                onPress: onCreateForDate(mobileScheduleDateKey),
                size: "sm",
                variant: "secondary",
              }),
            ),
        onNonEmpty: () => [
          ...agendaDays.map((day) =>
            h.section
              .key(`agenda-${day.dateKey}`)
              .class(
                "overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-obsidian-700 dark:bg-obsidian-900",
              )
              .children(
                h.header
                  .class(
                    "flex items-center justify-between border-b border-border bg-gray-50/70 px-4 py-2 dark:bg-obsidian-950/40",
                  )
                  .children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.h3
                          .class("text-xs font-medium tabular-nums text-foreground")
                          .children(`${day.dayOfWeek}, ${shortMonth} ${String(day.dateNumber)}`),
                        day.isToday && pealBadge(h, { label: "Today", tone: "blue" }),
                      ),
                    h.button
                      .attrs({
                        "aria-label": `Schedule post on ${day.dateKey}`,
                        "data-slot": "icon-button",
                        type: "button",
                      })
                      .class(
                        "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-gray-200/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-obsidian-700",
                      )
                      .on("click", onCreateForDate(day.dateKey))
                      .children(pealIcon(h, pealIcons.plus, "h-3.5 w-3.5")),
                  ),
                h.div.class("divide-y divide-border").children(
                  day.posts.map((post) =>
                    renderCalendarDayPostCard(h, {
                      key: `agenda-post-${day.dateKey}-${post.id}`,
                      onOpenPost,
                      platformKeyPrefix: `agenda-plat-${post.id}`,
                      post,
                      timezone,
                      variant: "agenda",
                    }),
                  ),
                ),
              ),
          ),
          h.div.class("pt-1").children(
            pealButton(h, {
              children: ["Schedule a post"],
              onPress: onCreateForDate(mobileScheduleDateKey),
              size: "sm",
              variant: "secondary",
            }),
          ),
        ],
      }),
    ),
    // Desktop 7-column calendar grid (sm and up)
    h.div
      .class(
        "hidden overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-obsidian-700 dark:bg-obsidian-900 sm:block",
      )
      .children(
        h.div
          .class(
            "grid grid-cols-7 border-b border-border bg-gray-50/70 text-xs font-medium text-muted-foreground dark:bg-obsidian-950/40",
          )
          .children(
            DAY_ORDER.map((day) =>
              h.div.key(`month-hdr-${day}`).class("px-3 py-2.5").children(day),
            ),
          ),
        h.div.class("grid grid-cols-7 gap-px bg-border").children(
          monthModel.cells.map((cell) => {
            const cellDateNumber = cell.dateNumber;
            const cellDateKey = cell.dateKey;
            if (cellDateNumber === null || cellDateKey === null) {
              return h.div.key(cell.key).class("min-h-28 bg-gray-50 p-2 dark:bg-obsidian-950");
            }

            const matchingPosts = postsByDate.get(cellDateKey) ?? [];

            return h.div
              .key(cell.key)
              .attrs(cell.isToday ? { "aria-current": "date" } : {})
              .class(
                cx(
                  "group/cell flex min-h-28 min-w-0 flex-col gap-1 bg-card p-2",
                  cell.isToday && "bg-blue-50 dark:bg-obsidian-800",
                ),
              )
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
                    .children(String(cellDateNumber)),
                  h.button
                    .attrs({
                      "aria-label": `Add post on ${monthModel.monthTitle} ${String(cellDateNumber)}`,
                      "data-slot": "icon-button",
                      type: "button",
                    })
                    .class(
                      "inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity group-hover/cell:opacity-100 hover:bg-gray-200/70 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:hidden pointer-coarse:opacity-100 dark:hover:bg-obsidian-700",
                    )
                    .on("click", onCreateForDate(cellDateKey))
                    .children(pealIcon(h, pealIcons.plus, "h-3 w-3")),
                ),
                ...matchingPosts.slice(0, 3).map((post) =>
                  h.button
                    .key(`mcell-${cell.key}-${post.id}`)
                    .attrs({ title: `${statusLabel[post.status]} · ${post.title}`, type: "button" })
                    .class(
                      "flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md max-sm:h-6 max-sm:justify-center bg-gray-100 px-1.5 py-1 text-left text-[11px] text-foreground transition-colors hover:bg-gray-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-obsidian-700 dark:hover:bg-obsidian-600",
                    )
                    .on("click", onOpenPost(post.id))
                    .children(
                      h.span
                        .attrs({
                          "aria-hidden": "true",
                          title: statusLabel[post.status],
                        })
                        .class(`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass[post.status]}`),
                      h.span.class("truncate max-sm:sr-only").children(post.title),
                    ),
                ),
                matchingPosts.length > 3 &&
                  h.button
                    .attrs({
                      "aria-label": `View all ${String(matchingPosts.length)} posts on ${monthModel.monthTitle} ${String(cellDateNumber)}`,
                      type: "button",
                    })
                    .class(
                      "cursor-pointer self-start rounded-sm px-1 text-left text-[10px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-1.5",
                    )
                    .on(
                      "click",
                      onSelectCalendarRange("week", weekOffsetOf(cellDateKey, todayDateKey)),
                    )
                    .children(`+${String(matchingPosts.length - 3)} more`),
              );
          }),
        ),
      ),
  );
};

const renderEmptyPosts = <M>(
  h: Html.H<M>,
  options: PublishViewOptions<M>,
  hasActiveFilters: boolean,
) =>
  pealEmptyState(h, {
    action: [
      hasActiveFilters
        ? pealButton(h, {
            children: ["Clear filters"],
            onPress: options.onClearFilters,
            variant: "secondary",
          })
        : pealButton(h, {
            children: ["New post"],
            onPress: options.onCreatePost,
            variant: "secondary",
          }),
    ],
    ...(hasActiveFilters
      ? {}
      : { description: "Write a post once and send it to every account you pick." }),
    icon: pealIcons.calendar,
    title: hasActiveFilters ? "No matching posts" : "No posts yet",
  });

const rowActionsOf = <M>(options: PublishViewOptions<M>): PublishRowActions<M> =>
  options.rowActions ?? {
    onBoostPost: options.onBoostPost,
    onCloseMenus: options.onCloseMenus,
    onDeletePost: options.onDeletePost,
    onDuplicatePost: options.onDuplicatePost,
    onOpenPost: options.onOpenPost,
    onRetryFailedPost: options.onRetryFailedPost,
    ...(options.onReviewPost !== undefined ? { onReviewPost: options.onReviewPost } : {}),
    onToggleRowMenu: options.onToggleRowMenu,
  };

const renderCalendar = <M>(
  h: Html.H<M>,
  options: PublishViewOptions<M>,
  sorted: readonly SamplePost[],
) =>
  options.calendarRange === "week"
    ? h.lazy(
        renderLazyCalendarWeek<M>,
        "publish-calendar-week",
        sorted,
        options.calendarPeriodOffset ?? 0,
        resolveCalendarTodayKey(options.useCurrentDate === true, options.timezone),
        options.timezone,
        options.onCalendarStep,
        options.onCreateForDate,
        options.onOpenPost,
        options.onSelectCalendarRange,
      )
    : // A seven-column grid on desktop, an agenda on mobile.
      h.lazy(
        renderLazyCalendarMonth<M>,
        "publish-calendar-month",
        sorted,
        options.calendarPeriodOffset ?? 0,
        resolveCalendarTodayKey(options.useCurrentDate === true, options.timezone),
        options.timezone,
        options.onCalendarStep,
        options.onCreateForDate,
        options.onOpenPost,
        options.onSelectCalendarRange,
      );

const renderPostList = <M>(
  h: Html.H<M>,
  options: PublishViewOptions<M>,
  sorted: readonly SamplePost[],
) => {
  const visibleCount = options.visibleCount ?? PUBLISH_PAGE_SIZE;
  const pinnedPostId = options.pinnedPostId ?? null;

  return h.lazy(
    renderLazyPostTable<M>,
    "publish-posts",
    sorted,
    visibleCount,
    pinnedPostId,
    rowActionsOf(options),
    options.openRowMenuId,
    options.timezone,
    options.composer.connections,
    options.reviewMedia ?? EMPTY_MEDIA_ASSETS,
    options.composer.mediaAssets,
    options.onLoadMore,
  );
};

/** Publish: the posts as a list or a calendar, the weekly queue, and the composer drawer. */
export const publishView = <M>(h: Html.H<M>, options: PublishViewOptions<M>) => {
  const query = options.searchQuery.trim().toLowerCase();
  const sorted = selectVisiblePosts(
    options.posts,
    query,
    options.statusFilter,
    options.platformFilter,
    options.sort,
  );
  const hasActiveFilters =
    query.length > 0 || options.statusFilter !== "all" || options.platformFilter !== "all";

  const notice = Array.match(options.posts, {
    onEmpty: () => options.notice ?? null,
    onNonEmpty: () => null,
  });

  return h.div.class("space-y-6").children(
    renderPublishToolbar(h, options),

    options.viewMode !== "queue" && notice,

    options.viewMode === "list" &&
      sorted.length === 0 &&
      notice === null &&
      renderEmptyPosts(h, options, hasActiveFilters),

    options.viewMode === "list" && sorted.length > 0 && renderPostList(h, options, sorted),

    options.viewMode === "calendar" && renderCalendar(h, options, sorted),

    // Queue Schedule & Review Batches mode (bound to ConfigureQueueSlots + RevokeReviewBatch)
    options.viewMode === "queue" && renderPublishQueueView(h, options),

    // Slide-over Composer drawer built on effect/ui/kit Dialog (focus move, focus trap, inert background, focus return)
    Dialog(h, {
      key: "publish-composer-drawer",
      onEmit: {
        RequestedClose: ({ reason }) =>
          reason === "close-press"
            ? undefined
            : (options.onRequestComposerDismiss ?? options.onCloseComposer),
        RequestedOpen: () => undefined,
        Settled: () => undefined,
      },
      props: {
        modal: true,
        open: options.composerOpen,
      },
      view: (dialog) => renderComposerDrawerContent(h, dialog, options),
    }),
  );
};
