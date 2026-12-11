import { DateTime } from "effect";
import type { Html } from "effect/ui/html";
import { platformMark } from "peal-ui/effect/brand-mark";
import { uiSkeleton } from "peal-ui/effect/primitives";
import { uiDataRow } from "peal-ui/effect/workspace/data-list";
import { createTranslator } from "#i18n/translator.ts";

type Locale = "en" | "fr";

/**
 * A row's last activity as its date column shows it: the day and the short
 * month ("Dec 11", "11 déc."), the detail giving the time.
 */
export const inboxRowDate = (at: DateTime.Utc, locale: Locale): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    day: "numeric",
    month: "short",
  }).format(DateTime.toDateUtc(at));

/** What every inbox row shares: where it leads and whether its item is open. */
interface InboxRowBase<Msg> {
  readonly rowKey: string;
  readonly href: string;
  /** Its item is the one the detail shows (`aria-current="true"`, the selected look). */
  readonly current: boolean;
  /** Drawn as under the pointer, for the workbench. */
  readonly highlighted?: boolean;
  readonly locale: Locale;
  /** Sent on a plain click as the link opens the item, such as to close the drawer. */
  readonly onFollow?: Msg;
}

const rowDate = (at: DateTime.Utc | null, locale: Locale) =>
  at === null
    ? {}
    : {
        dateColumn: "fit" as const,
        timestamp: inboxRowDate(at, locale),
        timestampDateTime: DateTime.formatIso(at),
      };

/**
 * A post's comments in the inbox's list (DESIGN.md, Inbox): a link to the
 * thread, as a two-line entity row: the brand dot while comments wait, the
 * platform's mark, "Comments under the post on …" over "2 of 3 waiting"
 * (Geist Sans, tabular), the waiting count as a pill and the day of the
 * latest comment.
 */
export const inboxThreadRow = <Msg>(
  h: Html.H<Msg>,
  options: InboxRowBase<Msg> & {
    readonly channelLabel: string;
    readonly platform: string;
    readonly comments: number;
    readonly unanswered: number;
    readonly lastCommentAt: DateTime.Utc | null;
  },
) => {
  const tr = createTranslator(options.locale);

  return uiDataRow(h, {
    count: options.unanswered,
    current: options.current,
    density: "entity",
    href: options.href,
    ...(options.highlighted === true ? { highlighted: true } : {}),
    ...(options.onFollow !== undefined ? { onFollow: options.onFollow } : {}),
    leading: platformMark(h, options.platform, "size-4 shrink-0"),
    // The sub-line says how many wait: the dot needs no words of its own.
    ...(options.unanswered > 0 ? { marker: {} } : {}),
    rowKey: options.rowKey,
    selected: options.current,
    subtitle: tr.t("Inbox.row.counts", {
      comments: options.comments,
      unanswered: options.unanswered,
    }),
    subtitleNumeric: true,
    title: tr.t("Inbox.row.thread", { channel: options.channelLabel }),
    ...rowDate(options.lastCommentAt, options.locale),
  });
};

/**
 * A review in the inbox's list: its reviewer over its rating and words, the
 * brand dot (said "Waiting for an answer") while it waits, the location's
 * platform mark and the day it was written or changed.
 */
export const inboxReviewRow = <Msg>(
  h: Html.H<Msg>,
  options: InboxRowBase<Msg> & {
    readonly reviewer: string | null;
    readonly platform: string;
    readonly stars: number | null;
    readonly text: string;
    readonly waiting: boolean;
    readonly updatedAt: DateTime.Utc;
  },
) => {
  const tr = createTranslator(options.locale);
  const words =
    options.text.trim() === "" ? tr.t("InboxReviews.review.noText") : options.text.trim();

  return uiDataRow(h, {
    current: options.current,
    density: "entity",
    href: options.href,
    ...(options.highlighted === true ? { highlighted: true } : {}),
    ...(options.onFollow !== undefined ? { onFollow: options.onFollow } : {}),
    leading: platformMark(h, options.platform, "size-4 shrink-0"),
    ...(options.waiting
      ? { marker: { label: tr.t("InboxReviews.review.state", { state: "new" }) } }
      : {}),
    rowKey: options.rowKey,
    selected: options.current,
    subtitle:
      options.stars === null
        ? words
        : `${tr.t("InboxReviews.review.stars", { rating: options.stars })} · ${words}`,
    title: options.reviewer ?? tr.t("InboxReviews.review.anonymous"),
    ...rowDate(options.updatedAt, options.locale),
  });
};

/**
 * A conversation in the inbox's list: "With …" over its channel, the brand
 * dot (said "Unread") while someone wrote since it was read, the platform's
 * mark and the day of its latest message.
 */
export const inboxConversationRow = <Msg>(
  h: Html.H<Msg>,
  options: InboxRowBase<Msg> & {
    readonly people: string;
    readonly channelLabel: string;
    readonly platform: string;
    readonly unread: boolean;
    readonly lastMessageAt: DateTime.Utc | null;
  },
) => {
  const tr = createTranslator(options.locale);

  return uiDataRow(h, {
    current: options.current,
    density: "entity",
    href: options.href,
    ...(options.highlighted === true ? { highlighted: true } : {}),
    ...(options.onFollow !== undefined ? { onFollow: options.onFollow } : {}),
    leading: platformMark(h, options.platform, "size-4 shrink-0"),
    ...(options.unread ? { marker: { label: tr.t("InboxMessages.row.unread") } } : {}),
    rowKey: options.rowKey,
    selected: options.current,
    subtitle: options.channelLabel,
    title: tr.t("InboxMessages.row.with", { people: options.people }),
    ...rowDate(options.lastMessageAt, options.locale),
  });
};

/**
 * While a list loads: three rows on the entity rows' `50px` pitch, each a
 * `44px` block inset like their highlight (DESIGN.md, Data lists).
 */
export const inboxListSkeleton = <Msg>(h: Html.H<Msg>) =>
  h.div
    .attr("data-slot", "inbox-skeleton")
    .class("flex flex-col py-1.5")
    .children(
      ...[0, 1, 2].map((index) =>
        h.div
          .key(`skeleton-${String(index)}`)
          .class("flex h-12.5 items-center px-(--workspace-row-inset)")
          .children(uiSkeleton(h, "h-11 w-full")),
      ),
    );
