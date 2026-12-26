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
  PealIcon,
  pealIcons,
  PealPlatformIcon,
  PealPlatformLabel,
  PealSelect,
  PealSettingsGroup,
  PealSettingsGroupItem,
  PealSettingsListCard,
  PealTabs,
  socialPlatformMeta,
} from "@peal/ui/app";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import {
  DEFAULT_LIST_PAGE_SIZE,
  formatWindowedFooterText,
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
  ComposerStickyFooter,
  ComposerView,
  evaluateComposerFromOptions,
} from "../composer/ComposerView.ts";
import { resolveReviewParts } from "../review/ExternalReviewView.ts";
import type { ReviewMediaItem } from "../review/PostVersions.ts";
import { missingReviewMedia, renderPostVersions } from "../review/PostVersions.ts";
import { formatFirstCommentLines } from "./FirstCommentDisplay.ts";

export type PublishViewMode = "list" | "calendar" | "queue";
type PublishDensity = "cards" | "rows";
type CalendarRange = "week" | "month";
type PublishStatusFilter = "all" | PostStatus;
type PublishPlatformFilter = "all" | SocialPlatform;
type PublishSort = "soonest" | "latest" | "status" | "title";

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

const resolveCalendarTodayKey = (useCurrentDate: boolean, timezone: string): string => {
  const anchorMs = useCurrentDate
    ? Effect.runSync(Clock.currentTimeMillis)
    : DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-16T12:00:00Z"));
  const todayParts = zonedPartsOfEpochMs(anchorMs, timezone);

  return formatDateKey(todayParts.year, todayParts.month, todayParts.day);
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
  const monday = addCalendarDays(
    todayParts.year,
    todayParts.month,
    todayParts.day,
    -((todayParts.weekDay + 6) % 7) + offsetWeeks * 7,
  );

  const days = DAY_ORDER.map((day, idx) => {
    const date = addCalendarDays(monday.year, monday.month, monday.day, idx);
    const isToday =
      date.year === todayParts.year &&
      date.month === todayParts.month &&
      date.day === todayParts.day;

    return {
      dateKey: formatDateKey(date.year, date.month, date.day),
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
  let rangeLabel = "Week of Dec 14–20, 2026";
  if (first !== undefined && last !== undefined) {
    rangeLabel =
      first.month === last.month
        ? `Week of ${startMonth} ${first.dateNumber}–${last.dateNumber}, ${String(last.year)}`
        : `Week of ${startMonth} ${first.dateNumber}–${endMonth} ${last.dateNumber}, ${String(last.year)}`;
  }

  return { days, rangeLabel };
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
    ...Array.from({ length: leadingBlanks }, (_, idx) => ({
      dateKey: null,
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
        dateKey: formatDateKey(year, month, dateNumber),
        dateNumber,
        dayOfWeek,
        isToday,
        key: `day-${String(year)}-${String(month)}-${String(dateNumber)}`,
      };
    }),
    ...Array.from({ length: trailingBlanks }, (_, idx) => ({
      dateKey: null,
      dateNumber: null,
      dayOfWeek: DAY_ORDER[(leadingBlanks + totalDays + idx) % 7] ?? "Sun",
      isToday: false,
      key: `blank-trail-${String(idx)}`,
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

const statusTone: Readonly<
  Record<PostStatus, "neutral" | "blue" | "lavender" | "success" | "danger">
> = {
  approved: "success",
  draft: "neutral",
  failed: "danger",
  inReview: "lavender",
  published: "success",
  scheduled: "blue",
};

const statusDotClass: Readonly<Record<PostStatus, string>> = {
  approved: "bg-teal-500",
  draft: "bg-gray-400",
  failed: "bg-red-500",
  inReview: "bg-[#9278f5]",
  published: "bg-emerald-500",
  scheduled: "bg-[#415eee]",
};

const statusSortRank: Readonly<Record<PostStatus, number>> = {
  approved: 2,
  draft: 4,
  failed: 0,
  inReview: 1,
  published: 5,
  scheduled: 3,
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
  readonly activeFilterCategory: string | null;
  readonly calendarPeriodOffset?: number;
  readonly calendarRange: CalendarRange;
  readonly composer: ComposerViewOptions<M>;
  readonly composerOpen: boolean;
  readonly density: PublishDensity;
  readonly displayProps: readonly string[];
  readonly filterQuery: string;
  readonly onAddQueueSlot?: M;
  readonly onBackFilterCategory: M;
  readonly onBoostPost: (postId: string) => M;
  readonly onCalendarStep?: (delta: -1 | 0 | 1) => M;
  readonly onChangeDensity: (density: PublishDensity) => M;
  readonly onChangeFilterQuery: (query: string) => M;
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
  readonly onOpenFilterCategory: (categoryId: string) => M;
  readonly onOpenPost: (postId: string) => M;
  readonly onRemoveQueueSlot?: (dayOfWeek: number, time: string) => M;
  readonly onRequestComposerDismiss?: M;
  readonly onResetDisplay: M;
  readonly onRetryFailedPost: (postId: string) => M;
  readonly onReviewPost?: (postId: string, decision: "approved" | "changesRequested") => M;
  readonly onRevokeReviewBatch?: (reviewBatchId: string) => M;
  readonly onSelectCalendarRange: (range: CalendarRange) => M;
  readonly onSelectViewMode: (view: PublishViewMode) => M;
  readonly onShareReviewBatch?: M;
  readonly onToggleDisplayProp: (propId: string) => M;
  readonly onToggleFilterBarMenu: (menu: PealFilterBarMenu) => M;
  readonly onToggleRowMenu: (rowId: string) => M;
  readonly onToggleShowPublished: (show: boolean) => M;
  readonly openFilterBarMenu: PealFilterBarMenu | null;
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
  readonly showPublished: boolean;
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
  value === "soonest" || value === "latest" || value === "status" || value === "title";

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
    readonly groupAriaLabel: string;
    readonly nextAriaLabel: string;
    readonly onCalendarStep: ((delta: -1 | 0 | 1) => M) | undefined;
    readonly prevAriaLabel: string;
    readonly rightLabel: string;
    readonly title: string;
  },
) =>
  h.div
    .class("flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground")
    .children(
      h.div.class("flex items-center gap-2").children(
        h.h2.class("text-sm font-medium tabular-nums text-foreground").children(config.title),
        config.onCalendarStep !== undefined &&
          h.div
            .attrs({ "aria-label": config.groupAriaLabel, role: "group" })
            .class("inline-flex items-center gap-0.5")
            .children(
              h.button
                .attrs({
                  "aria-label": config.prevAriaLabel,
                  "data-slot": "icon-button",
                  type: "button",
                })
                .class(calendarStepClass)
                .on("click", config.onCalendarStep(-1))
                .children(PealIcon(h, pealIcons.chevronLeft, "h-4 w-4")),
              h.button
                .attrs({
                  "aria-label": config.nextAriaLabel,
                  "data-slot": "icon-button",
                  type: "button",
                })
                .class(calendarStepClass)
                .on("click", config.onCalendarStep(1))
                .children(PealIcon(h, pealIcons.chevronRight, "h-4 w-4")),
              PealButton(h, {
                children: ["Today"],
                onPress: config.onCalendarStep(0),
                size: "sm",
                variant: "ghost",
              }),
            ),
      ),
      h.span.class("tabular-nums").children(config.rightLabel),
    );

const sortPosts = (posts: readonly SamplePost[], sort: PublishSort): readonly SamplePost[] =>
  posts.toSorted((left, right) => {
    if (sort === "soonest") {
      return compareScheduledOrder(left, right, "asc");
    }

    if (sort === "latest") {
      return compareScheduledOrder(left, right, "desc");
    }

    if (sort === "status") {
      return (
        statusSortRank[left.status] - statusSortRank[right.status] ||
        compareScheduledOrder(left, right, "asc")
      );
    }

    return left.title.localeCompare(right.title);
  });

const renderPostCardActions = <M>(
  h: Html.H<M>,
  actions: PublishRowActions<M>,
  post: SamplePost,
  timezone: string,
  menuOpen: boolean,
  showSchedule: boolean,
  menuItems: readonly PealActionMenuItem<M>[],
  review: PostReview | null,
) => {
  const canBoost =
    post.status === "published" &&
    (post.platforms.includes("instagram") || post.platforms.includes("facebook"));
  const reviewHandler = post.status === "inReview" ? actions.onReviewPost : undefined;

  return h.div.class("flex shrink-0 flex-wrap items-center gap-2").children(
    showSchedule &&
      h.span
        .class("mr-1 text-xs tabular-nums text-gray-500 dark:text-obsidian-300")
        .children(displayScheduleLabel(post, timezone)),
    post.status === "approved" &&
      PealButton(h, {
        children: ["Schedule"],
        onPress: actions.onOpenPost(post.id),
        size: "sm",
        variant: "secondary",
      }),
    reviewHandler !== undefined &&
      review !== null &&
      PealButton(h, {
        children: ["Approve"],
        disabled: review.missingMedia.length > 0,
        focusableWhenDisabled: true,
        onPress: reviewHandler(post.id, "approved"),
        size: "sm",
        variant: "secondary",
      }),
    reviewHandler !== undefined &&
      review === null &&
      PealButton(h, {
        children: ["Review"],
        onPress: actions.onOpenPost(post.id),
        size: "sm",
        variant: "secondary",
      }),
    reviewHandler !== undefined &&
      PealButton(h, {
        children: ["Request changes"],
        onPress: reviewHandler(post.id, "changesRequested"),
        size: "sm",
        variant: "ghost",
      }),
    canBoost &&
      PealButton(h, {
        children: ["Boost"],
        onPress: actions.onBoostPost(post.id),
        size: "sm",
        variant: "secondary",
      }),
    PealActionMenu(h, {
      ariaLabel: `Actions for ${post.title}`,
      items: menuItems,
      // Two posts can have the same title.
      key: `post-menu-${post.id}`,
      onClose: actions.onCloseMenus,
      onToggle: actions.onToggleRowMenu(`post-${post.id}`),
      open: menuOpen,
    }),
  );
};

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
  h.div.class("space-y-2").children(
    renderPostVersions(h, {
      keyPrefix: `card-${post.id}`,
      mediaById: review.mediaById,
      post,
      shared: review.shared,
      targets: review.targets,
    }),
    review.missingMedia.length > 0 &&
      h.p
        .class("text-xs text-red-700 dark:text-red-300")
        .children(
          "Some media in this post can't be shown here, so it can't be approved yet. Check it in Media.",
        ),
  );

const renderPostCardFirstComment = <M>(
  h: Html.H<M>,
  post: SamplePost,
  connections: readonly SampleConnection[],
) => {
  if (post.status !== "inReview") {
    return null;
  }

  const lines = formatFirstCommentLines({
    connections,
    firstComment: post.firstComment,
    platforms: post.platforms,
    targetFirstComments: post.targetFirstComments,
    targetIdByKey: post.targetIdByKey,
  });
  if (lines.length === 0) {
    return null;
  }

  return h.div
    .class(
      "space-y-1 rounded-xl bg-gray-50 px-3.5 py-2.5 text-xs leading-relaxed text-gray-700 break-words dark:bg-obsidian-800 dark:text-obsidian-200",
    )
    .children(lines.map((line) => h.p.key(`fc-${post.id}-${line.key}`).children(line.formatted)));
};

const renderPostCardFooterMeta = <M>(
  h: Html.H<M>,
  post: SamplePost,
  showPlatforms: boolean,
  showVerification: boolean,
) => {
  const verifiedNote = showVerification ? post.liveVerifiedNote : null;
  if (!showPlatforms && verifiedNote === null) {
    return null;
  }

  return h.div
    .class("flex flex-wrap items-center justify-between gap-x-4 gap-y-2")
    .children(
      showPlatforms &&
        h.div
          .class("flex flex-wrap items-center gap-x-3.5 gap-y-1.5")
          .children(
            post.platforms.map((platform) =>
              PealPlatformLabel(h, { key: `${post.id}-${platform}`, platform }),
            ),
          ),
      verifiedNote !== null &&
        h.span
          .class("inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400")
          .children(PealIcon(h, pealIcons.check, "h-3.5 w-3.5 shrink-0"), verifiedNote),
    );
};

const UNCONFIRMED_RETRY_NOTICE = "Check the platform before reposting to avoid duplicates.";

const renderPostCardFailure = <M>(
  h: Html.H<M>,
  actions: PublishRowActions<M>,
  post: SamplePost,
) => {
  if (post.status !== "failed") {
    return null;
  }

  const canRetry = post.canRetry !== false;
  let reasonText: string;
  if (post.failureReason !== null && post.failureReason.trim().length > 0) {
    reasonText =
      !canRetry && !post.failureReason.toLowerCase().includes("before reposting")
        ? `${post.failureReason} ${UNCONFIRMED_RETRY_NOTICE}`
        : post.failureReason;
  } else {
    reasonText = canRetry
      ? "Publishing failed. Your draft is preserved — retry when ready."
      : `Delivery could not be confirmed by the target platform. ${UNCONFIRMED_RETRY_NOTICE}`;
  }

  return h.div
    .class(
      "flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-xs dark:bg-red-950/40",
    )
    .children(
      h.div
        .class("space-y-0.5")
        .children(
          h.p
            .class("font-medium text-red-800 dark:text-red-300")
            .children(canRetry ? "Draft saved" : "Delivery unconfirmed"),
          h.p.class("text-red-700 dark:text-red-300/90").children(reasonText),
        ),
      canRetry &&
        PealButton(h, {
          children: ["Retry"],
          onPress: actions.onRetryFailedPost(post.id),
          size: "sm",
          variant: "secondary",
        }),
    );
};

const EMPTY_CONNECTIONS: readonly SampleConnection[] = [];
const EMPTY_MEDIA_ASSETS: readonly SampleMediaAsset[] = [];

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
    { id: "edit", label: "Edit post", onSelect: actions.onOpenPost(post.id) },
    {
      id: "duplicate",
      label: "Duplicate as draft",
      onSelect: actions.onDuplicatePost(post.id),
    },
    ...(canBoost
      ? [{ id: "boost", label: "Boost as Meta Ad", onSelect: actions.onBoostPost(post.id) }]
      : []),
    {
      danger: true,
      id: "delete",
      label: "Delete post",
      onSelect: actions.onDeletePost(post.id),
    },
  ];
};

const renderLazyPostCard = <M>(
  h: Html.H<M>,
  post: SamplePost,
  actions: PublishRowActions<M>,
  menuOpen: boolean,
  timezone: string,
  connections: readonly SampleConnection[],
  reviewMedia: readonly SampleMediaAsset[],
  mediaAssets: readonly SampleMediaAsset[],
  showPlatforms: boolean,
  showPreview: boolean,
  showSchedule: boolean,
  showVerification: boolean,
) => {
  // The footer note already says when the post was verified, so the badge stands in only without it.
  const showVerifiedBadge = showVerification && post.liveVerified && post.liveVerifiedNote === null;
  // Approving needs the whole post on screen, so a card without previews opens the post instead.
  const review =
    post.status === "inReview" && showPreview
      ? resolvePostReview(post, connections, [...reviewMedia, ...mediaAssets])
      : null;

  return h.article
    .key(post.id)
    .class(
      "flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40",
    )
    .children(
      h.div.class("flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between").children(
        h.button
          .attrs({ type: "button" })
          .class(
            "group/title min-w-0 flex-1 cursor-pointer space-y-1 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:py-1",
          )
          .on("click", actions.onOpenPost(post.id))
          .children(
            h.span.class("flex flex-wrap items-center gap-2").children(
              h.span
                .class(
                  "truncate text-sm font-medium text-foreground decoration-gray-300 underline-offset-4 group-hover/title:underline dark:decoration-obsidian-500",
                )
                .children(post.title),
              PealBadge(h, {
                label: statusLabel[post.status],
                tone: statusTone[post.status],
              }),
              showVerifiedBadge && PealBadge(h, { label: "Live verified", tone: "success" }),
              post.linkedAdCampaignId !== null &&
                PealBadge(h, { label: "Meta Ad", tone: "lavender" }),
            ),
            showPreview &&
              review === null &&
              h.span
                .class("line-clamp-1 text-[13px] leading-relaxed text-muted-foreground")
                .children(post.text),
          ),
        renderPostCardActions(
          h,
          actions,
          post,
          timezone,
          menuOpen,
          showSchedule,
          buildPostMenuItems(actions, post),
          review,
        ),
      ),
      review !== null && renderPostCardReview(h, post, review),
      renderPostCardFirstComment(h, post, connections),
      renderPostCardFooterMeta(h, post, showPlatforms, showVerification),
      renderPostCardFailure(h, actions, post),
    );
};

const renderLazyPostCards = <M>(
  h: Html.H<M>,
  _cacheKey: string,
  sorted: readonly SamplePost[],
  visibleCount: number,
  totalPosts: number,
  pinnedPostId: string | null,
  actions: PublishRowActions<M>,
  openRowMenuId: string | null,
  timezone: string,
  connections: readonly SampleConnection[],
  reviewMedia: readonly SampleMediaAsset[],
  mediaAssets: readonly SampleMediaAsset[],
  showPlatforms: boolean,
  showPreview: boolean,
  showSchedule: boolean,
  showVerification: boolean,
  onLoadMore: M | undefined,
) => {
  const visible = selectListWindow(sorted, visibleCount, pinnedPostId);
  const hasMore = visible.length < sorted.length;

  return PealSettingsListCard(h, {
    children: visible.map((post) => {
      const isInReview = post.status === "inReview";

      return h.lazy(
        renderLazyPostCard<M>,
        post,
        actions,
        openRowMenuId === `post-${post.id}`,
        timezone,
        isInReview ? connections : EMPTY_CONNECTIONS,
        isInReview ? reviewMedia : EMPTY_MEDIA_ASSETS,
        isInReview ? mediaAssets : EMPTY_MEDIA_ASSETS,
        showPlatforms,
        showPreview,
        showSchedule,
        showVerification,
      );
    }),
    ...(hasMore && onLoadMore !== undefined
      ? {
          footerAction: [
            PealButton(h, {
              children: [showMoreLabel(visible.length, sorted.length)],
              key: "publish-cards-show-more",
              onPress: onLoadMore,
              size: "sm",
              variant: "secondary",
            }),
          ],
        }
      : {}),
    footerText: formatWindowedFooterText({
      matched: sorted.length,
      noun: "post",
      shown: visible.length,
      suffix: ` · ${timezone}`,
      total: totalPosts,
    }),
  });
};

const renderLazyPostCompactRow = <M>(
  h: Html.H<M>,
  post: SamplePost,
  actions: PublishRowActions<M>,
  menuOpen: boolean,
  timezone: string,
  showPlatforms: boolean,
  showPreview: boolean,
  showSchedule: boolean,
  showVerification: boolean,
) => {
  const canBoost =
    post.status === "published" &&
    (post.platforms.includes("instagram") || post.platforms.includes("facebook"));
  const failureSummary =
    post.status === "failed"
      ? (() => {
          const canRetry = post.canRetry !== false;
          if (post.failureReason !== null && post.failureReason.trim().length > 0) {
            return !canRetry && !post.failureReason.toLowerCase().includes("before reposting")
              ? `${post.failureReason} ${UNCONFIRMED_RETRY_NOTICE}`
              : post.failureReason;
          }

          return canRetry
            ? "Publishing failed. Your draft is preserved — retry when ready."
            : `Delivery could not be confirmed by the target platform. ${UNCONFIRMED_RETRY_NOTICE}`;
        })()
      : null;

  return h.div
    .key(`row-${post.id}`)
    .class(
      "flex flex-col gap-2 px-5 py-3 text-[13px] transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40",
    )
    .children(
      h.div.class("flex flex-col gap-2 md:grid md:grid-cols-12 md:items-center md:gap-4").children(
        h.button
          .attrs({ type: "button" })
          .class(
            "min-w-0 cursor-pointer rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:col-span-5",
          )
          .on("click", actions.onOpenPost(post.id))
          .children(
            h.p.class("truncate font-medium text-foreground hover:underline").children(post.title),
            showPreview && h.p.class("truncate text-xs text-muted-foreground").children(post.text),
          ),
        h.div.class("flex flex-wrap items-center gap-1.5 md:col-span-2").children(
          PealBadge(h, {
            label: statusLabel[post.status],
            tone: statusTone[post.status],
          }),
          showVerification &&
            post.liveVerified &&
            PealBadge(h, { label: "Verified", tone: "success" }),
          post.linkedAdCampaignId !== null && PealBadge(h, { label: "Meta Ad", tone: "lavender" }),
        ),
        h.div.class("flex flex-wrap items-center gap-1 md:col-span-2").children(
          showPlatforms &&
            post.platforms.map((platform) =>
              h.span
                .key(`row-plat-${post.id}-${platform}`)
                .attrs({
                  "aria-label": socialPlatformMeta[platform].label,
                  role: "img",
                  title: socialPlatformMeta[platform].label,
                })
                .class(
                  "inline-flex h-6 w-6 items-center justify-center text-gray-600 dark:text-obsidian-200",
                )
                .children(PealPlatformIcon(h, platform)),
            ),
        ),
        h.div
          .class("flex items-center justify-between gap-2 md:col-span-3 md:justify-end")
          .children(
            showSchedule &&
              h.span
                .class("text-xs tabular-nums text-muted-foreground")
                .children(displayScheduleLabel(post, timezone)),
            post.status === "approved" &&
              PealButton(h, {
                children: ["Schedule"],
                onPress: actions.onOpenPost(post.id),
                size: "sm",
                variant: "secondary",
              }),
            post.status === "failed" &&
              post.canRetry !== false &&
              PealButton(h, {
                children: ["Retry"],
                onPress: actions.onRetryFailedPost(post.id),
                size: "sm",
                variant: "secondary",
              }),
            canBoost &&
              PealButton(h, {
                children: ["Boost"],
                onPress: actions.onBoostPost(post.id),
                size: "sm",
                variant: "secondary",
              }),
            PealActionMenu(h, {
              ariaLabel: `Actions for ${post.title}`,
              items: buildPostMenuItems(actions, post),
              // Two posts can have the same title.
              key: `post-menu-${post.id}`,
              onClose: actions.onCloseMenus,
              onToggle: actions.onToggleRowMenu(`post-${post.id}`),
              open: menuOpen,
            }),
          ),
      ),
      failureSummary !== null &&
        h.p
          .class("text-xs leading-relaxed text-red-700 dark:text-red-300")
          .children(failureSummary),
    );
};

const renderLazyPostRows = <M>(
  h: Html.H<M>,
  _cacheKey: string,
  sorted: readonly SamplePost[],
  visibleCount: number,
  totalPosts: number,
  pinnedPostId: string | null,
  actions: PublishRowActions<M>,
  openRowMenuId: string | null,
  timezone: string,
  showPlatforms: boolean,
  showPreview: boolean,
  showSchedule: boolean,
  showVerification: boolean,
  onLoadMore: M | undefined,
) => {
  const visible = selectListWindow(sorted, visibleCount, pinnedPostId);
  const hasMore = visible.length < sorted.length;

  return PealSettingsListCard(h, {
    children: visible.map((post) =>
      h.lazy(
        renderLazyPostCompactRow<M>,
        post,
        actions,
        openRowMenuId === `post-${post.id}`,
        timezone,
        showPlatforms,
        showPreview,
        showSchedule,
        showVerification,
      ),
    ),
    columns: [
      { className: "md:col-span-5", label: "Post" },
      { className: "md:col-span-2", label: "Status" },
      { className: "md:col-span-2", label: "Platforms" },
      { align: "right", className: "md:col-span-3", label: "Schedule" },
    ],
    ...(hasMore && onLoadMore !== undefined
      ? {
          footerAction: [
            PealButton(h, {
              children: [showMoreLabel(visible.length, sorted.length)],
              key: "publish-rows-show-more",
              onPress: onLoadMore,
              size: "sm",
              variant: "secondary",
            }),
          ],
        }
      : {}),
    footerText: formatWindowedFooterText({
      matched: sorted.length,
      noun: "post",
      shown: visible.length,
      suffix: ` · ${timezone}`,
      total: totalPosts,
    }),
    headerClassName: "md:grid-cols-12",
  });
};

const postFacetCountsCache = new WeakMap<
  readonly SamplePost[],
  {
    readonly platformCounts: Readonly<Record<SocialPlatform, number>>;
    readonly statusCounts: Readonly<Record<PostStatus, number>>;
  }
>();

const countPostFacets = (posts: readonly SamplePost[]) => {
  const cached = postFacetCountsCache.get(posts);
  if (cached !== undefined) {
    return cached;
  }

  const statusCounts: Record<PostStatus, number> = {
    approved: 0,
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
  for (const post of posts) {
    statusCounts[post.status] += 1;
    for (const platform of post.platforms) {
      platformCounts[platform] += 1;
    }
  }
  const counts = { platformCounts, statusCounts };
  postFacetCountsCache.set(posts, counts);

  return counts;
};

const selectVisiblePosts = memoizeLast(
  (
    posts: readonly SamplePost[],
    query: string,
    showPublished: boolean,
    statusFilter: PublishStatusFilter,
    platformFilter: PublishPlatformFilter,
    sort: PublishSort,
  ): readonly SamplePost[] => {
    const filtered = posts.filter((post) => {
      if (!showPublished && statusFilter === "all" && post.status === "published") {
        return false;
      }

      if (statusFilter !== "all" && post.status !== statusFilter) {
        return false;
      }

      if (platformFilter !== "all" && !post.platforms.includes(platformFilter)) {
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
  showSchedule: boolean,
  showPlatforms: boolean,
  onCalendarStep: ((delta: -1 | 0 | 1) => M) | undefined,
  onCreateForDate: (dateIso: string) => M,
  onOpenPost: (postId: string) => M,
) => {
  const weekModel = computeWeekModel(calendarPeriodOffset, todayDateKey);
  const postsByDate = groupPostsByLocalDateMemo(sorted, timezone);

  return h.div.class("space-y-2").children(
    renderCalendarToolbar(h, {
      groupAriaLabel: "Navigate weeks",
      nextAriaLabel: "Next week",
      onCalendarStep,
      prevAriaLabel: "Previous week",
      rightLabel: timezone,
      title: weekModel.rangeLabel,
    }),
    h.div
      .class(
        "grid grid-cols-1 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card lg:min-h-[max(28rem,calc(100dvh-20rem))] lg:grid-cols-7 lg:divide-x lg:divide-y-0",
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
                  .children(PealIcon(h, pealIcons.plus, "h-3.5 w-3.5")),
              ),
              dayPosts.length === 0 &&
                h.button
                  .attrs({ "aria-label": `Add post on ${dateKey}`, type: "button" })
                  .class(
                    "hidden flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg text-xs text-muted-foreground opacity-0 transition-opacity group-hover/day:opacity-100 hover:bg-gray-50 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:flex dark:hover:bg-obsidian-800",
                  )
                  .on("click", onCreateForDate(dateKey))
                  .children(PealIcon(h, pealIcons.plus, "h-3 w-3"), "Add post"),
              dayPosts.length > 0 &&
                h.div.class("mt-2 space-y-2 lg:mt-0").children(
                  dayPosts.map((post) =>
                    renderCalendarDayPostCard(h, {
                      key: post.id,
                      onOpenPost,
                      platformKeyPrefix: `cal-${post.id}`,
                      post,
                      showPlatforms,
                      showSchedule,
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

const renderCalendarPlatformIcons = <M>(
  h: Html.H<M>,
  keyPrefix: string,
  platforms: readonly SocialPlatform[],
) =>
  h.span.class("mt-2 flex flex-wrap gap-2 text-muted-foreground").children(
    platforms.map((platform) =>
      h.span
        .key(`${keyPrefix}-${platform}`)
        .attrs({
          "aria-label": socialPlatformMeta[platform].label,
          role: "img",
          title: socialPlatformMeta[platform].label,
        })
        .children(PealPlatformIcon(h, platform, "h-3 w-3")),
    ),
  );

const renderCalendarDayPostCard = <M>(
  h: Html.H<M>,
  params: {
    readonly key: string;
    readonly onOpenPost: (postId: string) => M;
    readonly platformKeyPrefix: string;
    readonly post: SamplePost;
    readonly showPlatforms: boolean;
    readonly showSchedule: boolean;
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
                  h.span.class("truncate lg:max-xl:sr-only").children(label),
                )
            : h.span
                .class("inline-flex items-center gap-1.5")
                .children(
                  h.span
                    .attr("aria-hidden", "true")
                    .class(`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass[post.status]}`),
                  label,
                ),
          params.showSchedule &&
            h.span
              .class("shrink-0 tabular-nums")
              .children(scheduleTimeLabel(post, params.timezone)),
        ),
      h.span
        .class(
          isWeek
            ? "mt-1.5 line-clamp-2 text-xs leading-snug font-medium text-foreground"
            : "text-sm font-medium text-foreground",
        )
        .children(post.title),
      params.showPlatforms &&
        (isWeek
          ? renderCalendarPlatformIcons(h, params.platformKeyPrefix, post.platforms)
          : h.span.class("flex flex-wrap gap-2 text-muted-foreground").children(
              post.platforms.map((platform) =>
                h.span
                  .key(`${params.platformKeyPrefix}-${platform}`)
                  .attrs({
                    "aria-label": socialPlatformMeta[platform].label,
                    role: "img",
                    title: socialPlatformMeta[platform].label,
                  })
                  .children(PealPlatformIcon(h, platform, "h-3 w-3")),
              ),
            )),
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
    ? "Slot already exists"
    : null;
};

const renderQueueAddSlotItem = <M>(h: Html.H<M>, options: PublishViewOptions<M>) => {
  const slots = options.queueSlots ?? [];
  const dayDraft = options.queueSlotDayDraft ?? 1;
  const timeDraft = options.queueSlotTimeDraft ?? "09:00";
  const queueSlotHint = resolveQueueSlotHint(slots, dayDraft, timeDraft.trim());

  return PealSettingsGroupItem(h, {
    children: [
      h.div.class("space-y-1.5").children(
        h.div.class("flex flex-wrap items-center gap-2").children(
          PealSelect(h, {
            className: "w-24",
            hideLabel: true,
            id: "queue-slot-day",
            label: "Queue slot day",
            onChange: (value) => {
              const parsed = Number(value);

              return options.onChangeQueueSlotDay !== undefined && !Number.isNaN(parsed)
                ? options.onChangeQueueSlotDay(parsed)
                : undefined;
            },
            options: QUEUE_DAY_LABELS.map((label, idx) => ({ label, value: String(idx) })),
            value: String(dayDraft),
          }),
          h.input
            .attrs({
              "aria-describedby": queueSlotHint !== null ? "queue-slot-hint" : undefined,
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
              options.onChangeQueueSlotTime !== undefined
                ? options.onChangeQueueSlotTime(value)
                : undefined,
            ),
          options.onAddQueueSlot !== undefined &&
            PealButton(h, {
              children: ["Add slot"],
              disabled: queueSlotHint !== null,
              focusableWhenDisabled: true,
              onPress: options.onAddQueueSlot,
              variant: "secondary",
            }),
        ),
        queueSlotHint !== null &&
          h.p
            .attr("id", "queue-slot-hint")
            .class("text-xs text-amber-700 dark:text-amber-400")
            .children(queueSlotHint),
      ),
    ],
    description: `Repeats every week in ${options.timezone} time.`,
    key: "queue-add-slot",
    layout: "split",
    title: "Add a queue slot",
  });
};

const renderQueueActiveSlotsItem = <M>(h: Html.H<M>, options: PublishViewOptions<M>) => {
  const slots = options.queueSlots ?? [];

  return PealSettingsGroupItem(h, {
    children: [
      slots.length === 0
        ? h.p
            .class("text-xs text-gray-500 dark:text-obsidian-400")
            .children("No weekly queue slots configured yet.")
        : h.div.class("flex flex-wrap gap-2").children(
            slots.map((slot) => {
              const dayLabel = QUEUE_DAY_LABELS[slot.dayOfWeek] ?? "Mon";

              return h.span
                .key(`qslot-${String(slot.dayOfWeek)}-${slot.time}`)
                .class(
                  "inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-xs font-medium tabular-nums text-gray-800 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-obsidian-100",
                )
                .children(
                  `${dayLabel} · ${slot.time}`,
                  options.onRemoveQueueSlot !== undefined &&
                    h.button
                      .attrs({
                        "aria-label": `Remove ${dayLabel} ${slot.time} slot`,
                        "data-slot": "icon-button",
                        type: "button",
                      })
                      .class(
                        "-mr-1.5 inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-300 dark:hover:bg-obsidian-600 dark:hover:text-white",
                      )
                      .on("click", options.onRemoveQueueSlot(slot.dayOfWeek, slot.time))
                      .children(PealIcon(h, pealIcons.x, "h-3 w-3")),
                );
            }),
          ),
    ],
    description: '"Next queue slot" in the composer picks the first free one.',
    key: "queue-active-slots",
    layout: "stacked",
    title: `Active weekly slots (${String(slots.length)})`,
  });
};

const renderQueueScheduleGroup = <M>(h: Html.H<M>, options: PublishViewOptions<M>) =>
  PealSettingsGroup(h, {
    children: [renderQueueAddSlotItem(h, options), renderQueueActiveSlotsItem(h, options)],
    description: "The times your workspace posts each week.",
    key: "queue-schedule-group",
    title: "Weekly queue schedule",
  });

const batchLabelMap = {
  completed: "Completed",
  open: "Open",
  revoked: "Revoked",
} as const;

const batchToneMap = {
  completed: "success",
  open: "lavender",
  revoked: "neutral",
} as const;

const renderReviewBatchesGroup = <M>(h: Html.H<M>, options: PublishViewOptions<M>) => {
  const batches = options.reviewBatches ?? [];

  return PealSettingsGroup(h, {
    children:
      batches.length === 0
        ? [
            PealSettingsGroupItem(h, {
              children: [
                options.onShareReviewBatch !== undefined &&
                  PealButton(h, {
                    children: ["Create review link"],
                    onPress: options.onShareReviewBatch,
                    size: "sm",
                    variant: "secondary",
                  }),
              ],
              description: "Share a link and your client can approve posts or request changes.",
              key: "review-batches-empty",
              layout: "inline",
              title: "No active review batches",
            }),
          ]
        : batches.map((batch) =>
            PealSettingsGroupItem(h, {
              children: [
                h.div.class("flex items-center gap-2").children(
                  PealBadge(h, {
                    label: `${String(batch.decidedCount)}/${String(batch.postCount)} decided`,
                    tone: batch.status === "completed" ? "success" : "blue",
                  }),
                  PealBadge(h, {
                    label: batchLabelMap[batch.status],
                    tone: batchToneMap[batch.status],
                  }),
                  // A completed batch's link still opens until it expires.
                  batch.status !== "revoked" &&
                    options.onRevokeReviewBatch !== undefined &&
                    PealButton(h, {
                      children: ["Revoke"],
                      onPress: options.onRevokeReviewBatch(batch.id),
                      size: "sm",
                      variant: "danger",
                    }),
                ),
              ],
              description: `Expires ${batch.expiresAtLabel}`,
              key: `batch-row-${batch.id}`,
              layout: "inline",
              title: batch.title,
            }),
          ),
    description: "Links that let a client review posts without signing in.",
    key: "review-batches-group",
    title: "Client review batches",
  });
};

const renderPublishQueueView = <M>(h: Html.H<M>, options: PublishViewOptions<M>) =>
  h.div
    .class("flex flex-col gap-8")
    .children(renderQueueScheduleGroup(h, options), renderReviewBatchesGroup(h, options));

const renderComposerDrawerContent = <M>(
  h: Html.H<M>,
  dialog: Parameters<Parameters<typeof Dialog<M>>[1]["view"]>[0],
  options: PublishViewOptions<M>,
) => {
  const portal = dialog.portal(h.div);
  if (portal === undefined) {
    return h.text("");
  }

  const composerEvaluation = evaluateComposerFromOptions(options.composer);
  const isNewPost = options.composer.draft.editingPostId === null;
  const drawerLabel = isNewPost ? "New post composer" : "Edit post composer";

  return portal.children(
    dialog.backdrop(
      h.div.class("fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px] dark:bg-black/70"),
    ),
    dialog
      .viewport(h.div.class("pointer-events-none fixed inset-0 z-40 flex justify-end p-0 sm:p-2"))
      .children(
        dialog
          .popup(
            h.div
              .attrs({ "aria-label": drawerLabel })
              .class(
                "pointer-events-auto relative z-50 flex h-full w-full max-w-5xl flex-col overflow-hidden bg-white shadow-2xl focus:outline-none sm:rounded-2xl sm:border sm:border-gray-200 dark:bg-obsidian-900 dark:sm:border-obsidian-800",
              ),
          )
          .children(
            h.header
              .class(
                "flex h-14 shrink-0 items-center justify-between gap-3 border-b border-gray-200 bg-white px-6 dark:border-obsidian-800 dark:bg-obsidian-900",
              )
              .children(
                h.div.class("flex items-center gap-2.5 text-sm").children(
                  h.button
                    .attrs({ type: "button" })
                    .class(
                      "cursor-pointer rounded-sm font-medium text-gray-500 transition-colors hover:text-gray-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-400 dark:hover:text-white",
                    )
                    .on("click", options.onRequestComposerDismiss ?? options.onCloseComposer)
                    .children("Publish"),
                  h.span
                    .attr("aria-hidden", "true")
                    .class("text-gray-400 dark:text-obsidian-400")
                    .children("›"),
                  dialog
                    .title(h.h2.class("font-medium text-gray-950 dark:text-white"))
                    .children(isNewPost ? "New post" : "Edit post"),
                ),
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
                  .children(PealIcon(h, pealIcons.x, "h-4 w-4")),
              ),
            h.div
              .class("flex-1 overflow-y-auto px-5 py-6 md:px-8")
              .children(ComposerView(h, options.composer, composerEvaluation)),
            ComposerStickyFooter(h, options.composer, composerEvaluation),
          ),
      ),
  );
};

const isPublishDisplayDirty = <M>(options: PublishViewOptions<M>): boolean =>
  options.viewMode !== "list" ||
  options.density !== "cards" ||
  options.sort !== "soonest" ||
  !options.showPublished ||
  options.displayProps.length !== defaultPublishDisplayProps.length;

const buildPublishViewModes = <M>(options: PublishViewOptions<M>) => [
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
  {
    active: false,
    icon: pealIcons.clock,
    id: "queue",
    label: "Queue",
    onSelect: options.onSelectViewMode("queue"),
  },
];

const renderPublishFilterBar = <M>(h: Html.H<M>, options: PublishViewOptions<M>) => {
  const { platformCounts, statusCounts } = countPostFacets(options.posts);
  const statusCount = (status: PostStatus): number => statusCounts[status];
  const platformCount = (platform: SocialPlatform): number => platformCounts[platform];
  const activeDisplayProps = new Set(options.displayProps);
  const properties = publishPropertyLabels.map(({ id, label }) => ({
    active: activeDisplayProps.has(id),
    id,
    label,
    onToggle: options.onToggleDisplayProp(id),
  }));

  return PealFilterSortBar(h, {
    activeFilterCategory: options.activeFilterCategory,
    display: {
      isDirty: isPublishDisplayDirty(options),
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
      properties,
      toggles: [
        {
          checked: options.showPublished,
          id: "show-published",
          label: "Show published posts",
          onToggle: options.onToggleShowPublished,
        },
      ],
      viewModes: buildPublishViewModes(options),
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
            count: statusCount("approved"),
            dotClass: statusDotClass.approved,
            label: "Approved",
            value: "approved",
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
  });
};

const renderLazyCalendarMonth = <M>(
  h: Html.H<M>,
  _cacheKey: string,
  sorted: readonly SamplePost[],
  totalPosts: number,
  calendarPeriodOffset: number,
  todayDateKey: string,
  timezone: string,
  onCalendarStep: ((delta: -1 | 0 | 1) => M) | undefined,
  onCreateForDate: (dateIso: string) => M,
  onOpenPost: (postId: string) => M,
  onSelectCalendarRange: (range: CalendarRange) => M,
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

  return h.div.class("space-y-2").children(
    renderCalendarToolbar(h, {
      groupAriaLabel: "Navigate months",
      nextAriaLabel: "Next month",
      onCalendarStep,
      prevAriaLabel: "Previous month",
      rightLabel: `${formatViewingCount(sorted.length, totalPosts, "post")} · ${timezone}`,
      title: monthModel.monthTitle,
    }),
    // Mobile agenda view (< sm) so every post in the month is readable with title, time, status, and platforms
    h.div.class("space-y-3 sm:hidden").children(
      agendaDays.length === 0
        ? h.div
            .class("flex flex-col items-start gap-3 rounded-2xl border border-border bg-card p-4")
            .children(
              h.p.class("text-sm text-muted-foreground").children("No posts scheduled this month."),
              PealButton(h, {
                children: ["Schedule a post"],
                onPress: onCreateForDate(mobileScheduleDateKey),
                size: "sm",
                variant: "secondary",
              }),
            )
        : [
            ...agendaDays.map((day) =>
              h.section
                .key(`agenda-${day.dateKey}`)
                .class("overflow-hidden rounded-2xl border border-border bg-card")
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
                          day.isToday && PealBadge(h, { label: "Today", tone: "blue" }),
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
                        .children(PealIcon(h, pealIcons.plus, "h-3.5 w-3.5")),
                    ),
                  h.div.class("divide-y divide-border").children(
                    day.posts.map((post) =>
                      renderCalendarDayPostCard(h, {
                        key: `agenda-post-${day.dateKey}-${post.id}`,
                        onOpenPost,
                        platformKeyPrefix: `agenda-plat-${post.id}`,
                        post,
                        showPlatforms: post.platforms.length > 0,
                        showSchedule: true,
                        timezone,
                        variant: "agenda",
                      }),
                    ),
                  ),
                ),
            ),
            h.div.class("pt-1").children(
              PealButton(h, {
                children: ["Schedule a post"],
                onPress: onCreateForDate(mobileScheduleDateKey),
                size: "sm",
                variant: "secondary",
              }),
            ),
          ],
    ),
    // Desktop 7-column calendar grid (sm and up)
    h.div
      .class("hidden overflow-hidden rounded-2xl border border-border bg-card sm:block")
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
                    .children(PealIcon(h, pealIcons.plus, "h-3 w-3")),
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
                      "cursor-pointer self-start rounded-sm px-1 text-left text-[10px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    )
                    .on("click", onSelectCalendarRange("week"))
                    .children(`+${String(matchingPosts.length - 3)} more`),
              );
          }),
        ),
      ),
  );
};

/**
 * Unified `Publish` screen combining reusable 2-level searchable Filter, Display popover
 * (`Cards` / `Rows` density, Ordering, Published toggle, Display Properties), hairline
 * Week/Month Calendar, and wide slide-over Composer drawer.
 */
export const PublishView = <M>(h: Html.H<M>, options: PublishViewOptions<M>) => {
  const query = options.searchQuery.trim().toLowerCase();
  const sorted = selectVisiblePosts(
    options.posts,
    query,
    options.showPublished,
    options.statusFilter,
    options.platformFilter,
    options.sort,
  );
  const visibleCount = options.visibleCount ?? PUBLISH_PAGE_SIZE;
  const pinnedPostId = options.pinnedPostId ?? null;
  const rowActions: PublishRowActions<M> = options.rowActions ?? {
    onBoostPost: options.onBoostPost,
    onCloseMenus: options.onCloseMenus,
    onDeletePost: options.onDeletePost,
    onDuplicatePost: options.onDuplicatePost,
    onOpenPost: options.onOpenPost,
    onRetryFailedPost: options.onRetryFailedPost,
    ...(options.onReviewPost !== undefined ? { onReviewPost: options.onReviewPost } : {}),
    onToggleRowMenu: options.onToggleRowMenu,
  };
  const showPreview = options.displayProps.includes("preview");
  const showPlatforms = options.displayProps.includes("platforms");
  const showSchedule = options.displayProps.includes("schedule");
  const showVerification = options.displayProps.includes("verification");
  const hasActiveFilters =
    query.length > 0 ||
    options.statusFilter !== "all" ||
    options.platformFilter !== "all" ||
    !options.showPublished;

  return h.div.class("space-y-4").children(
    h.div.class("flex flex-wrap items-center justify-between gap-2").children(
      PealTabs(h, {
        active: options.viewMode,
        ariaLabel: "Publish view",
        items: [
          { id: "list", label: "List" },
          { id: "calendar", label: "Calendar" },
          { id: "queue", label: "Queue" },
        ],
        onSelect: options.onSelectViewMode,
      }),
    ),
    options.viewMode !== "queue" && renderPublishFilterBar(h, options),

    // Empty state for List view
    options.viewMode === "list" &&
      sorted.length === 0 &&
      PealEmptyState(h, {
        action: [
          ...(hasActiveFilters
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
        description: hasActiveFilters
          ? "No posts match the current search or filters."
          : "Write a post once, then schedule it to every channel you connect.",
        title: hasActiveFilters ? "No matching posts" : "No posts yet",
        variant: "posts",
      }),

    // List view: Compact Rows density
    options.viewMode === "list" &&
      sorted.length > 0 &&
      options.density === "rows" &&
      h.lazy(
        renderLazyPostRows<M>,
        "publish-rows",
        sorted,
        visibleCount,
        options.posts.length,
        pinnedPostId,
        rowActions,
        options.openRowMenuId,
        options.timezone,
        showPlatforms,
        showPreview,
        showSchedule,
        showVerification,
        options.onLoadMore,
      ),

    // List view: Spacious Cards density (default)
    options.viewMode === "list" &&
      sorted.length > 0 &&
      options.density === "cards" &&
      h.lazy(
        renderLazyPostCards<M>,
        "publish-cards",
        sorted,
        visibleCount,
        options.posts.length,
        pinnedPostId,
        rowActions,
        options.openRowMenuId,
        options.timezone,
        options.composer.connections,
        options.reviewMedia ?? EMPTY_MEDIA_ASSETS,
        options.composer.mediaAssets,
        showPlatforms,
        showPreview,
        showSchedule,
        showVerification,
        options.onLoadMore,
      ),

    // Calendar Week view
    options.viewMode === "calendar" &&
      options.calendarRange === "week" &&
      h.lazy(
        renderLazyCalendarWeek<M>,
        "publish-calendar-week",
        sorted,
        options.calendarPeriodOffset ?? 0,
        resolveCalendarTodayKey(options.useCurrentDate === true, options.timezone),
        options.timezone,
        showSchedule,
        showPlatforms,
        options.onCalendarStep,
        options.onCreateForDate,
        options.onOpenPost,
      ),

    // Calendar Month view (7-column calendar grid on desktop, agenda on mobile)
    options.viewMode === "calendar" &&
      options.calendarRange === "month" &&
      h.lazy(
        renderLazyCalendarMonth<M>,
        "publish-calendar-month",
        sorted,
        options.posts.length,
        options.calendarPeriodOffset ?? 0,
        resolveCalendarTodayKey(options.useCurrentDate === true, options.timezone),
        options.timezone,
        options.onCalendarStep,
        options.onCreateForDate,
        options.onOpenPost,
        options.onSelectCalendarRange,
      ),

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
