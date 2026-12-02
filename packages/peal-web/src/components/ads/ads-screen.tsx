"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Cause, DateTime, Effect, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import type { Network } from "peal-domain-ads/Network";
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
import { toast } from "peal-ui/components/toast";
import { useMemo, useState, useTransition } from "react";

import {
  accountInsightsAtom,
  accountKey,
  adAccountsAtom,
  allowSpending,
  campaignInsightsAtom,
  campaignsAtom,
  disconnectAdAccount,
  insightsKey,
  lastDaysIn,
  networksAtom,
  signInsAtom,
  stopSpending,
} from "#ads/api.ts";
import { adsErrorOf } from "#ads/errors.ts";
import type { AdsError } from "#ads/errors.ts";
import { parseAmount } from "#ads/money.ts";
import type { AdAccount, AdSignIn } from "#ads/shapes.ts";
import {
  explainSignIn,
  rememberAdSignIn,
  removeAdSignIn,
  startAdSignIn,
} from "#ads/sign-in.ts";
import { useMoney } from "#ads/use-money.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import {
  SettingsLoadFailed,
  SettingsLoading,
} from "#components/settings/settings-status.tsx";

import { useAdsErrorText } from "./ads-error.tsx";
import {
  AdAccountView,
  AdSignInsView,
  CampaignsTableView,
  ceilingOf,
  GoogleAdsDisclosureView,
  InsightDaysTableView,
  SpendingFormView,
  spendingShownOf,
} from "./ads-views.tsx";

/** What the member may do on the page, from their role. */
export interface AdsRights {
  /** Turn spending on, change the ceiling, turn it off: owners. */
  readonly authorize: boolean;
  /** Connect and disconnect ad accounts. */
  readonly manage: boolean;
}

// Disconnects an ad account, once confirmed.
const Disconnect = ({
  account,
  workspaceId,
}: {
  readonly account: AdAccount;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Ads");
  const settings = useTranslations("Settings");
  const explain = useAdsErrorText();
  const disconnect = useAtomSet(disconnectAdAccount, { mode: "promiseExit" });
  const [isRemoving, startRemoving] = useTransition();

  const handleRemove = () => {
    startRemoving(async () => {
      const exit = await disconnect({ accountId: account.id, workspaceId });

      Option.match(adsErrorOf(exit), {
        onNone: () => {
          toast.success(t("accounts.disconnected", { name: account.name }));
        },
        onSome: (error) => {
          toast.error(explain(error, account.minorUnitDigits));
        },
      });
    });
  };

  return (
    <AlertDialog>
      <AlertDialogTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            disabled={isRemoving}
            focusableWhenDisabled
          />
        }
      >
        {isRemoving ? t("accounts.disconnecting") : t("accounts.disconnect")}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("accounts.disconnectTitle", { name: account.name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("accounts.disconnectDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{settings("cancel")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={handleRemove}>
            {t("accounts.disconnect")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

// An owner's decision on an ad account's spending. Nothing is sent before
// the owner presses the button under what it means.
const Spending = ({
  account,
  workspaceId,
}: {
  readonly account: AdAccount;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Ads.spending");
  const money = useMoney();
  const allow = useAtomSet(allowSpending, { mode: "promiseExit" });
  const stop = useAtomSet(stopSpending, { mode: "promiseExit" });
  const [ceiling, setCeiling] = useState(() => ceilingOf(account));
  const [error, setError] = useState<AdsError | null>(null);
  const [isPending, startTransition] = useTransition();
  const { currency, minorUnitDigits: places, name } = account;

  const handleSubmit = () => {
    const amount = parseAmount(ceiling, places).pipe(
      Option.filter((minor) => minor > 0)
    );

    if (Option.isNone(amount)) {
      return;
    }

    startTransition(async () => {
      const exit = await allow({ account, amount: amount.value, workspaceId });

      setError(Option.getOrNull(adsErrorOf(exit)));

      if (Exit.isSuccess(exit)) {
        toast.success(
          t(account.spendingEnabled ? "changed" : "turnedOn", {
            ceiling: money(amount.value, currency, places),
            name,
          })
        );
      }
    });
  };

  const handleTurnOff = () => {
    startTransition(async () => {
      const exit = await stop({ accountId: account.id, workspaceId });

      setError(Option.getOrNull(adsErrorOf(exit)));

      if (Exit.isSuccess(exit)) {
        setCeiling("");
        toast.success(t("turnedOff", { name }));
      }
    });
  };

  return (
    <SpendingFormView
      account={account}
      ceiling={ceiling}
      error={error}
      pending={isPending}
      onCeilingChange={setCeiling}
      onSubmit={handleSubmit}
      onTurnOff={handleTurnOff}
    />
  );
};

// The last 30 days of the account's calendar, from the browser's clock (rendered once hydrated).
const useRange = (account: AdAccount) =>
  useMemo(
    () => lastDaysIn(DateTime.nowUnsafe(), account.timeZone),
    [account.timeZone]
  );

// An ad account's campaigns, as last read from its network, with what each did over the last 30 days.
const Campaigns = ({
  account,
  workspaceId,
}: {
  readonly account: AdAccount;
  readonly workspaceId: string;
}) => {
  const range = useRange(account);
  const query = campaignsAtom(accountKey(workspaceId, account.id));

  const numbers = campaignInsightsAtom(
    insightsKey(workspaceId, account.id, range)
  );

  const result = AsyncResult.all([useAtomValue(query), useAtomValue(numbers)]);
  const reload = useAtomRefresh(query);
  const reloadNumbers = useAtomRefresh(numbers);

  return AsyncResult.match(result, {
    onFailure: () => (
      <SettingsLoadFailed
        onRetry={() => {
          reload();
          reloadNumbers();
        }}
      />
    ),
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value: [campaigns, insights] }) => (
      <CampaignsTableView
        account={account}
        campaigns={campaigns}
        range={range}
        totals={
          new Map(insights.campaigns.map((each) => [each.campaignId, each]))
        }
      />
    ),
  });
};

// An ad account's numbers per day over the last 30 days, as read.
const InsightDays = ({
  account,
  workspaceId,
}: {
  readonly account: AdAccount;
  readonly workspaceId: string;
}) => {
  const range = useRange(account);

  const query = accountInsightsAtom(
    insightsKey(workspaceId, account.id, range)
  );

  const result = useAtomValue(query);
  const reload = useAtomRefresh(query);

  return AsyncResult.match(result, {
    onFailure: () => <SettingsLoadFailed onRetry={reload} />,
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value }) => (
      <InsightDaysTableView account={account} days={value.days} />
    ),
  });
};

// The section of an ad account's numbers per day.
const DailyInsights = ({
  account,
  workspaceId,
}: {
  readonly account: AdAccount;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Ads.insights");

  return (
    <section className="flex flex-col gap-2">
      <h4 className="font-medium">{t("title")}</h4>
      <p className="text-muted-foreground text-sm">
        {t("description", { network: account.network })}
      </p>
      <InsightDays account={account} workspaceId={workspaceId} />
    </section>
  );
};

// Starts a sign-in at an ad network: the tab remembers the workspace, then
// leaves for the network's page; for Google Ads, once the member has read
// what Peal reads there and continued.
const ConnectNetwork = ({
  docsUrl,
  network,
  several,
  workspaceId,
}: {
  readonly docsUrl: string | null;
  readonly network: Network;
  readonly several: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Ads");
  const explain = useAdsErrorText();
  const [isLeaving, startLeaving] = useTransition();

  const handleConnect = () => {
    startLeaving(async () => {
      const exit = await Effect.runPromiseExit(
        startAdSignIn(workspaceId, network)
      );

      if (Exit.isSuccess(exit)) {
        rememberAdSignIn({ network, workspaceId });
        globalThis.location.assign(exit.value);

        return;
      }

      toast.error(
        explain(
          explainSignIn(
            Option.getOrUndefined(Cause.findErrorOption(exit.cause))
          )
        )
      );
    });
  };

  const label = isLeaving
    ? t("connections.connecting")
    : t("connections.connect", {
        network: t("network", { network }),
        several: String(several),
      });

  if (network === "google") {
    return (
      <AlertDialog>
        <AlertDialogTrigger
          render={
            <Button type="button" disabled={isLeaving} focusableWhenDisabled />
          }
        >
          {label}
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("google.title")}</AlertDialogTitle>
            <AlertDialogDescription render={<div />}>
              <GoogleAdsDisclosureView docsUrl={docsUrl} />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("google.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleConnect}>
              {t("google.continue")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }

  return (
    <Button type="button" disabled={isLeaving} onClick={handleConnect}>
      {label}
    </Button>
  );
};

// The workspace's sign-ins, each with what it allows here.
const SignIns = ({
  manage,
  workspaceId,
}: {
  readonly manage: boolean;
  readonly workspaceId: string;
}) => {
  const query = signInsAtom(workspaceId);
  const result = useAtomValue(query);
  const reload = useAtomRefresh(query);

  return AsyncResult.match(result, {
    onFailure: () => <SettingsLoadFailed onRetry={reload} />,
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value }) => (
      <AdSignInsView
        signIns={value}
        actionOf={
          manage
            ? (signIn) => (
                <RemoveSignIn
                  signIn={signIn}
                  workspaceId={workspaceId}
                  onRemoved={reload}
                />
              )
            : undefined
        }
      />
    ),
  });
};

// Removes a sign-in and the ad accounts it connected, once confirmed.
const RemoveSignIn = ({
  onRemoved,
  signIn,
  workspaceId,
}: {
  readonly onRemoved: () => void;
  readonly signIn: AdSignIn;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Ads");
  const settings = useTranslations("Settings");
  const explain = useAdsErrorText();
  const [isRemoving, startRemoving] = useTransition();

  const handleRemove = () => {
    startRemoving(async () => {
      const exit = await Effect.runPromiseExit(
        removeAdSignIn(workspaceId, signIn.id)
      );

      if (Exit.isSuccess(exit)) {
        toast.success(t("connections.removed"));
        onRemoved();

        return;
      }

      toast.error(
        explain(
          explainSignIn(
            Option.getOrUndefined(Cause.findErrorOption(exit.cause))
          )
        )
      );
    });
  };

  return (
    <AlertDialog>
      <AlertDialogTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            disabled={isRemoving}
            focusableWhenDisabled
          />
        }
      >
        {isRemoving ? t("connections.removing") : t("connections.remove")}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("connections.removeTitle", {
              network: t("network", { network: signIn.network }),
            })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("connections.removeDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{settings("cancel")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={handleRemove}>
            {t("connections.remove")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

// The networks this server offers, each with its sign-in for members who
// connect ad accounts, and the sign-ins made for the workspace.
const Connections = ({
  docsUrl,
  rights,
  workspaceId,
}: {
  readonly docsUrl: string | null;
  readonly rights: AdsRights;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Ads");
  const query = networksAtom(workspaceId);
  const result = useAtomValue(query);
  const reload = useAtomRefresh(query);

  return AsyncResult.match(result, {
    onFailure: () => <SettingsLoadFailed onRetry={reload} />,
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value }) => {
      const offered = value.filter(({ mode }) => mode !== "off");

      if (offered.length === 0) {
        return <p className="text-muted-foreground text-sm">{t("page.off")}</p>;
      }

      return (
        <div className="flex flex-col gap-2">
          <p className="text-muted-foreground text-sm">
            {t("connections.description")}
          </p>
          {rights.manage ? (
            <>
              <p className="text-muted-foreground text-sm">
                {t("connections.connectHint")}
              </p>
              <div className="flex flex-wrap gap-2">
                {offered.map(({ network }) => (
                  <ConnectNetwork
                    key={network}
                    docsUrl={docsUrl}
                    network={network}
                    several={offered.length > 1}
                    workspaceId={workspaceId}
                  />
                ))}
              </div>
            </>
          ) : null}
          <SignIns manage={rights.manage} workspaceId={workspaceId} />
        </div>
      );
    },
  });
};

// One ad account, with what its boosts commit this month, its spending
// form for owners where it takes boosts on this server (or the server's
// read-only notice where its network could), and its campaigns.
const AccountSection = ({
  account,
  rights,
  workspaceId,
}: {
  readonly account: AdAccount;
  readonly rights: AdsRights;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Ads");
  const shown = spendingShownOf(account, rights.authorize);

  return (
    <AdAccountView
      account={account}
      actions={
        rights.manage ? (
          <Disconnect account={account} workspaceId={workspaceId} />
        ) : undefined
      }
    >
      {shown === "form" ? (
        <Spending
          key={`${account.id}-${String(account.monthlyCeiling)}`}
          account={account}
          workspaceId={workspaceId}
        />
      ) : null}
      {shown === "ownersOnly" ? (
        <p className="text-muted-foreground text-sm">
          {t("spending.ownersOnly")}
        </p>
      ) : null}
      {shown === "serverReadsOnly" ? (
        <p className="text-muted-foreground text-sm">
          {t("page.readOnlyServer")}
        </p>
      ) : null}
      <section className="flex flex-col gap-2">
        <h4 className="font-medium">{t("campaigns.title")}</h4>
        <p className="text-muted-foreground text-sm">
          {t("campaigns.description", { network: account.network })}
        </p>
        <Campaigns account={account} workspaceId={workspaceId} />
      </section>
      <DailyInsights account={account} workspaceId={workspaceId} />
    </AdAccountView>
  );
};

const Accounts = ({
  rights,
  workspaceId,
}: {
  readonly rights: AdsRights;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Ads");
  const atom = adAccountsAtom(workspaceId);
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  return AsyncResult.match(result, {
    onFailure: () => <SettingsLoadFailed onRetry={reload} />,
    onInitial: () => <SettingsLoading />,
    onSuccess: ({ value }) =>
      value.length === 0 ? (
        <p className="text-muted-foreground">{t("accounts.empty")}</p>
      ) : (
        <ul className="divide-y">
          {value.map((account) => (
            <AccountSection
              key={account.id}
              account={account}
              rights={rights}
              workspaceId={workspaceId}
            />
          ))}
        </ul>
      ),
  });
};

/**
 * A workspace's ads: each connected ad account with its spending and its
 * campaigns and numbers, read once the page has hydrated. Connecting an
 * ad account goes through a sign-in at its network, offered for each
 * network the server has on to members with ads:manage.
 */
export const AdsScreen = ({
  docsUrl,
  rights,
  workspaceId,
}: {
  /** The docs' Google Ads section, which its disclosure links to; none without docs. */
  readonly docsUrl: string | null;
  readonly rights: AdsRights;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Ads");
  const hydrated = useHydrated();

  return (
    <div className="flex flex-col gap-8">
      <section
        aria-labelledby="ad-sign-ins-title"
        className="flex flex-col gap-3"
      >
        <h2 id="ad-sign-ins-title" className="text-xl font-semibold">
          {t("connections.title")}
        </h2>
        {hydrated ? (
          <Connections
            docsUrl={docsUrl}
            rights={rights}
            workspaceId={workspaceId}
          />
        ) : (
          <SettingsLoading />
        )}
      </section>
      <section
        aria-labelledby="ad-accounts-title"
        className="flex flex-col gap-3"
      >
        <h2 id="ad-accounts-title" className="text-xl font-semibold">
          {t("accounts.title")}
        </h2>
        {hydrated ? (
          <Accounts rights={rights} workspaceId={workspaceId} />
        ) : (
          <SettingsLoading />
        )}
      </section>
    </div>
  );
};
