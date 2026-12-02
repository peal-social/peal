"use client";

import { DateTime } from "effect";
import { useTranslations } from "next-intl";
import type { CampaignTotals } from "peal-domain-ads/Reads/CampaignInsights.query";
import type { Campaign } from "peal-domain-ads/Reads/Insights";
import type { DayTotals } from "peal-domain-ads/Reads/Totals";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Badge } from "peal-ui/components/badge";
import { Button } from "peal-ui/components/button";
import { Input } from "peal-ui/components/input";
import { Label } from "peal-ui/components/label";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "peal-ui/components/table";
import type { ReactNode, SubmitEvent } from "react";

import type { AdsError } from "#ads/errors.ts";
import { decimalOf, parseAmount } from "#ads/money.ts";
import type { AdAccount, AdSignIn } from "#ads/shapes.ts";
import { useMoney } from "#ads/use-money.ts";

import { AdsErrorAlert } from "./ads-error.tsx";

// The ads page's views: what a sign-in, an ad account, its spending form,
// its campaigns and the Google Ads disclosure look like, whatever fetched
// them. The page's state lives in ads-screen.tsx.

/**
 * A sign-in to an ad network: its network and when it was made, whether
 * the network still takes it, and what it allows on this server.
 */
export const AdSignInView = ({
  action,
  signIn,
}: {
  /** What the member may do with it (remove it), where they may. */
  readonly action?: ReactNode | undefined;
  readonly signIn: AdSignIn;
}) => {
  const t = useTranslations("Ads");
  const broken = signIn.access === "reconnectNeeded";

  return (
    <li className="flex flex-col gap-2 py-3">
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-medium">
          {t("connections.item", {
            date: DateTime.toDate(signIn.signedInAt),
            network: t("network", { network: signIn.network }),
          })}
        </span>
        <Badge variant={broken ? "destructive" : "secondary"}>
          {t("connections.access", { access: signIn.access })}
        </Badge>
        {action}
      </span>
      <span className="text-muted-foreground text-sm">
        {t("connections.maySpend", {
          maySpend: signIn.maySpend ? "true" : "false",
        })}
      </span>
      {broken ? (
        <Alert variant="destructive">
          <AlertDescription>{t("connections.reconnect")}</AlertDescription>
        </Alert>
      ) : null}
    </li>
  );
};

/** The workspace's sign-ins, or the words for none. */
export const AdSignInsView = ({
  actionOf,
  signIns,
}: {
  /** Each sign-in's action, where the member may act on it. */
  readonly actionOf?: ((signIn: AdSignIn) => ReactNode) | undefined;
  readonly signIns: readonly AdSignIn[];
}) => {
  const t = useTranslations("Ads.connections");

  return signIns.length === 0 ? (
    <p className="text-muted-foreground text-sm">{t("empty")}</p>
  ) : (
    <ul className="divide-y">
      {signIns.map((signIn) => (
        <AdSignInView
          key={signIn.id}
          action={actionOf?.(signIn)}
          signIn={signIn}
        />
      ))}
    </ul>
  );
};

/**
 * What Peal tells a member before sending them to Google's consent page,
 * as Google's policy for tools asks of a web app (in a dialog of its own):
 * what is read and why, that nothing is changed though Google's screen
 * names editing, how often it reads, and how to remove it, with the docs'
 * Google Ads section where the operator publishes docs.
 */
export const GoogleAdsDisclosureView = ({
  docsUrl,
}: {
  /** The docs' Google Ads section; none where the operator sets no docs. */
  readonly docsUrl: string | null;
}) => {
  const t = useTranslations("Ads.google");

  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>{t("reads")}</p>
      <p>{t("changes")}</p>
      <p>{t("every")}</p>
      <p>{t("passkey")}</p>
      <p>{t("remove")}</p>
      {docsUrl === null ? null : (
        <a
          className="text-primary underline underline-offset-4"
          href={docsUrl}
          rel="noreferrer"
          target="_blank"
        >
          {t("docs")}
        </a>
      )}
    </div>
  );
};

const Fact = ({
  children,
  hint,
  label,
}: {
  readonly children: ReactNode;
  readonly hint?: string;
  readonly label: string;
}) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-muted-foreground text-xs">{label}</dt>
    <dd className="text-sm">{children}</dd>
    {hint === undefined ? null : (
      <dd className="text-muted-foreground text-xs">{hint}</dd>
    )}
  </div>
);

/**
 * What an ad account's section shows of its spending: the form to owners
 * and a note to other members where it takes boosts on this server, the
 * server's read-only notice where its network spends but the server only
 * reads it, and nothing where its network never spends.
 */
export const spendingShownOf = (
  account: AdAccount,
  authorize: boolean
): "form" | "ownersOnly" | "serverReadsOnly" | null => {
  if (account.serverReadsOnly) {
    return "serverReadsOnly";
  }

  if (!account.boosts) {
    return null;
  }

  return authorize ? "form" : "ownersOnly";
};

/**
 * A connected ad account: its network, currency, time zone and status,
 * the spend cap set at its network and what it spent against it, whether
 * it may spend through Peal and up to what each month, what its boosts
 * commit this month, and when it was last read. `actions` are what the member may do to
 * it, and `children` what the page shows under it: its spending form and
 * its campaigns.
 */
export const AdAccountView = ({
  account,
  actions,
  children,
}: {
  readonly account: AdAccount;
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
}) => {
  const t = useTranslations("Ads");
  const money = useMoney();
  const { currency, minorUnitDigits: places } = account;

  const spendingText = () => {
    if (account.serverReadsOnly) {
      return t("accounts.readOnlyServer");
    }

    if (!account.boosts) {
      return t("accounts.readOnly");
    }

    return account.spendingEnabled && account.monthlyCeiling !== null
      ? t("accounts.spendingOn", {
          ceiling: money(account.monthlyCeiling, currency, places),
        })
      : t("accounts.spendingOff");
  };

  return (
    <li className="flex flex-col gap-4 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-medium">{account.name}</h3>
        <Badge variant="outline">
          {t("network", { network: account.network })}
        </Badge>
        <Badge variant={account.status === "active" ? "secondary" : "outline"}>
          {t("accounts.status", { status: account.status })}
        </Badge>
      </div>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Fact label={t("accounts.currency")}>{currency}</Fact>
        <Fact label={t("accounts.timeZone")}>
          {account.timeZone.replaceAll("_", " ")}
        </Fact>
        {account.syncedAt === null ? null : (
          <Fact label={t("accounts.spendCap")}>
            {account.spendCap === null
              ? t("accounts.noSpendCap")
              : money(account.spendCap, currency, places)}
          </Fact>
        )}
        {account.amountSpent === null ? null : (
          <Fact label={t("accounts.amountSpent")}>
            {money(account.amountSpent, currency, places)}
          </Fact>
        )}
        <Fact label={t("accounts.spending")}>{spendingText()}</Fact>
        {account.committedThisMonth === null ? null : (
          <Fact
            label={t("accounts.committed")}
            hint={t("accounts.committedHint")}
          >
            {money(account.committedThisMonth, currency, places)}
          </Fact>
        )}
        <Fact
          label={t("accounts.synced")}
          hint={t("accounts.syncedEvery", { network: account.network })}
        >
          {account.syncedAt === null
            ? t("accounts.neverSynced")
            : t("accounts.syncedAt", {
                date: DateTime.toDate(account.syncedAt),
              })}
        </Fact>
      </dl>
      {actions === undefined ? null : (
        <div className="flex flex-wrap gap-2">{actions}</div>
      )}
      {children}
    </li>
  );
};

/**
 * What an owner decides of an ad account's spending: to allow it with a
 * monthly ceiling in the account's currency, to change the ceiling, or to
 * turn it off. What allowing means is said before the button.
 */
export const SpendingFormView = ({
  account,
  ceiling,
  error,
  onCeilingChange,
  onSubmit,
  onTurnOff,
  pending,
}: {
  readonly account: AdAccount;
  /** The ceiling as typed, in the currency's units. */
  readonly ceiling: string;
  readonly error: AdsError | null;
  readonly onCeilingChange: (ceiling: string) => void;
  readonly onSubmit: () => void;
  readonly onTurnOff: () => void;
  readonly pending: boolean;
}) => {
  const t = useTranslations("Ads.spending");
  const money = useMoney();
  const { currency, id, minorUnitDigits: places } = account;
  const inputId = `${id}-ceiling`;
  const hintId = `${id}-ceiling-hint`;
  const noticeId = `${id}-ceiling-notice`;
  const amount = parseAmount(ceiling, places);
  const valid = amount._tag === "Some" && amount.value > 0;
  const invalid = ceiling.trim() !== "" && !valid;

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (valid) {
      onSubmit();
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex max-w-xl flex-col gap-3">
      <h4 className="font-medium">{t("title")}</h4>
      <AdsErrorAlert error={error} digits={places} />
      <div className="flex flex-col gap-2">
        <Label htmlFor={inputId}>{t("ceiling", { currency })}</Label>
        <Input
          id={inputId}
          name={inputId}
          type="text"
          inputMode={places === 0 ? "numeric" : "decimal"}
          autoComplete="off"
          value={ceiling}
          disabled={pending}
          aria-describedby={`${hintId} ${noticeId}`}
          aria-invalid={invalid ? true : undefined}
          required
          onChange={(event) => {
            onCeilingChange(event.target.value);
          }}
        />
        <p id={hintId} className="text-muted-foreground text-xs">
          {invalid
            ? t("ceilingInvalid", { digits: String(places) })
            : t("ceilingHint", { digits: String(places) })}
        </p>
      </div>
      <p id={noticeId} className="text-sm">
        {t("notice", {
          amount: valid ? money(amount.value, currency, places) : "",
          known: valid ? "true" : "false",
        })}
      </p>
      <p className="text-muted-foreground text-xs">{t("lowering")}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          disabled={pending || !valid}
          focusableWhenDisabled
        >
          {account.spendingEnabled ? t("change") : t("turnOn")}
        </Button>
        {account.spendingEnabled ? (
          <Button
            variant="outline"
            disabled={pending}
            focusableWhenDisabled
            onClick={onTurnOff}
          >
            {t("turnOff")}
          </Button>
        ) : null}
      </div>
    </form>
  );
};

/** The ceiling an account's form opens with: its own, or nothing. */
export const ceilingOf = (account: AdAccount): string =>
  account.monthlyCeiling === null
    ? ""
    : decimalOf(account.monthlyCeiling, account.minorUnitDigits);

/**
 * An ad account's campaigns as last read from its network, those made
 * outside Peal included: name and status. What each spent and did is not
 * served by the ads model yet.
 */
export const CampaignsTableView = ({
  account,
  campaigns,
  range,
  totals,
}: {
  readonly account: Pick<
    AdAccount,
    "currency" | "minorUnitDigits" | "name" | "network"
  >;
  readonly campaigns: readonly Campaign[];
  /** The days `totals` cover, as `YYYY-MM-DD`. */
  readonly range: { readonly since: string; readonly until: string };
  /** What each campaign did over the range, by its id; a campaign missing did nothing then. */
  readonly totals: ReadonlyMap<string, CampaignTotals>;
}) => {
  const t = useTranslations("Ads.campaigns");
  const money = useMoney();

  if (campaigns.length === 0) {
    return <p className="text-muted-foreground text-sm">{t("empty")}</p>;
  }

  return (
    <Table>
      <TableCaption>
        {t("caption", {
          account: account.name,
          from: range.since,
          network: account.network,
          to: range.until,
        })}
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{t("name")}</TableHead>
          <TableHead scope="col">{t("status")}</TableHead>
          <TableHead scope="col">{t("spend")}</TableHead>
          <TableHead scope="col">{t("impressions")}</TableHead>
          <TableHead scope="col">{t("clicks")}</TableHead>
          <TableHead scope="col">{t("results")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {campaigns.map((campaign) => {
          const sum = totals.get(campaign.campaignId);

          return (
            <TableRow key={campaign.campaignId}>
              <TableHead scope="row">{campaign.name}</TableHead>
              <TableCell>
                {t("statusValue", { status: campaign.status })}
              </TableCell>
              <TableCell>
                {money(
                  sum?.spend ?? 0,
                  account.currency,
                  account.minorUnitDigits
                )}
              </TableCell>
              <TableCell>{sum?.impressions ?? 0}</TableCell>
              <TableCell>{sum?.clicks ?? 0}</TableCell>
              <TableCell>{sum?.results ?? t("noResults")}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
};

/** An ad account's numbers per day, as a table (the days nothing was read of left out). */
export const InsightDaysTableView = ({
  account,
  days,
}: {
  readonly account: Pick<AdAccount, "currency" | "minorUnitDigits">;
  readonly days: readonly DayTotals[];
}) => {
  const t = useTranslations("Ads.insights");
  const money = useMoney();

  if (days.length === 0) {
    return <p className="text-muted-foreground text-sm">{t("empty")}</p>;
  }

  return (
    <Table>
      <TableCaption>{t("tableCaption")}</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{t("day")}</TableHead>
          <TableHead scope="col">{t("spend")}</TableHead>
          <TableHead scope="col">{t("impressions")}</TableHead>
          <TableHead scope="col">{t("clicks")}</TableHead>
          <TableHead scope="col">{t("results")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {days.map((day) => (
          <TableRow key={day.day}>
            <TableHead scope="row">{day.day}</TableHead>
            <TableCell>
              {money(day.spend, account.currency, account.minorUnitDigits)}
            </TableCell>
            <TableCell>{day.impressions}</TableCell>
            <TableCell>{day.clicks}</TableCell>
            <TableCell>{day.results ?? t("noResults")}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};
