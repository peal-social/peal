import {
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealEmptyState,
  PealTabs,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { PostStatus, SamplePost } from "../../state/WorkspaceData.ts";

export type PostsFilter = "all" | PostStatus;

export interface PostsViewOptions<M> {
  readonly activeFilter: PostsFilter;
  readonly onBoostPost: (postId: string) => M;
  readonly onChangeSearchQuery: (query: string) => M;
  readonly onCreatePost: M;
  readonly onEditPost: (postId: string) => M;
  readonly onOpenReviewBatch: M;
  readonly onRetryFailedPost: (postId: string) => M;
  readonly onSelectFilter: (filter: PostsFilter) => M;
  readonly posts: readonly SamplePost[];
  readonly reviewShareLink: string;
  readonly searchQuery: string;
}

const statusTone: Readonly<
  Record<PostStatus, "neutral" | "blue" | "lavender" | "success" | "danger">
> = {
  draft: "neutral",
  failed: "danger",
  inReview: "lavender",
  published: "success",
  scheduled: "blue",
};

const statusLabel: Readonly<Record<PostStatus, string>> = {
  draft: "Draft",
  failed: "Failed",
  inReview: "In review",
  published: "Published",
  scheduled: "Scheduled",
};

/** Filterable Posts queue with instant search, preserved-draft failure retry, live verification badges, and 1-click Meta Boost. */
export const PostsView = <M>(h: Html.H<M>, options: PostsViewOptions<M>) => {
  const statusFiltered =
    options.activeFilter === "all"
      ? options.posts
      : options.posts.filter((post) => post.status === options.activeFilter);

  const query = options.searchQuery.trim().toLowerCase();
  const filtered =
    query.length === 0
      ? statusFiltered
      : statusFiltered.filter((post) => {
          const platforms = post.platforms
            .map((platform) => socialPlatformMeta[platform].label)
            .join(" ");

          return `${post.title} ${post.text} ${platforms}`.toLowerCase().includes(query);
        });

  const failedCount = options.posts.filter((post) => post.status === "failed").length;
  const reviewCount = options.posts.filter((post) => post.status === "inReview").length;

  return h.div.class("space-y-4").children(
    reviewCount > 0 &&
      PealCallout(h, {
        action: [
          PealButton(h, {
            children: ["Open review link"],
            onPress: options.onOpenReviewBatch,
            size: "sm",
            variant: "secondary",
          }),
        ],
        body: options.reviewShareLink,
        title: `${String(reviewCount)} awaiting review`,
        tone: "lavender",
      }),
    h.div.class("flex flex-wrap items-center justify-between gap-3").children(
      PealTabs(h, {
        active: options.activeFilter,
        ariaLabel: "Filter posts by status",
        items: [
          { badge: String(options.posts.length), id: "all", label: "All" },
          { id: "scheduled", label: "Scheduled" },
          {
            ...(reviewCount > 0 ? { badge: String(reviewCount) } : {}),
            id: "inReview",
            label: "In review",
          },
          { id: "published", label: "Published" },
          {
            ...(failedCount > 0 ? { badge: String(failedCount) } : {}),
            id: "failed",
            label: "Failed",
          },
          { id: "draft", label: "Drafts" },
        ],
        onSelect: options.onSelectFilter,
      }),
      h.input
        .attrs({
          "aria-label": "Search posts",
          placeholder: "Filter posts...",
          type: "search",
        })
        .class(
          "h-8 w-full rounded-lg border border-zinc-200/90 bg-white px-2.5 text-xs text-zinc-950 placeholder:text-zinc-400 transition-colors hover:border-zinc-300 focus:border-zinc-400 focus:outline-none sm:w-52 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:hover:border-zinc-700 dark:focus:border-zinc-600",
        )
        .value(options.searchQuery)
        .on("input", ({ value }) => options.onChangeSearchQuery(value)),
    ),
    filtered.length === 0 &&
      PealEmptyState(h, {
        action: [
          PealButton(h, {
            children: ["New post"],
            onPress: options.onCreatePost,
            size: "sm",
            variant: "primary",
          }),
        ],
        description:
          query.length > 0
            ? `No posts matching "${options.searchQuery}".`
            : "No posts in this filter.",
        title: "No posts",
      }),
    filtered.length > 0 &&
      h.div.class("space-y-3").children(
        filtered.map((post) => {
          const canBoost =
            post.status === "published" &&
            (post.platforms.includes("instagram") || post.platforms.includes("facebook"));

          return PealCard(h, {
            action: [
              PealBadge(h, { label: statusLabel[post.status], tone: statusTone[post.status] }),
              post.liveVerified && PealBadge(h, { label: "Live verified", tone: "success" }),
              post.linkedAdCampaignId !== null &&
                PealBadge(h, { label: "Linked to Meta Ad", tone: "lavender" }),
            ],
            children: [
              h.div.class("space-y-3").children(
                h.p
                  .class("text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300")
                  .children(post.text),
                h.div.class("flex flex-wrap items-center gap-1.5").children(
                  post.platforms.map((platform) =>
                    h.span
                      .key(`${post.id}-${platform}`)
                      .class(
                        `inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium ${socialPlatformMeta[platform].badgeClass}`,
                      )
                      .children(
                        h.span.class(
                          `h-1.5 w-1.5 rounded-full ${socialPlatformMeta[platform].dotClass}`,
                        ),
                        socialPlatformMeta[platform].label,
                      ),
                  ),
                ),
                post.liveVerifiedNote !== null &&
                  h.p
                    .class("text-xs text-emerald-700 dark:text-emerald-400")
                    .children(`✓ ${post.liveVerifiedNote}`),
                post.status === "failed" &&
                  post.failureReason !== null &&
                  PealCallout(h, {
                    action: [
                      PealButton(h, {
                        children: ["Retry"],
                        onPress: options.onRetryFailedPost(post.id),
                        size: "sm",
                        variant: "primary",
                      }),
                    ],
                    body: post.failureReason,
                    title: "Draft saved",
                    tone: "danger",
                  }),
                h.div
                  .class(
                    "flex flex-wrap items-center justify-end gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800/80",
                  )
                  .children(
                    canBoost &&
                      PealButton(h, {
                        children: ["Boost"],
                        onPress: options.onBoostPost(post.id),
                        size: "sm",
                        variant: "secondary",
                      }),
                    PealButton(h, {
                      children: ["Edit"],
                      onPress: options.onEditPost(post.id),
                      size: "sm",
                      variant: "secondary",
                    }),
                  ),
              ),
            ],
            description: post.scheduledAtLabel,
            key: post.id,
            title: post.title,
          });
        }),
      ),
  );
};
