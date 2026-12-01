"use client";

import { DateTime } from "effect";
import { useFormatter, useTranslations } from "next-intl";
import type { ConversationRow } from "peal-domain-inbox/Conversation/ConversationStore";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import type { ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import type { ComponentType, ReactNode } from "react";

import { useChannelName } from "./inbox-views.tsx";
import type { InboxAccount } from "./inbox-views.tsx";

// The inbox's rows (DESIGN.md, "Split view"): each a link to the item it
// opens beside the list, one line naming it with the time of its latest
// news at its end, one line of counts under it, and a dot while something
// waits. The row open is marked (`aria-current`).

/** A link of the app, which the list gives, so tests render without Next. */
export type InboxRowLink = ComponentType<{
  readonly "aria-current"?: "page";
  readonly children: ReactNode;
  readonly className: string;
  readonly href: string;
}>;

// A row's time: its day, in the reader's zone.
const useDay = () => {
  const format = useFormatter();

  return (at: DateTime.Utc): string =>
    format.dateTime(DateTime.toDateUtc(at), { day: "numeric", month: "short" });
};

const InboxRow = ({
  current,
  href,
  link: Link,
  title,
  waiting,
  when,
  under,
}: {
  readonly current: boolean;
  readonly href: string;
  readonly link: InboxRowLink;
  readonly title: string;
  /** Whether something in it waits for the workspace. */
  readonly waiting: boolean;
  readonly when: string | null;
  readonly under: string;
}) => (
  <li>
    <Link
      href={href}
      className="hover:bg-muted/60 focus-visible:ring-ring/50 aria-[current=page]:bg-accent flex flex-col gap-0.5 px-4 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-inset"
      {...(current ? { "aria-current": "page" as const } : {})}
    >
      <span className="flex items-center gap-2">
        <span
          aria-hidden
          className={
            waiting
              ? "bg-brand size-1.5 shrink-0 rounded-full"
              : "size-1.5 shrink-0"
          }
        />
        <span
          dir="auto"
          className="min-w-0 flex-1 truncate text-sm font-medium"
        >
          {title}
        </span>
        {when === null ? null : (
          <span className="text-muted-foreground shrink-0 text-xs">{when}</span>
        )}
      </span>
      <span className="text-muted-foreground truncate pl-3.5 text-xs">
        {under}
      </span>
    </Link>
  </li>
);

/** A post's comments on one social account: how many wait, of how many. */
export const ThreadRowView = ({
  account,
  current,
  href,
  link,
  thread,
}: {
  /** The thread's social account, unless it was disconnected since. */
  readonly account: InboxAccount | undefined;
  readonly current: boolean;
  readonly href: string;
  readonly link: InboxRowLink;
  readonly thread: ThreadRow;
}) => {
  const t = useTranslations("Inbox.row");
  const channelName = useChannelName();
  const day = useDay();

  return (
    <InboxRow
      current={current}
      href={href}
      link={link}
      title={t("thread", { channel: channelName(account) })}
      under={t("counts", {
        comments: thread.comments,
        unanswered: thread.unanswered,
      })}
      waiting={thread.unanswered > 0}
      when={thread.lastCommentAt === null ? null : day(thread.lastCommentAt)}
    />
  );
};

/** A location's reviews, as the list reads them: how many wait, of how many, and the latest. */
export interface ReviewLocation {
  readonly socialAccountId: string;
  readonly reviews: number;
  readonly waiting: number;
  readonly latestAt: DateTime.Utc;
}

/**
 * The workspace's locations, from its latest reviews (latest first):
 * one each, in the order of its latest review.
 */
export const reviewLocationsOf = (
  reviews: readonly ReviewRow[]
): readonly ReviewLocation[] => {
  const locations = new Map<string, ReviewLocation>();

  for (const review of reviews) {
    const known = locations.get(review.socialAccountId);

    locations.set(review.socialAccountId, {
      latestAt: known?.latestAt ?? review.updatedAt,
      reviews: (known?.reviews ?? 0) + 1,
      socialAccountId: review.socialAccountId,
      waiting: (known?.waiting ?? 0) + (review.waiting ? 1 : 0),
    });
  }

  return [...locations.values()];
};

/** A location's reviews: how many wait, of how many Peal keeps. */
export const ReviewLocationRowView = ({
  account,
  current,
  href,
  link,
  location,
}: {
  /** The location's social account, unless it was disconnected since. */
  readonly account: InboxAccount | undefined;
  readonly current: boolean;
  readonly href: string;
  readonly link: InboxRowLink;
  readonly location: ReviewLocation;
}) => {
  const t = useTranslations("InboxReviews.row");
  const channelName = useChannelName();
  const day = useDay();

  return (
    <InboxRow
      current={current}
      href={href}
      link={link}
      title={t("location", { channel: channelName(account) })}
      under={t("counts", {
        reviews: location.reviews,
        unanswered: location.waiting,
      })}
      waiting={location.waiting > 0}
      when={day(location.latestAt)}
    />
  );
};

/** Who is in a conversation, by the names their platform shows. */
export const peopleOf = (conversation: ConversationRow): string =>
  conversation.participants
    .map(({ displayName, handle }) => displayName ?? handle)
    .join(", ");

/** A conversation: who is in it, on which social account, whether it is read. */
export const ConversationRowView = ({
  account,
  conversation,
  current,
  href,
  link,
}: {
  /** The conversation's social account, unless it was disconnected since. */
  readonly account: InboxAccount | undefined;
  readonly conversation: ConversationRow;
  readonly current: boolean;
  readonly href: string;
  readonly link: InboxRowLink;
}) => {
  const t = useTranslations("InboxMessages.row");
  const channelName = useChannelName();
  const day = useDay();

  return (
    <InboxRow
      current={current}
      href={href}
      link={link}
      title={t("with", { people: peopleOf(conversation) })}
      under={[
        conversation.unread ? t("unread") : t("read"),
        channelName(account),
      ].join(" · ")}
      waiting={conversation.unread}
      when={day(conversation.lastMessageAt)}
    />
  );
};
