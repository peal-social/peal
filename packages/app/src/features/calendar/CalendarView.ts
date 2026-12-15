import { cx, PealBadge, PealButton, PealCard, PealTabs, socialPlatformMeta } from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { PostStatus, SamplePost } from "../../state/WorkspaceData.ts";

export type CalendarRange = "week" | "month";

const weekDays: readonly {
  readonly dateNumber: string;
  readonly day: SamplePost["dayOfWeek"];
  readonly isToday?: boolean;
}[] = [
  { dateNumber: "15", day: "Mon" },
  { dateNumber: "16", day: "Tue", isToday: true },
  { dateNumber: "17", day: "Wed" },
  { dateNumber: "18", day: "Thu" },
  { dateNumber: "19", day: "Fri" },
  { dateNumber: "20", day: "Sat" },
  { dateNumber: "21", day: "Sun" },
];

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

export interface CalendarViewOptions<M> {
  readonly onCreateForDay: (day: SamplePost["dayOfWeek"]) => M;
  readonly onOpenPost: (postId: string) => M;
  readonly onOpenReviewLink: M;
  readonly onSelectRange: (range: CalendarRange) => M;
  readonly posts: readonly SamplePost[];
  readonly range: CalendarRange;
  readonly timezone: string;
}

/** Calm hairline weekly & monthly publishing calendar across all 8 social networks. */
export const CalendarView = <M>(h: Html.H<M>, options: CalendarViewOptions<M>) =>
  h.div.class("space-y-5").children(
    h.div.class("flex flex-wrap items-center justify-between gap-3").children(
      PealTabs(h, {
        active: options.range,
        ariaLabel: "Calendar range",
        items: [
          { badge: String(options.posts.length), id: "week", label: "Week" },
          { id: "month", label: "Month" },
        ],
        onSelect: options.onSelectRange,
      }),
      h.div.class("flex flex-wrap items-center gap-2.5").children(
        h.span
          .class("text-xs tabular-nums text-zinc-500 dark:text-zinc-400")
          .children(`Dec 15–21 · ${options.timezone}`),
        PealButton(h, {
          children: ["Share review link"],
          onPress: options.onOpenReviewLink,
          size: "sm",
          variant: "secondary",
        }),
      ),
    ),
    options.range === "week" &&
      h.div
        .class(
          "grid grid-cols-1 divide-y divide-zinc-100 overflow-hidden rounded-xl border border-zinc-200/80 bg-white md:grid-cols-2 lg:grid-cols-7 lg:divide-x lg:divide-y-0 dark:divide-zinc-800/80 dark:border-zinc-800/90 dark:bg-zinc-900/40",
        )
        .children(
          weekDays.map(({ dateNumber, day, isToday }) => {
            const dayPosts = options.posts.filter((post) => post.dayOfWeek === day);

            return h.section
              .key(day)
              .class(
                cx(
                  "group/day flex min-h-52 flex-col p-2.5",
                  isToday === true && "bg-zinc-50/45 dark:bg-zinc-900/75",
                ),
              )
              .children(
                h.header.class("mb-2.5 flex items-center justify-between px-1").children(
                  h.div
                    .class("flex items-center gap-1.5")
                    .children(
                      h.span
                        .class(
                          cx(
                            "text-xs font-medium",
                            isToday === true
                              ? "text-zinc-950 dark:text-zinc-50"
                              : "text-zinc-500 dark:text-zinc-400",
                          ),
                        )
                        .children(day),
                      h.span
                        .class(
                          cx(
                            "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-medium tabular-nums",
                            isToday === true
                              ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                              : "text-zinc-500 dark:text-zinc-400",
                          ),
                        )
                        .children(dateNumber),
                    ),
                  h.button
                    .attrs({ "aria-label": `Schedule post on ${day}`, type: "button" })
                    .class(
                      "inline-flex h-5 w-5 items-center justify-center rounded text-xs text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer",
                    )
                    .on("click", options.onCreateForDay(day))
                    .children("+"),
                ),
                dayPosts.length === 0 &&
                  h.button
                    .attrs({ "aria-label": `Add post on ${day}`, type: "button" })
                    .class(
                      "flex flex-1 items-center justify-center rounded-lg border border-dashed border-transparent py-6 text-[11px] text-zinc-500 transition-colors hover:border-zinc-200 hover:bg-zinc-50/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-100 cursor-pointer",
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
                          "group w-full rounded-lg border border-zinc-200/80 bg-white p-2.5 text-left shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition-all hover:border-zinc-300 hover:bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-950/75 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-900 cursor-pointer",
                        )
                        .on("click", options.onOpenPost(post.id))
                        .children(
                          h.div
                            .class(
                              "flex items-center gap-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400",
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
                              "mt-1.5 text-xs font-medium leading-snug text-zinc-900 dark:text-zinc-100 line-clamp-2",
                            )
                            .children(post.title),
                          h.p
                            .class("mt-1 text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums")
                            .children(post.scheduledAtLabel),
                          h.div.class("mt-2 flex flex-wrap gap-1").children(
                            post.platforms.map((platform) =>
                              h.span
                                .key(`${post.id}-${platform}`)
                                .class(
                                  "inline-flex items-center gap-1 rounded border border-zinc-200/80 bg-zinc-50/70 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300",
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
    options.range === "month" &&
      PealCard(h, {
        children: [
          h.div.class("divide-y divide-zinc-100 dark:divide-zinc-800/80").children(
            options.posts.map((post) =>
              h.div
                .key(post.id)
                .class(
                  "flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0",
                )
                .children(
                  h.div.class("min-w-0 space-y-1").children(
                    h.div.class("flex flex-wrap items-center gap-2").children(
                      h.span
                        .class("text-[13px] font-medium text-zinc-950 dark:text-zinc-50")
                        .children(post.title),
                      PealBadge(h, {
                        label: statusLabel[post.status],
                        tone: statusTone[post.status],
                      }),
                      post.liveVerified &&
                        PealBadge(h, { label: "Live verified", tone: "success" }),
                    ),
                    h.p
                      .class("text-xs text-zinc-500 dark:text-zinc-400")
                      .children(
                        `${post.scheduledAtLabel} · ${post.platforms.map((p) => socialPlatformMeta[p].label).join(", ")}`,
                      ),
                  ),
                  PealButton(h, {
                    children: ["Edit"],
                    onPress: options.onOpenPost(post.id),
                    size: "sm",
                    variant: "secondary",
                  }),
                ),
            ),
          ),
        ],
        title: "December 2026",
      }),
  );
