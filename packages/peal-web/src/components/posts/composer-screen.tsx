"use client";

import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { DateTime } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { Button } from "peal-ui/components/button";
import { Skeleton } from "peal-ui/components/skeleton";
import { useCallback, useMemo } from "react";

import { rosterAtom } from "#channels/accounts.ts";
import { channelName } from "#channels/channel-name.ts";
import { PostFollowUp } from "#components/follow-ups/post-follow-up.tsx";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { Composer } from "#components/posts/composer.tsx";
import { DuplicatePost } from "#components/posts/duplicate-post.tsx";
import { PostChannels } from "#components/posts/post-channels.tsx";
import { PostCommands } from "#components/posts/post-commands.tsx";
import { PostDetail } from "#components/posts/post-detail.tsx";
import { PostLinks } from "#components/posts/post-links.tsx";
import { PostMaker } from "#components/recycling/post-maker.tsx";
import { PostRepeat } from "#components/recycling/post-repeat.tsx";
import { PostReviewSection } from "#components/review/post-review-section.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { Link } from "#i18n/navigation.ts";
import { useRefreshWhileVisible } from "#notices/use-refresh-while-visible.ts";
import { isDue } from "#posts/publish-now.ts";
import { postOf, socialChannelsOf } from "#posts/shapes.ts";
import type {
  ApprovalPolicy,
  Permission,
  Post,
  SocialChannel,
} from "#posts/shapes.ts";
import { approvalsAtom, postAtom, postKey } from "#publishing/atoms.ts";
import { postTagIds } from "#tags/atoms.ts";

interface ComposerScreenProps {
  readonly permissions: readonly Permission[];
  /** None for a new post. */
  readonly postId: string | undefined;
  /**
   * Where a new post's schedule starts, as the calendar's `?at=` wrote it;
   * the composer ignores a value that names no time to come.
   */
  readonly startAt?: string | undefined;
  /** The signed-in user. */
  readonly userId: string;
  readonly workspaceId: string;
}

const Loading = ({ label }: { readonly label: string }) => (
  <div className="flex flex-col gap-4" aria-busy="true">
    <span className="sr-only">{label}</span>
    <Skeleton className="h-8 w-1/3" />
    <Skeleton className="h-32 w-full" />
    <Skeleton className="h-24 w-full" />
  </div>
);

const Failed = ({
  label,
  onRetry,
}: {
  readonly label: string;
  readonly onRetry: () => void;
}) => {
  const t = useTranslations("Posts.Composer");

  return (
    <div className="flex flex-col items-start gap-3" role="alert">
      <p className="text-sm">{label}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        {t("retry")}
      </Button>
    </div>
  );
};

// The workspace's approval policy, or none while it is not known: the
// composer then asks for no approval the model would not take, and offers
// nothing that only holds where posts never wait.
const useApprovalPolicy = (workspaceId: string): ApprovalPolicy | undefined => {
  const settings = useAtomValue(approvalsAtom(workspaceId));

  return AsyncResult.isSuccess(settings) ? settings.value : undefined;
};

// While a scheduled post is due, how often its page reads it again, until
// it is publishing: the live read may be refused (MIGRATION.md).
const refreshWhileDue = 5000;

/**
 * What a post's page shows under the composer or the detail: the rule
 * that repeats it, its follow-up, and its review (approvals, comments,
 * review links).
 */
const PostSections = ({
  channels,
  permissions,
  post,
  workspaceId,
}: {
  readonly channels: readonly SocialChannel[];
  readonly permissions: readonly Permission[];
  readonly post: Post;
  readonly workspaceId: string;
}) => (
  <>
    <PostMaker postId={post.id} workspaceId={workspaceId} />
    <PostRepeat
      permissions={permissions}
      postId={post.id}
      stage={post.written.status._tag}
      workspaceId={workspaceId}
    />
    <PostFollowUp
      permissions={permissions}
      platformOf={(socialAccountId) =>
        channels.find((channel) => channel.id === socialAccountId)?.platform
      }
      postId={post.id}
      stage={post.written.status._tag}
      targets={post.written.targets}
      workspaceId={workspaceId}
    />
    <PostReviewSection
      channels={channels.map((channel) => ({
        id: channel.id,
        name: channelName(channel),
        platform: channel.platform,
      }))}
      permissions={permissions}
      post={post.written}
      postId={post.id}
      workspaceId={workspaceId}
    />
  </>
);

const ExistingPost = ({
  channels,
  permissions,
  postId,
  userId,
  workspaceId,
}: ComposerScreenProps & {
  readonly channels: readonly SocialChannel[];
  readonly postId: string;
}) => {
  const t = useTranslations("Posts.Composer");
  const tAds = useTranslations("Ads.boost");
  const workspaceHref = useWorkspaceHref();
  const query = postAtom(postKey(workspaceId, postId));
  const result = useAtomValue(query);
  const retry = useAtomRefresh(query);
  const tags = useAtomValue(postTagIds(postKey(workspaceId, postId)));
  const approvalPolicy = useApprovalPolicy(workspaceId);

  const post =
    AsyncResult.isSuccess(result) && result.value !== null
      ? postOf(postId, result.value)
      : null;

  const refreshDue = useCallback(() => {
    if (post !== null && isDue(post, DateTime.nowUnsafe())) {
      retry();
    }
  }, [post, retry]);

  useRefreshWhileVisible(refreshDue, refreshWhileDue);

  if (AsyncResult.isFailure(result)) {
    return <Failed label={t("loadFailed")} onRetry={retry} />;
  }

  if (AsyncResult.isSuccess(result) && result.value === null) {
    return (
      <p className="text-muted-foreground text-sm">{t("errors.notFound")}</p>
    );
  }

  if (post === null || !AsyncResult.isSuccess(tags)) {
    return <Loading label={t("loading")} />;
  }

  // Once it went out, or was cancelled, the page tells how it went.
  return post.status === "draft" ||
    post.status === "awaitingApproval" ||
    post.status === "scheduled" ? (
    <div className="flex flex-col gap-6">
      <PostCommands
        channels={channels}
        permissions={permissions}
        post={post}
        workspaceId={workspaceId}
      />
      <Composer
        key={`${post.id}/${String(
          post.targets.filter(({ dropped }) => dropped).length
        )}`}
        approvalPolicy={approvalPolicy}
        channels={channels}
        newPostId={post.id}
        permissions={permissions}
        post={post}
        tagIds={tags.value}
        userId={userId}
        workspaceId={workspaceId}
      />
      <PostChannels
        approvalPolicy={approvalPolicy}
        channels={channels}
        permissions={permissions}
        post={post}
        userId={userId}
        workspaceId={workspaceId}
      />
      <PostSections
        channels={channels}
        permissions={permissions}
        post={post}
        workspaceId={workspaceId}
      />
    </div>
  ) : (
    <div className="flex flex-col gap-6">
      <PostCommands
        channels={channels}
        permissions={permissions}
        post={post}
        workspaceId={workspaceId}
      />
      <PostDetail
        actions={
          <DuplicatePost
            permissions={permissions}
            postId={post.id}
            workspaceId={workspaceId}
          />
        }
        adsLink={
          <Button
            variant="outline"
            render={<Link href={workspaceHref(workspaceId, "/ads")} />}
          >
            {tAds("toAds")}
          </Button>
        }
        channels={channels}
        permissions={permissions}
        post={post}
        workspaceId={workspaceId}
      />
      {post.shortenLinks && permissions.includes("analytics:read") ? (
        <PostLinks
          channels={channels}
          postId={post.id}
          workspaceId={workspaceId}
        />
      ) : null}
      <PostSections
        channels={channels}
        permissions={permissions}
        post={post}
        workspaceId={workspaceId}
      />
    </div>
  );
};

// A new post's id, made once for the page: its first save writes it, and
// a save sent again is the same post.
const useNewPostId = (): string =>
  useMemo(() => globalThis.crypto.randomUUID(), []);

/**
 * The composer, once the workspace's channels and the post are read, or
 * for a post that went out, how it went. It renders in the browser only,
 * where the person's time zone is known.
 */
export const ComposerScreen = ({
  permissions,
  postId,
  startAt,
  userId,
  workspaceId,
}: ComposerScreenProps) => {
  const t = useTranslations("Posts.Composer");
  const hydrated = useHydrated();
  const query = rosterAtom(workspaceId);
  const roster = useAtomValue(query);
  const retry = useAtomRefresh(query);
  const approvalPolicy = useApprovalPolicy(workspaceId);
  const newPostId = useNewPostId();

  if (!hydrated || AsyncResult.isInitial(roster)) {
    return <Loading label={t("channelsLoading")} />;
  }

  if (AsyncResult.isFailure(roster)) {
    return <Failed label={t("channelsFailed")} onRetry={retry} />;
  }

  const channels = socialChannelsOf(roster.value);

  // The way back is the breadcrumb's Posts (DESIGN.md, "The frame"),
  // whatever the post is: never a link of the page's own.
  return postId === undefined ? (
    <Composer
      approvalPolicy={approvalPolicy}
      channels={channels}
      newPostId={newPostId}
      permissions={permissions}
      post={undefined}
      startAt={startAt}
      tagIds={[]}
      userId={userId}
      workspaceId={workspaceId}
    />
  ) : (
    <ExistingPost
      channels={channels}
      permissions={permissions}
      postId={postId}
      userId={userId}
      workspaceId={workspaceId}
    />
  );
};
