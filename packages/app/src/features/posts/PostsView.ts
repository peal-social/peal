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
  readonly onCreatePost: M;
  readonly onEditPost: (postId: string) => M;
  readonly onOpenReviewBatch: M;
  readonly onRetryFailedPost: (postId: string) => M;
  readonly onSelectFilter: (filter: PostsFilter) => M;
  readonly posts: readonly SamplePost[];
  readonly reviewShareLink: string;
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
  failed: "Failed · Draft preserved",
  inReview: "In review",
  published: "Published",
  scheduled: "Scheduled",
};

/** Filterable Posts queue with preserved-draft failure retry, live verification badges, and 1-click Meta Boost. */
export const PostsView = <M>(h: Html.H<M>, options: PostsViewOptions<M>) => {
  const filtered =
    options.activeFilter === "all"
      ? options.posts
      : options.posts.filter((post) => post.status === options.activeFilter);

  const failedCount = options.posts.filter((post) => post.status === "failed").length;
  const reviewCount = options.posts.filter((post) => post.status === "inReview").length;

  return h.div.class("space-y-4").children(
    reviewCount > 0 &&
      PealCallout(h, {
        action: [
          PealButton(h, {
            children: ["Open mobile review link"],
            onPress: options.onOpenReviewBatch,
            size: "sm",
            variant: "lavender",
          }),
        ],
        body: `Zero-login weekly review batch ready at ${options.reviewShareLink} — clients can approve or request changes from mobile with no Peal account required.`,
        title: `${String(reviewCount)} post(s) awaiting client approval`,
        tone: "lavender",
      }),
    PealTabs(h, {
      active: options.activeFilter,
      ariaLabel: "Filter posts by status",
      items: [
        { badge: String(options.posts.length), id: "all", label: "All posts" },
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
    filtered.length === 0 &&
      PealEmptyState(h, {
        action: [
          PealButton(h, {
            children: ["Compose a post"],
            onPress: options.onCreatePost,
            size: "sm",
            variant: "primary",
          }),
        ],
        description: "No posts match this status filter right now.",
        title: "Nothing in this queue",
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
            key: post.id,
            children: [
              h.div.class("space-y-3").children(
                h.p.class("text-sm leading-relaxed text-neutral-800").children(post.text),
                h.div
                  .class("flex flex-wrap items-center gap-1.5")
                  .children(
                    post.platforms.map((platform) =>
                      h.span
                        .key(`${post.id}-${platform}`)
                        .class(
                          `inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${socialPlatformMeta[platform].badgeClass}`,
                        )
                        .children(socialPlatformMeta[platform].label),
                    ),
                  ),
                post.liveVerifiedNote !== null &&
                  h.p.class("text-xs text-emerald-700").children(`✓ ${post.liveVerifiedNote}`),
                post.status === "failed" &&
                  post.failureReason !== null &&
                  PealCallout(h, {
                    action: [
                      PealButton(h, {
                        children: ["Retry publish"],
                        onPress: options.onRetryFailedPost(post.id),
                        size: "sm",
                        variant: "primary",
                      }),
                    ],
                    body: post.failureReason,
                    title: "Draft preserved — nothing lost",
                    tone: "danger",
                  }),
                h.div
                  .class(
                    "flex flex-wrap items-center justify-end gap-2 border-t border-neutral-100 pt-3",
                  )
                  .children(
                    canBoost &&
                      PealButton(h, {
                        children: ["Boost post (Change Sheet)"],
                        onPress: options.onBoostPost(post.id),
                        size: "sm",
                        variant: "lavender",
                      }),
                    PealButton(h, {
                      children: ["Edit in Composer"],
                      onPress: options.onEditPost(post.id),
                      size: "sm",
                      variant: "secondary",
                    }),
                  ),
              ),
            ],
            description: post.scheduledAtLabel,
            title: post.title,
          });
        }),
      ),
  );
};
