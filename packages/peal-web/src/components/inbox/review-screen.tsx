"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { maxReviewReplyBytes } from "peal-domain-inbox/Review/ReplyToReview.command";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "peal-ui/components/alert-dialog";
import { Button } from "peal-ui/components/button";
import { Skeleton } from "peal-ui/components/skeleton";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";

import { newCommandId } from "#api/atoms.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { useRefusalText } from "#components/refusal-line.tsx";
import { choiceOnDraft, replyChoice } from "#inbox/composer-choice.ts";
import type { ComposerChoice } from "#inbox/composer-choice.ts";
import { abilitiesAtom, accountsAtom, itemKey } from "#inbox/inbox.ts";
import {
  archiveReview,
  locationKey,
  locationReviews,
  replyToReview,
  withdrawReviewReply,
} from "#inbox/review-atoms.ts";
import {
  hasLocationReply,
  replyPending,
  reviewTargetOf,
} from "#inbox/review-target.ts";
import { useRefreshWhileVisible } from "#notices/use-refresh-while-visible.ts";

import type { InboxAccount } from "./inbox-views.tsx";
import {
  reviewKeptDays,
  ReviewReplyBoxView,
  ReviewSummaryView,
  ReviewView,
} from "./review-views.tsx";

// How often the reviews are read again while the tab is visible, so a
// reply on its way shows how it ended.
const refreshEvery = 30_000;

const bytesOf = (text: string) => new TextEncoder().encode(text).length;

// The quiet buttons under a review, Reply first: whether it needs an
// answer, and taking the location's reply off Google.
const ReviewActions = ({
  mayAnswer,
  onReply,
  review,
  workspaceId,
}: {
  /** Whether the member may answer it, and the location can. */
  readonly mayAnswer: boolean;
  /** Aims the composer at the review. */
  readonly onReply: () => void;
  readonly review: ReviewRow;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("InboxReviews");
  const refusalText = useRefusalText();
  const archive = useAtomSet(archiveReview, { mode: "promiseExit" });
  const withdraw = useAtomSet(withdrawReviewReply, { mode: "promiseExit" });
  const [isActing, startActing] = useTransition();
  const call = { reviewId: review.reviewId, workspaceId };

  const handleMark = () => {
    startActing(async () => {
      const exit = await archive({ ...call, archived: !review.archived });

      if (Exit.isFailure(exit)) {
        toast.error(refusalText(exit));
      }
    });
  };

  const handleWithdraw = () => {
    startActing(async () => {
      const exit = await withdraw(call);

      if (Exit.isSuccess(exit)) {
        toast.success(t("review.withdrawn"));

        return;
      }

      toast.error(refusalText(exit));
    });
  };

  if (!mayAnswer) {
    return null;
  }

  return (
    <>
      <Button variant="ghost" size="xs" onClick={onReply}>
        {t("review.answer")}
      </Button>
      <Button
        variant="ghost"
        size="xs"
        disabled={isActing}
        focusableWhenDisabled
        onClick={handleMark}
      >
        {review.archived ? t("review.markWaiting") : t("review.markAnswered")}
      </Button>
      {hasLocationReply(review) ? (
        <AlertDialog>
          <AlertDialogTrigger
            render={
              <Button
                variant="ghost"
                size="xs"
                disabled={isActing || review.withdrawal?._tag === "Pending"}
                focusableWhenDisabled
              />
            }
          >
            {t("review.withdraw")}
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("review.withdrawTitle")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t("review.withdrawDescription")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("review.cancel")}</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={handleWithdraw}>
                {t("review.withdraw")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </>
  );
};

// The location's one composer: it answers `review`, under a command id
// kept until the reply is made, and made anew for another text or review.
const ReviewComposer = ({
  inputId,
  onDraft,
  onSent,
  review,
  workspaceId,
}: {
  readonly inputId: string;
  /** Keeps the draft on `review`, whatever the next read answers, until it is emptied. */
  readonly onDraft: (text: string) => void;
  /** Lets the composer move on to the next review waiting. */
  readonly onSent: () => void;
  readonly review: ReviewRow;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("InboxReviews");
  const refusalText = useRefusalText();
  const send = useAtomSet(replyToReview, { mode: "promiseExit" });
  const [text, setText] = useState("");

  // One command id per text and review: sent again after a lost answer, the same reply.
  const [attempt, setAttempt] = useState(() => ({
    commandId: newCommandId(),
    reviewId: review.reviewId,
  }));

  // A failure tells of the review it was sent to only.
  const [failure, setFailure] = useState<{
    readonly reviewId: string;
    readonly text: string;
  } | null>(null);

  const [isSending, startSending] = useTransition();

  const handleSend = () => {
    const current =
      attempt.reviewId === review.reviewId
        ? attempt
        : { commandId: newCommandId(), reviewId: review.reviewId };

    setAttempt(current);
    setFailure(null);
    startSending(async () => {
      const exit = await send({ ...current, text, workspaceId });

      if (Exit.isSuccess(exit)) {
        setAttempt({ commandId: newCommandId(), reviewId: current.reviewId });
        setText("");
        onSent();
        toast.success(t("box.sent"));

        return;
      }

      setFailure({ reviewId: current.reviewId, text: refusalText(exit) });
    });
  };

  return (
    <ReviewReplyBoxView
      bytes={bytesOf(text)}
      error={failure?.reviewId === review.reviewId ? failure.text : null}
      inputId={inputId}
      maximum={maxReviewReplyBytes}
      pending={replyPending(review)}
      reviewer={review.reviewer}
      sending={isSending}
      text={text}
      onChange={(changed) => {
        // Another text is another reply, under a command id of its own.
        setText(changed);
        setAttempt({ commandId: newCommandId(), reviewId: review.reviewId });
        onDraft(changed);
      }}
      onSend={handleSend}
    />
  );
};

// The reviews once read.
const LoadedReviews = ({
  account,
  mayAnswer,
  mayReply,
  reviews,
  workspaceId,
}: {
  readonly account: InboxAccount | undefined;
  /** Whether the member may answer and the location can now. */
  readonly mayAnswer: boolean;
  readonly mayReply: boolean;
  readonly reviews: readonly ReviewRow[];
  readonly workspaceId: string;
}) => {
  const t = useTranslations("InboxReviews");
  const listId = useId();
  const composerId = useId();
  // The review the composer answers, once a member chose one.
  const [chosen, setChosen] = useState<ComposerChoice | null>(null);
  const target = reviewTargetOf(reviews, chosen);

  const handleReply = (review: ReviewRow) => {
    setChosen(replyChoice(review.reviewId));
    // React's ids hold colons, which a plain `#id` selector cannot.
    globalThis.document
      .querySelector<HTMLTextAreaElement>(`[id="${composerId}"]`)
      ?.focus();
  };

  return (
    <div className="flex flex-1 flex-col gap-5">
      <ReviewSummaryView account={account} reviews={reviews} />
      {mayReply ? null : (
        <p className="text-muted-foreground text-sm">{t("thread.readOnly")}</p>
      )}
      <section aria-labelledby={listId} className="flex flex-col gap-4">
        <h3 id={listId} className="sr-only">
          {t("thread.title")}
        </h3>
        {reviews.length === 0 ? (
          <p className="text-muted-foreground">
            {t("thread.empty", { days: reviewKeptDays })}
          </p>
        ) : (
          <ul className="flex flex-col gap-6">
            {reviews.map((review) => (
              <ReviewView
                key={review.reviewId}
                review={review}
                {...(mayAnswer
                  ? {
                      actions: (
                        <ReviewActions
                          mayAnswer={mayAnswer}
                          review={review}
                          workspaceId={workspaceId}
                          onReply={() => {
                            handleReply(review);
                          }}
                        />
                      ),
                    }
                  : {})}
              />
            ))}
          </ul>
        )}
      </section>
      {mayAnswer && target !== undefined ? (
        <div className="bg-card sticky bottom-0 mt-auto pt-2">
          <ReviewComposer
            key={target.reviewId}
            inputId={composerId}
            review={target}
            workspaceId={workspaceId}
            onDraft={(text) => {
              setChosen(choiceOnDraft(chosen, target.reviewId, text));
            }}
            onSent={() => {
              setChosen(null);
            }}
          />
        </div>
      ) : null}
    </div>
  );
};

/**
 * A location's reviews whole, as one conversation: a summary, each
 * review with the location's reply and the replies sent from Peal under
 * it, and, for a member who may answer and where the location can, quiet
 * actions under each and one composer at the pane's foot. Rendered in the
 * browser, where the reader's time zone is known. `socialAccountId` is the
 * location's social account.
 */
export const ReviewScreen = ({
  mayReply,
  socialAccountId,
  workspaceId,
}: {
  readonly mayReply: boolean;
  readonly socialAccountId: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("InboxReviews");
  const hydrated = useHydrated();
  const atom = locationReviews(locationKey(workspaceId, socialAccountId));
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const roster = useAtomValue(accountsAtom(workspaceId));

  const abilities = useAtomValue(
    abilitiesAtom(itemKey(workspaceId, socialAccountId))
  );

  useRefreshWhileVisible(reload, refreshEvery);

  if (!hydrated || AsyncResult.isInitial(result)) {
    return <Skeleton className="h-48" />;
  }

  if (AsyncResult.isFailure(result)) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          <span className="flex flex-wrap items-center justify-between gap-2">
            {t("loadFailed")}
            <Button variant="outline" size="sm" onClick={reload}>
              {t("retry")}
            </Button>
          </span>
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <LoadedReviews
      account={
        AsyncResult.isSuccess(roster)
          ? roster.value?.accounts[SocialAccountId.make(socialAccountId)]
          : undefined
      }
      mayAnswer={
        mayReply &&
        AsyncResult.isSuccess(abilities) &&
        abilities.value.reply === "available"
      }
      mayReply={mayReply}
      reviews={result.value.entries}
      workspaceId={workspaceId}
    />
  );
};
