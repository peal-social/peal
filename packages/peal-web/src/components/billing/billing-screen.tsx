"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Cause, Effect, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useLocale, useTranslations } from "next-intl";
import { Alert, AlertDescription, AlertTitle } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import { Skeleton } from "peal-ui/components/skeleton";
import { useState, useTransition } from "react";

import type { RouteRefused } from "#api/server-route.ts";
import {
  accountDaysAtom,
  billedAtom,
  historyAtom,
  openCheckout,
  openPortal,
  paymentErrorOf,
  pricesAtom,
  setSpendCap,
  standingAtom,
  thisMonthKey,
  usageAtom,
} from "#billing/payments.ts";
import {
  BilledElsewhereView,
  MonthsView,
  SpendCapsView,
  spendCapsOf,
  ThisMonthView,
  XRatesView,
} from "#components/billing/billing-month-view.tsx";
import { BillingStandingView } from "#components/billing/billing-standing-view.tsx";
import type {
  billedMeters,
  MeterFacts,
  PaymentError,
} from "#components/billing/billing-standing-view.tsx";
import { ContractLinks } from "#components/billing/contract-links.tsx";
import { useHydrated } from "#components/media/use-hydrated.ts";

const Loading = () => (
  <div className="flex flex-col gap-3" aria-busy>
    <Skeleton className="h-8 w-64" />
    <Skeleton className="h-40 w-full" />
  </div>
);

// This month's meters, or none while they are read or when they cannot be:
// the rest of the page stands without them.
const useMeters = (
  workspaceId: string
): Readonly<Record<(typeof billedMeters)[number], MeterFacts>> | null => {
  const usage = useAtomValue(usageAtom(thisMonthKey(workspaceId)));

  if (!AsyncResult.isSuccess(usage) || usage.value === null) {
    return null;
  }

  const { meters } = usage.value;

  const facts = (meter: (typeof billedMeters)[number]): MeterFacts => ({
    charge: meters[meter].charge,
    used: meters[meter].used,
  });

  return {
    assistantImages: facts("assistantImages"),
    assistantRequests: facts("assistantRequests"),
    managedAds: facts("managedAds"),
    outboundMessages: facts("outboundMessages"),
    xApi: facts("xApi"),
  };
};

const errorOf = (exit: Exit.Exit<string, RouteRefused>): PaymentError =>
  Exit.isFailure(exit)
    ? Option.match(Cause.findErrorOption(exit.cause), {
        onNone: () => "generic",
        onSome: ({ kind }) => paymentErrorOf(kind),
      })
    : "generic";

// The page the provider sends the member back to: this one, without its query.
const returnUrl = () =>
  `${globalThis.location.origin}${globalThis.location.pathname}`;

const LoadedBilling = ({
  canManage,
  checkedOut,
  termsUrl,
  workspaceId,
}: {
  readonly canManage: boolean;
  readonly checkedOut: boolean;
  readonly termsUrl: string | null;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Billing");
  const locale = useLocale();
  const standing = useAtomValue(standingAtom(workspaceId));
  const reload = useAtomRefresh(standingAtom(workspaceId));
  const meters = useMeters(workspaceId);
  const accountDays = useAtomValue(accountDaysAtom(thisMonthKey(workspaceId)));
  const history = useAtomValue(historyAtom(workspaceId));
  const saveCap = useAtomSet(setSpendCap, { mode: "promiseExit" });
  const [consented, setConsented] = useState(false);
  const [error, setError] = useState<PaymentError | null>(null);
  const [opening, startOpening] = useTransition();

  const leaveFor = (exit: Exit.Exit<string, RouteRefused>) => {
    if (Exit.isSuccess(exit)) {
      setError(null);
      globalThis.location.assign(exit.value);

      return;
    }

    setError(errorOf(exit));
  };

  if (AsyncResult.isFailure(standing)) {
    return (
      <div className="flex flex-col items-start gap-4">
        <Alert variant="destructive">
          <AlertDescription>{t("loadFailed")}</AlertDescription>
        </Alert>
        <Button variant="outline" size="sm" onClick={reload}>
          {t("retry")}
        </Button>
      </div>
    );
  }

  if (!AsyncResult.isSuccess(standing)) {
    return <Loading />;
  }

  // A customer the model has never seen stands as its initial state: the
  // free tier.
  const facts = standing.value ?? {
    connected: 0,
    freeTier: true,
    paid: false,
    plan: "free" as const,
    spendCaps: { assistant: null, x: null },
    standing: "free" as const,
    workspaces: 1,
  };

  const pastMonths = AsyncResult.isSuccess(history) ? history.value : null;

  return (
    <BillingStandingView
      after={
        <>
          <SpendCapsView
            canManage={canManage}
            caps={spendCapsOf(facts.spendCaps)}
            onSave={async (group, cents) =>
              Exit.isSuccess(
                await saveCap({ cents, customerId: workspaceId, group })
              )
            }
          />
          <XRatesView />
          {pastMonths === null ? null : <MonthsView months={pastMonths} />}
          {facts.plan === "free" ? null : (
            <ContractLinks workspaceId={workspaceId} />
          )}
        </>
      }
      month={
        <ThisMonthView
          facts={{
            accountDays: AsyncResult.isSuccess(accountDays)
              ? accountDays.value
              : null,
            connected: facts.connected,
            freeTier: facts.freeTier,
            plan: facts.plan,
            standing: facts.standing,
            workspaces: Math.max(facts.workspaces, 1),
          }}
        />
      }
      canManage={canManage}
      checkedOut={checkedOut}
      consented={consented}
      error={error}
      meters={meters}
      opening={opening}
      standing={facts}
      termsUrl={termsUrl}
      onConsent={setConsented}
      onOrder={() => {
        startOpening(async () => {
          leaveFor(
            await Effect.runPromiseExit(
              openCheckout({
                locale: locale === "fr" ? "fr" : "en",
                returnUrl: returnUrl(),
                workspaceId,
              })
            )
          );
        });
      }}
      onPortal={(flow) => {
        startOpening(async () => {
          leaveFor(
            await Effect.runPromiseExit(
              openPortal({ flow, returnUrl: returnUrl(), workspaceId })
            )
          );
        });
      }}
    />
  );
};

// Whether this server bills and who pays for the workspace come first: a
// server that does not bill says nothing is limited, and a workspace
// another pays for reads that alone, never the paying workspace's money.
// Either read failing leaves the page as the workspace paying for itself.
const Payer = (props: {
  readonly canManage: boolean;
  readonly checkedOut: boolean;
  readonly termsUrl: string | null;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Billing");
  const prices = useAtomValue(pricesAtom(props.workspaceId));
  const billed = useAtomValue(billedAtom(props.workspaceId));

  if (AsyncResult.isSuccess(prices) && prices.value._tag === "Unmetered") {
    return (
      <Alert>
        <AlertTitle>{t("off.title")}</AlertTitle>
        <AlertDescription>{t("off.description")}</AlertDescription>
      </Alert>
    );
  }

  if (AsyncResult.isInitial(billed)) {
    return <Loading />;
  }

  if (
    AsyncResult.isSuccess(billed) &&
    billed.value !== null &&
    billed.value !== props.workspaceId
  ) {
    return <BilledElsewhereView />;
  }

  return <LoadedBilling {...props} />;
};

/**
 * A workspace's billing, read in the browser with the member's session:
 * where its customer stands and what it used this month, live, and, for
 * members with billing:manage, the order and the billing portal.
 */
export const BillingScreen = ({
  canManage,
  checkedOut,
  termsUrl,
  workspaceId,
}: {
  readonly canManage: boolean;
  readonly checkedOut: boolean;
  readonly termsUrl: string | null;
  readonly workspaceId: string;
}) => {
  const hydrated = useHydrated();

  return hydrated ? (
    <Payer
      canManage={canManage}
      checkedOut={checkedOut}
      termsUrl={termsUrl}
      workspaceId={workspaceId}
    />
  ) : (
    <Loading />
  );
};
