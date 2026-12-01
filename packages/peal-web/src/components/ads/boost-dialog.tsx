"use client";

import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { DateTime, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { calendarDays } from "peal-domain-ads/Boost/Budget";
import { planOf } from "peal-domain-ads/Boost/Plan";
import { fullestOf } from "peal-domain-ads/Ceiling/CeilingState";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { Button } from "peal-ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "peal-ui/components/dialog";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";
import type { ReactNode } from "react";

import { adAccountsAtom, newBoostId, requestBoost } from "#ads/api.ts";
import type { NewBoost } from "#ads/api.ts";
import { checkBoost, emptyBoostDraft } from "#ads/boost-draft.ts";
import type { BoostDraft, BoostProblem } from "#ads/boost-draft.ts";
import { adsErrorOf } from "#ads/errors.ts";
import type { AdsError } from "#ads/errors.ts";
import type { AdAccount } from "#ads/shapes.ts";
import { todayIn } from "#analytics/report.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";

import { BoostFormView, BoostSummaryView } from "./boost-views.tsx";
import type { BoostQuote } from "./boost-views.tsx";

/** A boost checked against Peal's rules, ready for the last button. */
interface Review {
  readonly account: AdAccount;
  /** Its id is made once, when the review opens: every press sends it. */
  readonly boost: NewBoost;
  readonly quote: BoostQuote;
}

/**
 * What a boost would commit and the room it has, from the model's own
 * rules (`planOf`) and the account's ceiling: the server decides again,
 * at once, with the same rules. A boost that breaks one is the refusal
 * the server would give.
 */
export const quoteOf = (
  account: AdAccount,
  boost: NewBoost,
  now: DateTime.Utc
):
  | { readonly _tag: "Quote"; readonly quote: BoostQuote }
  | { readonly _tag: "Refused"; readonly error: AdsError } => {
  const timeZone = TimeZone.make(account.timeZone);
  const planned = planOf(boost, timeZone, now);

  if (planned._tag === "Invalid") {
    return {
      _tag: "Refused",
      error: { key: "boostInvalid", violations: planned.violations },
    };
  }

  const { plan } = planned;
  const ceiling = account.monthlyCeiling;

  if (ceiling === null || account.ceiling === null) {
    return { _tag: "Refused", error: { key: "spendingNotEnabled" } };
  }

  return {
    _tag: "Quote",
    quote: {
      capRoom: null,
      ceiling,
      commitment: plan.committed,
      committed: fullestOf(account.ceiling, plan.months, null),
      currency: account.currency,
      days: calendarDays(plan.startsAt, plan.endsAt, timeZone),
      endsAt: plan.endsAt,
      minorUnitDigits: account.minorUnitDigits,
      startsAt: plan.startsAt,
    },
  };
};

const unknown = (): AdsError => ({ key: "unknown" });

interface BoostDialogProps {
  /** The ad accounts an owner allowed to spend. */
  readonly accounts: readonly AdAccount[];
  /** A link to the ads page, where an owner allows an account to spend. */
  readonly adsLink: ReactNode;
  /** The channel the post is boosted on, by name. */
  readonly channel: string;
  readonly postId: string;
  readonly postText: string;
  /** The post's target on that channel. */
  readonly targetId: string;
  readonly workspaceId: string;
}

// The form, then the review of what the boost would cost, then the one
// command that spends.
const BoostSteps = ({
  accounts,
  adsLink,
  channel,
  onDone,
  postId,
  postText,
  targetId,
  workspaceId,
}: BoostDialogProps & { readonly onDone: () => void }) => {
  const t = useTranslations("Ads.boost");
  const idPrefix = useId();
  const request = useAtomSet(requestBoost, { mode: "promiseExit" });

  const [draft, setDraft] = useState<BoostDraft>(() => ({
    ...emptyBoostDraft,
    // A single account needs no choosing.
    accountId: accounts.length === 1 ? (accounts[0]?.id ?? "") : "",
  }));

  const [asked, setAsked] = useState(false);
  const [error, setError] = useState<AdsError | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [isPending, startTransition] = useTransition();
  const account = accounts.find(({ id }) => id === draft.accountId);

  const check = () =>
    checkBoost(draft, {
      account,
      boostId: newBoostId(),
      postId,
      targetId,
      today: todayIn(account?.timeZone ?? "UTC"),
    });

  const problems: readonly BoostProblem[] = asked ? check().problems : [];

  const handleReview = () => {
    const { boost } = check();

    setAsked(true);

    if (Option.isNone(boost) || account === undefined) {
      return;
    }

    const quoted = quoteOf(account, boost.value, DateTime.nowUnsafe());

    if (quoted._tag === "Refused") {
      setError(quoted.error);

      return;
    }

    setError(null);
    setReview({ account, boost: boost.value, quote: quoted.quote });
  };

  const handleConfirm = (checked: Review) => () => {
    startTransition(async () => {
      const exit = await request({ boost: checked.boost, workspaceId });

      if (Exit.isSuccess(exit)) {
        toast.success(t("summary.accepted"));
        onDone();

        return;
      }

      setError(Option.getOrElse(adsErrorOf(exit), unknown));
    });
  };

  return review === null ? (
    <BoostFormView
      accounts={accounts}
      draft={draft}
      error={error}
      idPrefix={idPrefix}
      pending={isPending}
      problems={problems}
      adsLink={adsLink}
      onChange={setDraft}
      onReview={handleReview}
    />
  ) : (
    <BoostSummaryView
      account={review.account}
      boost={review.boost}
      channel={channel}
      error={error}
      pending={isPending}
      postText={postText}
      quote={review.quote}
      onConfirm={handleConfirm(review)}
      onBack={() => {
        setError(null);
        setReview(null);
      }}
    />
  );
};

// The button and its dialog, once the workspace's ad accounts are read.
const LoadedBoostDialog = (props: Omit<BoostDialogProps, "accounts">) => {
  const t = useTranslations("Ads.boost");
  const accounts = useAtomValue(adAccountsAtom(props.workspaceId));
  const [open, setOpen] = useState(false);

  // Offered only where the workspace has an ad account on a network that
  // takes boosts: the model refuses a boost anywhere else.
  if (
    !AsyncResult.isSuccess(accounts) ||
    !accounts.value.some(({ boosts }) => boosts)
  ) {
    return null;
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        {t("open")}
      </DialogTrigger>
      <DialogContent
        closeLabel={t("closeDialog")}
        className="max-h-[90vh] overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>{t("title", { channel: props.channel })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        {open ? (
          <BoostSteps
            {...props}
            accounts={accounts.value.filter(
              ({ boosts, spendingEnabled }) => boosts && spendingEnabled
            )}
            onDone={() => {
              setOpen(false);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
};

/**
 * Boosts a published post on one of its channels: a button that opens the
 * form, then the review, in a dialog. The post's page offers it on a
 * published Facebook or Instagram channel to members with ads:spend; it
 * shows only once the browser has read an ad account that takes boosts,
 * and the form says so when no ad account may spend yet.
 */
export const BoostDialog = (props: Omit<BoostDialogProps, "accounts">) =>
  useHydrated() ? <LoadedBoostDialog {...props} /> : null;
