"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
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
import { useCallback, useTransition } from "react";

import {
  adAccountsAtom,
  postBoostsAtom,
  postInsightsAtom,
  postKey,
  stopBoost,
} from "#ads/api.ts";
import { adsErrorOf } from "#ads/errors.ts";
import { digitsOfCurrency } from "#ads/money.ts";
import type { AdAccount, Boost } from "#ads/shapes.ts";
import { postCountsAtom, postCountsKey } from "#analytics/atoms.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { useRefreshWhileVisible } from "#notices/use-refresh-while-visible.ts";

import { useAdsErrorText } from "./ads-error.tsx";
import { controlsOf, PaidSectionView } from "./paid-views.tsx";

/** What the member may do to boosts, from their role. */
export interface BoostRights {
  /** ads:manage: stop. */
  readonly manage: boolean;
  /** ads:spend: stop. */
  readonly spend: boolean;
}

// Stop for one boost, as its state and the member's role allow. Stopping
// is final, and asks first.
const BoostControls = ({
  account,
  boost,
  rights,
  workspaceId,
}: {
  readonly account: AdAccount | undefined;
  readonly boost: Boost;
  readonly rights: BoostRights;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Ads.paid");
  const explain = useAdsErrorText();
  const stop = useAtomSet(stopBoost, { mode: "promiseExit" });
  const [isPending, startTransition] = useTransition();
  const places = account?.minorUnitDigits ?? digitsOfCurrency(boost.currency);

  if (!(rights.spend || rights.manage) || !controlsOf(boost).includes("stop")) {
    return null;
  }

  const ask = () => {
    startTransition(async () => {
      const exit = await stop({ boostId: boost.id, workspaceId });

      Option.match(adsErrorOf(exit), {
        onNone: () => {
          toast.success(t("done", { control: "stop" }));
        },
        onSome: (error) => {
          toast.error(explain(error, places));
        },
      });
    });
  };

  return (
    <AlertDialog>
      <AlertDialogTrigger
        render={
          <Button
            variant="destructive"
            size="sm"
            disabled={isPending}
            focusableWhenDisabled
          />
        }
      >
        {t("stop")}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("stopTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("stopDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("keep")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={ask}>
            {t("stop")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

// While a boost is being made or stopped, how often the page asks how it went.
const refreshEvery = 10_000;

/** A channel the post went live on, as the paid section names it. */
export interface PaidTarget {
  readonly targetId: string;
  /** The channel's name, as the post's page writes it. */
  readonly name: string;
}

interface PostPaidProps {
  readonly postId: string;
  readonly rights: BoostRights;
  /** The channels the post went live on, in its order. */
  readonly targets: readonly PaidTarget[];
  readonly workspaceId: string;
}

const LoadedPaid = ({
  postId,
  rights,
  targets,
  workspaceId,
}: PostPaidProps) => {
  const t = useTranslations("Ads.paid");
  const boostsAtom = postBoostsAtom(postKey(workspaceId, postId));
  const boosts = useAtomValue(boostsAtom);
  const reload = useAtomRefresh(boostsAtom);
  const paidAtom = postInsightsAtom(postKey(workspaceId, postId));
  const paid = useAtomValue(paidAtom);
  const reloadPaid = useAtomRefresh(paidAtom);

  const countsAtom = postCountsAtom(
    postCountsKey(
      workspaceId,
      targets.map(({ targetId }) => targetId)
    )
  );

  const counts = useAtomValue(countsAtom);
  const reloadCounts = useAtomRefresh(countsAtom);
  const accounts = useAtomValue(adAccountsAtom(workspaceId));
  const known = AsyncResult.isSuccess(accounts) ? accounts.value : [];

  const moving =
    AsyncResult.isSuccess(boosts) &&
    boosts.value.some(
      ({ state, stopping }) => state === "requested" || stopping
    );

  const refresh = useCallback(() => {
    if (moving) {
      reload();
    }
  }, [moving, reload]);

  useRefreshWhileVisible(refresh, refreshEvery);

  const channelName = (targetId: string | null) =>
    targets.find((target) => target.targetId === targetId)?.name ??
    t("unknownChannel");

  return (
    <section aria-labelledby="post-paid" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="post-paid" className="text-sm font-medium">
          {t("title")}
        </h2>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            reload();
            reloadCounts();
            reloadPaid();
          }}
        >
          {t("refresh")}
        </Button>
      </div>
      {AsyncResult.isFailure(boosts) ? (
        <p className="text-sm" role="alert">
          {t("loadFailed")}
        </p>
      ) : null}
      {AsyncResult.isInitial(boosts) ? (
        <div aria-busy="true">
          <span className="sr-only">{t("loading")}</span>
          <Skeleton className="h-24 w-full" />
        </div>
      ) : null}
      {AsyncResult.isSuccess(boosts) ? (
        <PaidSectionView
          accounts={known}
          boosts={boosts.value}
          channelName={channelName}
          organic={AsyncResult.isSuccess(counts) ? counts.value : []}
          paid={AsyncResult.isSuccess(paid) ? paid.value : []}
          renderActions={(boost) => (
            <BoostControls
              account={known.find(({ id }) => id === boost.accountId)}
              boost={boost}
              rights={rights}
              workspaceId={workspaceId}
            />
          )}
        />
      ) : null}
    </section>
  );
};

// The section, once the browser read that the workspace has an ad account.
const PaidWhereAccounts = (props: PostPaidProps) => {
  const accounts = useAtomValue(adAccountsAtom(props.workspaceId));

  return AsyncResult.isSuccess(accounts) && accounts.value.length > 0 ? (
    <LoadedPaid {...props} />
  ) : null;
};

/**
 * The paid section of a published post's page, for members with
 * ads:read: the post's boosts with what the member may do to each, and
 * its organic counts beside its paid ones. Read once the page has
 * hydrated; shown only where the workspace has an ad account.
 */
export const PostPaid = (props: PostPaidProps) =>
  useHydrated() ? <PaidWhereAccounts {...props} /> : null;
