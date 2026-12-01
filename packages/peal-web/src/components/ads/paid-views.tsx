"use client";

import { DateTime } from "effect";
import { useFormatter, useTranslations } from "next-intl";
import type { BoostTotals } from "peal-domain-ads/Reads/PostInsights.query";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Badge } from "peal-ui/components/badge";
import type { ReactNode } from "react";

import { digitsOfCurrency } from "#ads/money.ts";
import type { AdAccount, Boost, BoostState } from "#ads/shapes.ts";
import { useMoney } from "#ads/use-money.ts";

// The paid section of a post's page: its boosts, and what the platform
// counted beside what its ads did. Its state lives in post-paid.tsx.

/** What a member may ask of a boost. */
export type BoostControl = "stop";

const controls: Readonly<Record<BoostState, readonly BoostControl[]>> = {
  active: ["stop"],
  ended: [],
  failed: [],
  paused: ["stop"],
  requested: ["stop"],
  stopped: [],
  unconfirmed: ["stop"],
};

/**
 * What can be asked of a boost where it stands: any that is not over
 * stops. The ads model pauses and resumes nothing yet.
 */
export const controlsOf = (boost: Pick<Boost, "state" | "stopping">) =>
  boost.stopping ? [] : controls[boost.state];

const stateVariants = {
  active: "secondary",
  ended: "outline",
  failed: "destructive",
  paused: "outline",
  requested: "outline",
  stopped: "outline",
  unconfirmed: "destructive",
} as const;

const Figure = ({
  children,
  label,
}: {
  readonly children: ReactNode;
  readonly label: string;
}) => (
  <div className="flex items-baseline justify-between gap-3">
    <dt className="text-muted-foreground text-sm">{label}</dt>
    <dd className="text-sm tabular-nums">{children}</dd>
  </div>
);

const BoostItem = ({
  account,
  actions,
  boost,
  channel,
}: {
  readonly account: AdAccount | undefined;
  readonly actions: ReactNode;
  readonly boost: Boost;
  readonly channel: string;
}) => {
  const t = useTranslations("Ads.paid");
  const money = useMoney();
  const digits = account?.minorUnitDigits ?? digitsOfCurrency(boost.currency);
  const amount = (minor: number) => money(minor, boost.currency, digits);

  return (
    <li className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-medium">{t("boostOn", { channel })}</h4>
        <Badge variant={stateVariants[boost.state]}>
          {t("state", { state: boost.state })}
        </Badge>
      </div>
      {boost.budget === null ? null : (
        <p className="text-sm">
          {t("boostLine", {
            account: account?.name ?? t("unknownAccount"),
            budget: amount(boost.budget.amount),
            committed: amount(boost.committed),
            endsAt: DateTime.toDate(boost.endsAt),
            kind: boost.budget.kind,
          })}
        </p>
      )}
      {boost.state === "requested" ? (
        <p className="text-muted-foreground text-sm">{t("requested")}</p>
      ) : null}
      {boost.stopping ? (
        <p className="text-muted-foreground text-sm">{t("stopping")}</p>
      ) : null}
      {boost.state === "failed" ? (
        <p className="text-sm">
          {t("failed", {
            reason: t("failureReason", {
              reason: boost.failureReason ?? "refused",
            }),
          })}
          {boost.networkCode === null
            ? null
            : ` ${t("networkCode", { code: boost.networkCode })}`}
        </p>
      ) : null}
      {boost.state === "unconfirmed" ? (
        <Alert variant="destructive">
          <AlertDescription>{t("unconfirmed")}</AlertDescription>
        </Alert>
      ) : null}
      {actions === null || actions === undefined ? null : (
        <div className="flex flex-wrap gap-2">{actions}</div>
      )}
    </li>
  );
};

/** What the platform counted on the post on one channel, as last read. */
export interface OrganicCounts {
  readonly targetId: string;
  /** Null while analytics has read nothing of it. */
  readonly readAt: DateTime.Utc | null;
  readonly impressions: number | null;
  readonly likes: number | null;
  readonly replies: number | null;
  readonly reposts: number | null;
}

interface PaidSectionViewProps {
  /** The workspace's ad accounts, which name a boost's and give its digits. */
  readonly accounts: readonly AdAccount[];
  /** The post's boosts, newest first. */
  readonly boosts: readonly Boost[];
  /** A channel of the post, by its target. */
  readonly channelName: (targetId: string | null) => string;
  /** The post's counts on each channel, from analytics. */
  readonly organic: readonly OrganicCounts[];
  /** What the post's boosts' campaigns did, as last read from the ad networks. */
  readonly paid?: readonly BoostTotals[];
  /** What the member may do to a boost, where it stands. */
  readonly renderActions?: (boost: Boost) => ReactNode;
}

const noPaid: readonly BoostTotals[] = [];

/** What the post's ads did on one ad account: its boosts' totals, added up. */
export interface PaidOnAccount {
  readonly adAccountId: string;
  readonly ads: number;
  readonly currency: string;
  readonly spend: number;
  readonly impressions: number;
  readonly clicks: number;
  readonly results: number | null;
}

/** The post's paid numbers by ad account, in the order its boosts come: each account's amounts in its own currency. */
export const paidByAccount = (
  paid: readonly BoostTotals[]
): readonly PaidOnAccount[] => {
  const byAccount = new Map<string, PaidOnAccount>();

  for (const boost of paid) {
    const before = byAccount.get(boost.adAccountId);

    byAccount.set(boost.adAccountId, {
      adAccountId: boost.adAccountId,
      ads: (before?.ads ?? 0) + (boost.campaignId === null ? 0 : 1),
      clicks: (before?.clicks ?? 0) + boost.clicks,
      currency: boost.currency,
      impressions: (before?.impressions ?? 0) + boost.impressions,
      results:
        boost.results === null
          ? (before?.results ?? null)
          : (before?.results ?? 0) + boost.results,
      spend: (before?.spend ?? 0) + boost.spend,
    });
  }

  return [...byAccount.values()];
};

/**
 * A post's boosts, each with its state, budget, the most it can cost, its
 * end and why it failed, then the post's organic counts beside what its
 * ads did (`paid`, by ad account), in two labelled columns that are never
 * added up.
 */
export const PaidSectionView = ({
  accounts,
  boosts,
  channelName,
  organic,
  paid = noPaid,
  renderActions,
}: PaidSectionViewProps) => {
  const t = useTranslations("Ads.paid");
  const format = useFormatter();
  const money = useMoney();
  const onAccounts = paidByAccount(paid).filter(({ ads }) => ads > 0);

  const count = (value: number | null) =>
    value === null ? t("notGiven") : format.number(value);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">{t("boostsTitle")}</h3>
        {boosts.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("noBoosts")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {boosts.map((boost) => (
              <BoostItem
                key={boost.id}
                account={accounts.find(({ id }) => id === boost.accountId)}
                actions={renderActions?.(boost)}
                boost={boost}
                channel={channelName(boost.targetId)}
              />
            ))}
          </ul>
        )}
      </div>
      <p className="text-muted-foreground text-sm">{t("note")}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{t("organic")}</h3>
          <p className="text-muted-foreground text-xs">{t("organicHint")}</p>
          {organic.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("noOrganic")}</p>
          ) : (
            organic.map((counts) => (
              <div key={counts.targetId} className="flex flex-col gap-1">
                <h4 className="text-sm">{channelName(counts.targetId)}</h4>
                {counts.readAt === null ? (
                  <p className="text-muted-foreground text-sm">
                    {t("notRead")}
                  </p>
                ) : (
                  <dl className="flex flex-col gap-1">
                    <Figure label={t("metric", { metric: "impressions" })}>
                      {count(counts.impressions)}
                    </Figure>
                    <Figure label={t("metric", { metric: "likes" })}>
                      {count(counts.likes)}
                    </Figure>
                    <Figure label={t("metric", { metric: "reposts" })}>
                      {count(counts.reposts)}
                    </Figure>
                    <Figure label={t("metric", { metric: "replies" })}>
                      {count(counts.replies)}
                    </Figure>
                  </dl>
                )}
              </div>
            ))
          )}
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{t("paidColumn")}</h3>
          <p className="text-muted-foreground text-xs">{t("paidHint")}</p>
          {onAccounts.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("noPaid")}</p>
          ) : (
            onAccounts.map((sum) => {
              const account = accounts.find(({ id }) => id === sum.adAccountId);

              return (
                <div key={sum.adAccountId} className="flex flex-col gap-1">
                  <h4 className="text-sm">
                    {t("paidAccount", {
                      ads: sum.ads,
                      name: account?.name ?? t("unknownAccount"),
                    })}
                  </h4>
                  <dl className="flex flex-col gap-1">
                    <Figure label={t("metric", { metric: "spend" })}>
                      {money(
                        sum.spend,
                        sum.currency,
                        account?.minorUnitDigits ??
                          digitsOfCurrency(sum.currency)
                      )}
                    </Figure>
                    <Figure label={t("metric", { metric: "impressions" })}>
                      {format.number(sum.impressions)}
                    </Figure>
                    <Figure label={t("metric", { metric: "clicks" })}>
                      {format.number(sum.clicks)}
                    </Figure>
                    <Figure label={t("metric", { metric: "results" })}>
                      {sum.results === null
                        ? t("noResults")
                        : format.number(sum.results)}
                    </Figure>
                  </dl>
                </div>
              );
            })
          )}
        </section>
      </div>
    </div>
  );
};
