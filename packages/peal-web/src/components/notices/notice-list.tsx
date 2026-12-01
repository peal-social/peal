"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { DateTime, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import type { Row } from "peal-domain-notifications/Inbox/NoticeIndex";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Badge } from "peal-ui/components/badge";
import { Button } from "peal-ui/components/button";
import { Skeleton } from "peal-ui/components/skeleton";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";
import type { ComponentType } from "react";

import { useHydrated } from "#components/media/use-hydrated.ts";
import { Link } from "#i18n/navigation.ts";
import {
  markAllRead,
  markRead,
  noticeNamesAtom,
  noticePageAtom,
  noticePageKey,
  unreadAtom,
} from "#notices/atoms.ts";
import type { NoticeNames } from "#notices/atoms.ts";
import { useNoticeText } from "#notices/notice-text.ts";

const noNames: NoticeNames = { accounts: new Map(), workspaces: new Map() };

/** The link where a notice is acted on: its address, its words, and the text it is about. */
export type NoticeLink = ComponentType<{
  readonly href: string;
  readonly open: string;
  readonly describedBy: string;
}>;

/**
 * One notice, as text: what happened, when, the link where to act on it
 * (`link`), and Mark as read while unread.
 */
export const NoticeItemView = ({
  link: OpenLink,
  marking,
  names,
  notice,
  onMarkRead,
}: {
  readonly link: NoticeLink;
  readonly marking: boolean;
  readonly names: NoticeNames;
  readonly notice: Row;
  readonly onMarkRead: () => void;
}) => {
  const t = useTranslations("Notices.page");
  const write = useNoticeText(names);
  const textId = useId();
  const { href, open, text } = write(notice.kind, notice.workspaceId);
  const unread = !notice.read;

  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex flex-col gap-1">
        <p id={textId} className={unread ? "font-medium" : undefined}>
          {text}
        </p>
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          {unread ? <Badge variant="secondary">{t("unread")}</Badge> : null}
          {t("received", { date: DateTime.toDate(notice.issuedAt) })}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <OpenLink href={href} open={open} describedBy={textId} />
        {unread ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={marking}
            focusableWhenDisabled
            aria-describedby={textId}
            onClick={onMarkRead}
          >
            {marking ? t("marking") : t("markRead")}
          </Button>
        ) : null}
      </div>
    </li>
  );
};

const NoticeItem = ({
  names,
  notice,
  userId,
}: {
  readonly names: NoticeNames;
  readonly notice: Row;
  readonly userId: string;
}) => {
  const t = useTranslations("Notices.page");
  const mark = useAtomSet(markRead, { mode: "promiseExit" });
  const [marking, startMarking] = useTransition();

  const handleMarkRead = () => {
    startMarking(async () => {
      const exit = await mark({ noticeId: notice.noticeId, userId });

      if (Exit.isFailure(exit)) {
        toast.error(t("markFailed"));
      }
    });
  };

  return (
    <NoticeItemView
      notice={notice}
      names={names}
      marking={marking}
      onMarkRead={handleMarkRead}
      link={OpenNotice}
    />
  );
};

// A notice's link, as a button to the page where it is acted on.
const OpenNotice: NoticeLink = ({ describedBy, href, open }) => (
  <Button
    variant="outline"
    size="sm"
    render={<Link href={href} />}
    aria-describedby={describedBy}
  >
    {open}
  </Button>
);

const LoadingList = () => {
  const t = useTranslations("Notices.page");

  return (
    <div className="flex flex-col gap-3" aria-busy>
      <span className="sr-only">{t("loading")}</span>
      {Array.from({ length: 3 }, (_, index) => (
        <Skeleton key={index} className="h-20" />
      ))}
    </div>
  );
};

// A page of notices, then the pages after it that "Show more" opened. Each
// page starts where the one before ends, so notices arriving meanwhile
// never show twice.
const NoticePages = ({
  after,
  more,
  names,
  onMore,
  userId,
}: {
  readonly after: string | null;
  // How many pages to show after this one.
  readonly more: number;
  readonly names: NoticeNames;
  readonly onMore: () => void;
  readonly userId: string;
}) => {
  const t = useTranslations("Notices.page");
  const page = noticePageAtom(noticePageKey(userId, after));
  const result = useAtomValue(page);
  const reload = useAtomRefresh(page);

  return AsyncResult.match(result, {
    onFailure: () => (
      <Alert variant="destructive">
        <AlertDescription>
          <span className="flex flex-wrap items-center justify-between gap-2">
            {t("loadFailed")}
            <Button variant="outline" size="sm" onClick={reload}>
              {t("reload")}
            </Button>
          </span>
        </AlertDescription>
      </Alert>
    ),
    onInitial: () => <LoadingList />,
    onSuccess: ({ value }) => {
      if (after === null && value.entries.length === 0) {
        return <p className="text-muted-foreground">{t("empty")}</p>;
      }

      const next = value.cursor;

      return (
        <>
          <ul className="bg-card divide-y overflow-hidden rounded-md border">
            {value.entries.map((notice) => (
              <NoticeItem
                key={notice.noticeId}
                notice={notice}
                names={names}
                userId={userId}
              />
            ))}
          </ul>
          {next !== null && more > 0 ? (
            <NoticePages
              after={next}
              more={more - 1}
              names={names}
              userId={userId}
              onMore={onMore}
            />
          ) : null}
          {next !== null && more === 0 ? (
            <Button variant="outline" className="self-center" onClick={onMore}>
              {t("loadMore")}
            </Button>
          ) : null}
        </>
      );
    },
  });
};

const MarkAllRead = ({ userId }: { readonly userId: string }) => {
  const t = useTranslations("Notices.page");
  const unread = AsyncResult.value(useAtomValue(unreadAtom(userId)));
  const markAll = useAtomSet(markAllRead, { mode: "promiseExit" });
  const [marking, startMarking] = useTransition();

  const handleMarkAll = () => {
    startMarking(async () => {
      const exit = await markAll(userId);

      if (Exit.isFailure(exit)) {
        toast.error(t("markFailed"));
      }
    });
  };

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={marking || !Option.exists(unread, (count) => count > 0)}
      focusableWhenDisabled
      onClick={handleMarkAll}
    >
      {marking ? t("markingAll") : t("markAllRead")}
    </Button>
  );
};

// The list once the names are read, or without them when that fails: a
// notice then names "a workspace you left" rather than nothing at all.
const Notices = ({ userId }: { readonly userId: string }) => {
  const [more, setMore] = useState(0);
  const names = useAtomValue(noticeNamesAtom(userId));

  if (AsyncResult.isInitial(names)) {
    return <LoadingList />;
  }

  return (
    <NoticePages
      after={null}
      more={more}
      names={AsyncResult.isSuccess(names) ? names.value : noNames}
      userId={userId}
      onMore={() => {
        setMore((current) => current + 1);
      }}
    />
  );
};

/**
 * The person's notices across their workspaces, newest first, a page at a
 * time, read once the page has hydrated: every call is theirs, with their
 * cookie.
 */
export const NoticeList = ({ userId }: { readonly userId: string }) => {
  const t = useTranslations("Notices.page");
  const hydrated = useHydrated();

  return (
    <section className="flex flex-col gap-4" aria-labelledby="notice-list">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="notice-list" className="text-xl font-semibold">
          {t("listTitle")}
        </h2>
        {hydrated ? <MarkAllRead userId={userId} /> : null}
      </div>
      {hydrated ? <Notices userId={userId} /> : <LoadingList />}
    </section>
  );
};
