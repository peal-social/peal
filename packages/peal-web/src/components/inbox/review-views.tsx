"use client";

import { DateTime, Duration } from "effect";
import { CheckIcon, StarIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import { reviewsKeptFor } from "peal-domain-inbox/Review/ReviewStore";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Avatar, AvatarFallback } from "peal-ui/components/avatar";
import { Button } from "peal-ui/components/button";
import { Label } from "peal-ui/components/label";
import { Textarea } from "peal-ui/components/textarea";
import { useId } from "react";
import type { ChangeEvent, ReactNode, SubmitEvent } from "react";

import { replyStatusOf } from "#inbox/review-target.ts";

import { initialOfName, useChannelName } from "./inbox-views.tsx";
import type { InboxAccount } from "./inbox-views.tsx";

// The views of the inbox's reviews: a location's summary, a review, its
// replies and the reply box, whatever fetched them. Their state lives in
// inbox-list.tsx and review-screen.tsx. A location reads as one
// conversation (DESIGN.md, "split-thread"): each review flat, the
// location's reply hanging under it, one composer at the pane's foot.
// What people wrote on Google is shown as text, never as markup: React
// escapes it.

const useInstant = () => {
  const format = useFormatter();

  return (at: DateTime.Utc) =>
    format.dateTime(DateTime.toDate(at), {
      dateStyle: "medium",
      timeStyle: "short",
    });
};

/** How many days Peal keeps a review, as Google bounds it. */
export const reviewKeptDays = Duration.toDays(reviewsKeptFor);

/**
 * A location's heading on its own page: which location, how many reviews
 * wait among those Peal keeps, and how long it keeps a review, which is
 * why older ones are not there.
 */
export const ReviewSummaryView = ({
  account,
  reviews,
}: {
  /** The location's social account, unless it was disconnected since. */
  readonly account: InboxAccount | undefined;
  readonly reviews: readonly ReviewRow[];
}) => {
  const t = useTranslations("InboxReviews");
  const channelName = useChannelName();
  const instant = useInstant();
  const waiting = reviews.filter((review) => review.waiting).length;
  const [latest] = reviews;

  return (
    <div className="flex flex-col gap-2 border-b pb-4">
      <p className="text-sm">
        {t("row.location", { channel: channelName(account) })}
      </p>
      <p className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="flex items-center gap-1.5 tabular-nums">
          {waiting > 0 ? (
            <span aria-hidden className="bg-brand size-1.5 rounded-full" />
          ) : null}
          {t("row.counts", { reviews: reviews.length, unanswered: waiting })}
        </span>
        {latest === undefined ? null : (
          <span>{t("row.lastReview", { at: instant(latest.updatedAt) })}</span>
        )}
      </p>
      <p className="text-muted-foreground text-xs">
        {t("thread.kept", { days: reviewKeptDays })}
      </p>
    </div>
  );
};

/** A reply sent from Peal to a review, and where it stands, in a muted line. */
export const ReviewReplyView = ({
  reply,
  review,
}: {
  readonly reply: ReviewRow["replies"][number];
  readonly review: ReviewRow;
}) => {
  const t = useTranslations("InboxReviews.review");
  const status = replyStatusOf(review, reply);
  const troubled = status === "failed" || status === "unconfirmed";

  return (
    <p
      className={
        troubled
          ? "text-destructive text-xs font-medium"
          : "text-muted-foreground text-xs"
      }
    >
      {t("reply", { status })}
    </p>
  );
};

// Where a review stands, in its meta line: the brand's dot while it
// waits, and a check once answered or set aside.
const ReviewState = ({ waiting }: { readonly waiting: boolean }) => {
  const t = useTranslations("InboxReviews.review");

  return (
    <span className="flex items-center gap-1">
      {waiting ? (
        <span aria-hidden className="bg-brand size-1.5 rounded-full" />
      ) : (
        <CheckIcon aria-hidden className="size-3" />
      )}
      {t("state", { state: waiting ? "new" : "answered" })}
    </span>
  );
};

/**
 * One review, flat: its author's avatar and name (as they show
 * themselves), a muted line with its stars, when Google last dated it,
 * where it stands and how many photos it holds (never the photos), its
 * text, what a member may do about it (`actions`, Reply first), and,
 * behind a line at its start, the location's reply and Peal's replies.
 */
export const ReviewView = ({
  actions,
  review,
}: {
  /** What the member may do, already wired; none when they only read. */
  readonly actions?: ReactNode;
  readonly review: ReviewRow;
}) => {
  const t = useTranslations("InboxReviews.review");
  const instant = useInstant();
  const name = review.reviewer ?? t("anonymous");

  return (
    <li className="flex gap-3">
      <Avatar size="sm">
        <AvatarFallback>
          {review.reviewer === null ? "?" : initialOfName(review.reviewer)}
        </AvatarFallback>
      </Avatar>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
          <bdi className="font-medium break-words">{name}</bdi>
          <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
            {review.stars === null ? null : (
              <>
                <span className="flex items-center gap-1 tabular-nums">
                  <StarIcon aria-hidden className="size-3" />
                  {t("stars", { rating: review.stars })}
                </span>
                <span aria-hidden>·</span>
              </>
            )}
            <span>{t("changed", { at: instant(review.updatedAt) })}</span>
            <span aria-hidden>·</span>
            <ReviewState waiting={review.waiting} />
            {review.photos > 0 ? (
              <>
                <span aria-hidden>·</span>
                <span>{t("photos", { count: review.photos })}</span>
              </>
            ) : null}
          </span>
        </div>
        <p dir="auto" className="text-sm break-words whitespace-pre-wrap">
          {review.text === "" ? t("noText") : review.text}
        </p>
        {actions === undefined || actions === null ? null : (
          <div className="-ml-2 flex flex-wrap items-center gap-1 empty:hidden">
            {actions}
          </div>
        )}
        {review.locationReply === null && review.replies.length === 0 ? null : (
          <div className="mt-2 flex flex-col gap-2 border-l-2 pl-3">
            {review.locationReply === null ? null : (
              <div className="flex flex-col gap-1">
                <p className="text-foreground text-xs font-medium">
                  {t("ownerReply")}
                </p>
                <p
                  dir="auto"
                  className="text-sm break-words whitespace-pre-wrap"
                >
                  {review.locationReply}
                </p>
              </div>
            )}
            {review.replies.map((reply) => (
              <ReviewReplyView
                key={reply.replyId}
                reply={reply}
                review={review}
              />
            ))}
          </div>
        )}
      </div>
    </li>
  );
};

/**
 * The location's one composer, at the pane's foot: it answers the review
 * Reply chose and names whom (`reviewer`, null for someone anonymous),
 * counted in Google's bytes.
 */
export const ReviewReplyBoxView = ({
  bytes,
  error,
  inputId,
  maximum,
  onChange,
  onSend,
  pending,
  reviewer,
  sending,
  text,
}: {
  /** How long the text is, in UTF-8 bytes. */
  readonly bytes: number;
  /** Why the last send failed, already written. */
  readonly error: string | null;
  /** The text field's id, so a review's Reply can focus it. */
  readonly inputId?: string;
  readonly maximum: number;
  readonly onChange: (text: string) => void;
  readonly onSend: () => void;
  /** Whether a reply to the review is on its way. */
  readonly pending: boolean;
  /** Who wrote the review answered; null when they stay anonymous. */
  readonly reviewer: string | null;
  readonly sending: boolean;
  readonly text: string;
}) => {
  const t = useTranslations("InboxReviews.box");
  const ownId = useId();
  const id = inputId ?? ownId;
  const hintId = useId();
  const countId = useId();
  const tooLong = bytes > maximum;
  const empty = text.trim() === "";

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    onChange(event.target.value);
  };

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSend();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-card flex flex-col gap-2 rounded-lg border p-3 shadow-sm"
    >
      <Label htmlFor={id}>
        {reviewer === null ? t("labelAnonymous") : t("label", { reviewer })}
      </Label>
      <Textarea
        dir="auto"
        id={id}
        value={text}
        disabled={pending || sending}
        aria-invalid={tooLong}
        aria-describedby={`${hintId} ${countId}`}
        onChange={handleChange}
      />
      <span id={hintId} className="text-muted-foreground text-xs">
        {t("public")}
      </span>
      {error === null ? null : (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {pending ? <output className="text-sm">{t("pending")}</output> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          id={countId}
          aria-live="polite"
          className={
            tooLong
              ? "text-destructive text-sm"
              : "text-muted-foreground text-sm"
          }
        >
          {t("count", { length: bytes, maximum })}
        </span>
        <Button
          type="submit"
          size="sm"
          disabled={pending || sending || empty || tooLong}
          focusableWhenDisabled
        >
          {sending ? t("sending") : t("send")}
        </Button>
      </div>
    </form>
  );
};
