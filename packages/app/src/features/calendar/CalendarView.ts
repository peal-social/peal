import { PealBadge, PealButton, PealCard, PealTabs, socialPlatformMeta } from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { PostStatus, SamplePost } from "../../state/WorkspaceData.ts";

export type CalendarRange = "week" | "month";

const weekDays: readonly SamplePost["dayOfWeek"][] = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
];

const statusLabel: Readonly<Record<PostStatus, string>> = {
  draft: "Draft",
  failed: "Failed · Draft preserved",
  inReview: "Client review",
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

export interface CalendarViewOptions<M> {
  readonly onCreateForDay: (day: SamplePost["dayOfWeek"]) => M;
  readonly onOpenPost: (postId: string) => M;
  readonly onOpenReviewLink: M;
  readonly onSelectRange: (range: CalendarRange) => M;
  readonly posts: readonly SamplePost[];
  readonly range: CalendarRange;
  readonly timezone: string;
}

/** Weekly and monthly scheduling calendar showing all 8 social networks cleanly across desktop and 390px mobile. */
export const CalendarView = <M>(h: Html.H<M>, options: CalendarViewOptions<M>) =>
  h.div.class("space-y-5").children(
    h.div.class("flex flex-wrap items-center justify-between gap-3").children(
      PealTabs(h, {
        active: options.range,
        ariaLabel: "Calendar range",
        items: [
          { badge: String(options.posts.length), id: "week", label: "Week view" },
          { id: "month", label: "Month overview" },
        ],
        onSelect: options.onSelectRange,
      }),
      h.div.class("flex flex-wrap items-center gap-2").children(
        PealBadge(h, { label: options.timezone, tone: "neutral" }),
        PealButton(h, {
          children: ["Preview client review link"],
          onPress: options.onOpenReviewLink,
          size: "sm",
          variant: "secondary",
        }),
      ),
    ),
    options.range === "week" &&
      h.div.class("grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-7").children(
        weekDays.map((day) => {
          const dayPosts = options.posts.filter((post) => post.dayOfWeek === day);

          return h.section
            .key(day)
            .class(
              "flex min-h-44 flex-col rounded-xl border border-neutral-200 bg-white p-3 shadow-2xs",
            )
            .children(
              h.header
                .class("mb-2.5 flex items-center justify-between border-b border-neutral-100 pb-2")
                .children(
                  h.span
                    .class("text-xs font-semibold uppercase tracking-wide text-neutral-700")
                    .children(day),
                  h.button
                    .attrs({ "aria-label": `Schedule post on ${day}`, type: "button" })
                    .class(
                      "rounded-md px-1.5 py-0.5 text-xs font-medium text-[#415eee] hover:bg-[#eef1fe] cursor-pointer",
                    )
                    .on("click", options.onCreateForDay(day))
                    .children("+ Add"),
                ),
              dayPosts.length === 0 &&
                h.p
                  .class("my-auto py-4 text-center text-xs text-neutral-400")
                  .children("Open slot"),
              dayPosts.length > 0 &&
                h.div.class("space-y-2").children(
                  dayPosts.map((post) =>
                    h.button
                      .key(post.id)
                      .attrs({ type: "button" })
                      .class(
                        "w-full rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 text-left transition-colors hover:border-[#415eee] hover:bg-[#eef1fe]/40 cursor-pointer",
                      )
                      .on("click", options.onOpenPost(post.id))
                      .children(
                        h.div.class("flex flex-wrap items-center justify-between gap-1").children(
                          PealBadge(h, {
                            label: statusLabel[post.status],
                            tone: statusTone[post.status],
                          }),
                        ),
                        h.p
                          .class("mt-1.5 text-xs font-semibold text-neutral-950 line-clamp-2")
                          .children(post.title),
                        h.p
                          .class("mt-1 text-[11px] text-neutral-500")
                          .children(post.scheduledAtLabel),
                        h.div
                          .class("mt-2 flex flex-wrap gap-1")
                          .children(
                            post.platforms.map((platform) =>
                              h.span
                                .key(`${post.id}-${platform}`)
                                .class(
                                  `inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${socialPlatformMeta[platform].badgeClass}`,
                                )
                                .children(socialPlatformMeta[platform].shortLabel),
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
          h.div.class("divide-y divide-neutral-100").children(
            options.posts.map((post) =>
              h.div
                .key(post.id)
                .class(
                  "flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0",
                )
                .children(
                  h.div.class("min-w-0 space-y-1").children(
                    h.div.class("flex flex-wrap items-center gap-2").children(
                      h.span.class("text-sm font-semibold text-neutral-950").children(post.title),
                      PealBadge(h, {
                        label: statusLabel[post.status],
                        tone: statusTone[post.status],
                      }),
                      post.liveVerified &&
                        PealBadge(h, { label: "Live verified", tone: "success" }),
                    ),
                    h.p
                      .class("text-xs text-neutral-600")
                      .children(
                        `${post.scheduledAtLabel} · ${post.platforms.map((p) => socialPlatformMeta[p].label).join(", ")}`,
                      ),
                  ),
                  PealButton(h, {
                    children: ["Edit in Composer"],
                    onPress: options.onOpenPost(post.id),
                    size: "sm",
                    variant: "secondary",
                  }),
                ),
            ),
          ),
        ],
        description: "December 2026 queue across all connected social channels",
        title: "Monthly publishing slate",
      }),
  );
