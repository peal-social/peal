"use client";

import { useTranslations } from "next-intl";
import { displayVatRate } from "peal-contract/billing-plans";
import { freeAccountsOf, rateCard } from "peal-contract/rate-card";
import type { RateCard } from "peal-contract/rate-card";
import type { Standing } from "peal-domain-billing/Customer/Entitlements";
import type { BilledMeter } from "peal-domain-billing/Meter";
import type { Plan } from "peal-domain-billing/Plan";
import { Alert, AlertDescription, AlertTitle } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import { Checkbox } from "peal-ui/components/checkbox";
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
import { useId } from "react";

import { ladderOf } from "#billing/ladder.ts";
import { useMoney } from "#billing/size.ts";

/** Where the customer stands, as the billing model's `Standing` view says it. */
export interface StandingFacts {
  readonly plan: Plan;
  readonly standing: Standing;
  /** Whether it keeps its free accounts without a payment method. */
  readonly freeTier: boolean;
  /** Whether an invoice of it was paid. */
  readonly paid: boolean;
}

/** One meter's count this month. */
export interface MeterFacts {
  readonly used: number;
  /** What its units past the included cost so far, in cents. */
  readonly charge: number;
}

/** The meters the billing page lists, in its order. */
export const billedMeters: readonly BilledMeter[] = [
  "assistantRequests",
  "assistantImages",
  "outboundMessages",
  "managedAds",
  "xApi",
];

/** What the billing page reports a refusal of the payment routes with. */
export type PaymentError =
  | "alreadySubscribed"
  | "consentChanged"
  | "forbidden"
  | "generic"
  | "off";

export interface BillingStandingViewProps {
  readonly standing: StandingFacts;
  /** This month's meters; null while they are read or when they cannot be. */
  readonly meters: Readonly<Record<BilledMeter, MeterFacts>> | null;
  /** The member may order and open the billing portal (billing:manage). */
  readonly canManage: boolean;
  /** Stripe sent the member back from a checkout. */
  readonly checkedOut: boolean;
  readonly consented: boolean;
  readonly onConsent: (consented: boolean) => void;
  readonly onOrder: () => void;
  readonly onPortal: (flow: "overview" | "paymentMethod") => void;
  /** An order or the billing portal is being opened. */
  readonly opening: boolean;
  readonly error: PaymentError | null;
  readonly termsUrl: string | null;
  readonly card?: RateCard;
  /** The pool's month, after the plan, for the members of the paying workspace. */
  readonly month?: React.ReactNode;
  /** What follows the ladder: the spend caps, X's rates, the months before. */
  readonly after?: React.ReactNode;
}

/** The note that the VAT shown beside a price is France's. */
export const VatNote = () => {
  const t = useTranslations("Billing.ladder");

  return (
    <p className="text-muted-foreground text-xs">
      {t("vatNote", { rate: displayVatRate })}
    </p>
  );
};

/** The two sentences every price in dollars comes with. */
export const CurrencyNote = () => {
  const t = useTranslations("Billing.prices");

  return <p className="text-muted-foreground text-xs">{t("perAccountNote")}</p>;
};

// The plan, where it stands, and the portal for those who manage it.
const CurrentPlan = ({
  canManage,
  card,
  onPortal,
  opening,
  standing,
}: Pick<
  BillingStandingViewProps,
  "canManage" | "onPortal" | "opening" | "standing"
> & { readonly card: RateCard }) => {
  const t = useTranslations("Billing");
  const free = freeAccountsOf(card);
  const subscribed = standing.plan !== "free";

  // What the plan means for the billing account's connected accounts.
  const planLine = () => {
    if (standing.standing === "legacy") {
      return t("current.legacy", { plan: t("plan", { plan: standing.plan }) });
    }

    if (standing.plan === "payAsYouGo") {
      return t("current.perAccount", { free });
    }

    return standing.freeTier
      ? t("current.freeTier", { free })
      : t("current.freeTierRevoked");
  };

  return (
    <section className="flex flex-col gap-3" aria-labelledby="billing-plan">
      <h2 id="billing-plan" className="text-xl font-semibold tracking-tight">
        {t("current.title")}
      </h2>
      <p className="text-lg font-medium">
        {t("plan", { plan: standing.plan })}
      </p>
      {standing.standing === "pastDue" ? (
        <Alert variant="destructive">
          <AlertTitle>{t("current.status", { status: "past_due" })}</AlertTitle>
          <AlertDescription>{t("current.pastDue")}</AlertDescription>
        </Alert>
      ) : null}
      <p className="text-muted-foreground text-sm">{planLine()}</p>
      {canManage && subscribed ? (
        <div className="flex flex-col items-start gap-2">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={opening}
              focusableWhenDisabled
              onClick={() => {
                onPortal("overview");
              }}
            >
              {opening ? t("current.managing") : t("current.manage")}
            </Button>
            {standing.standing === "pastDue" ? (
              <Button
                variant="outline"
                disabled={opening}
                focusableWhenDisabled
                onClick={() => {
                  onPortal("paymentMethod");
                }}
              >
                {t("current.updatePaymentMethod")}
              </Button>
            ) : null}
          </div>
          <p className="text-muted-foreground text-xs">
            {t("current.manageHint")}
          </p>
        </div>
      ) : null}
    </section>
  );
};

// Adding a payment method, on the free tier only, behind the unticked box.
const AddPaymentMethod = ({
  canManage,
  card,
  consented,
  onConsent,
  onOrder,
  opening,
  termsUrl,
}: Pick<
  BillingStandingViewProps,
  "canManage" | "consented" | "onConsent" | "onOrder" | "opening" | "termsUrl"
> & { readonly card: RateCard }) => {
  const t = useTranslations("Billing");
  const id = useId();

  return (
    <section className="flex flex-col gap-3" aria-labelledby="billing-payment">
      <h2 id="billing-payment" className="text-xl font-semibold tracking-tight">
        {t("payment.title")}
      </h2>
      <p className="text-muted-foreground text-sm">
        {t("payment.description", {
          ceiling: card.unverifiedCeiling,
          free: freeAccountsOf(card),
        })}
      </p>
      {canManage ? (
        <>
          <div className="flex items-start gap-3">
            <Checkbox
              id={id}
              checked={consented}
              onCheckedChange={(checked) => {
                onConsent(checked === true);
              }}
            />
            <Label htmlFor={id}>{t("consent.startNow")}</Label>
          </div>
          <p className="text-muted-foreground text-xs">
            {termsUrl === null ? (
              t("consent.terms")
            ) : (
              <a className="underline underline-offset-4" href={termsUrl}>
                {t("consent.termsLink")}
              </a>
            )}
          </p>
          <div className="flex flex-col items-start gap-2">
            <Button
              className="h-auto min-h-8.5 whitespace-normal"
              disabled={!consented || opening}
              focusableWhenDisabled
              onClick={onOrder}
            >
              <span className="py-1.5">
                {opening ? t("payment.ordering") : t("payment.order")}
              </span>
            </Button>
            {consented ? null : (
              <p className="text-muted-foreground text-xs">
                {t("payment.needed")}
              </p>
            )}
            <p className="text-muted-foreground text-xs">{t("payment.card")}</p>
          </div>
        </>
      ) : (
        <p className="text-muted-foreground text-sm">{t("payment.askAdmin")}</p>
      )}
    </section>
  );
};

// This month's meters, what each used and what it billed so far.
const Meters = ({
  meters,
}: {
  readonly meters: Readonly<Record<BilledMeter, MeterFacts>>;
}) => {
  const t = useTranslations("Billing.meters");
  const dollars = useMoney("usd");

  return (
    <section className="flex flex-col gap-3" aria-labelledby="billing-meters">
      <div className="flex flex-col gap-1">
        <h2
          id="billing-meters"
          className="text-xl font-semibold tracking-tight"
        >
          {t("title")}
        </h2>
        <p className="text-muted-foreground text-sm">{t("description")}</p>
      </div>
      <div className="bg-card rounded-md border">
        <Table>
          <TableCaption>{t("caption")}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("meter")}</TableHead>
              <TableHead scope="col" className="text-right">
                {t("used")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("soFar")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {billedMeters.map((meter) => (
              <TableRow key={meter}>
                <TableHead scope="row">{t(`names.${meter}`)}</TableHead>
                <TableCell variant="numeric">
                  {t("usedOpen", { used: meters[meter].used })}
                </TableCell>
                <TableCell variant="numeric">
                  {dollars(meters[meter].charge)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
};

// The account ladder of the rate card, with the day rule and the notes.
const Ladder = ({ card }: { readonly card: RateCard }) => {
  const t = useTranslations("Billing.ladder");
  const dollars = useMoney("usd");

  return (
    <section className="flex flex-col gap-4" aria-labelledby="billing-ladder">
      <div className="flex flex-col gap-1">
        <h2
          id="billing-ladder"
          className="text-xl font-semibold tracking-tight"
        >
          {t("title")}
        </h2>
        <p className="text-muted-foreground text-sm">{t("description")}</p>
      </div>
      <div className="bg-card rounded-md border">
        <Table>
          <TableCaption>{t("caption")}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("accounts")}</TableHead>
              <TableHead scope="col" className="text-right">
                {t("price")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("priceIncluded", { rate: displayVatRate })}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ladderOf(card).map(({ from, monthly, to }) => (
              <TableRow key={from}>
                <TableHead scope="row">
                  {to === null ? t("from", { from }) : t("band", { from, to })}
                </TableHead>
                <TableCell variant="numeric">
                  {monthly.excluded === 0
                    ? t("free")
                    : dollars(monthly.excluded)}
                </TableCell>
                <TableCell variant="numeric">
                  {monthly.included === 0
                    ? t("free")
                    : dollars(monthly.included)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-sm">
        {t("dayRule", {
          after: card.daysPerMonth + 1,
          days: card.daysPerMonth,
        })}
      </p>
      <VatNote />
      <CurrencyNote />
    </section>
  );
};

/**
 * The billing page, as the billing model reads it: the plan and where it
 * stands, with the billing portal for those who manage it; adding a
 * payment method on the free tier, behind the order box; this month's
 * meters; and the rate card's ladder. Every price comes from the rate
 * card, in US dollars, excluding VAT with France's beside it.
 */
export const BillingStandingView = ({
  after,
  canManage,
  card = rateCard,
  checkedOut,
  consented,
  error,
  meters,
  month,
  onConsent,
  onOrder,
  onPortal,
  opening,
  standing,
  termsUrl,
}: BillingStandingViewProps) => {
  const t = useTranslations("Billing");

  return (
    <div className="flex flex-col gap-10">
      {checkedOut ? (
        <Alert>
          <AlertDescription>{t("checkout.done")}</AlertDescription>
        </Alert>
      ) : null}
      {error === null ? null : (
        <Alert variant="destructive" role="alert">
          {error === "off" ? (
            <>
              <AlertTitle>{t("off.title")}</AlertTitle>
              <AlertDescription>{t("off.description")}</AlertDescription>
            </>
          ) : (
            <AlertDescription>{t(`errors.${error}`)}</AlertDescription>
          )}
        </Alert>
      )}
      <CurrentPlan
        canManage={canManage}
        card={card}
        opening={opening}
        standing={standing}
        onPortal={onPortal}
      />
      {standing.plan === "free" ? (
        <AddPaymentMethod
          canManage={canManage}
          card={card}
          consented={consented}
          opening={opening}
          termsUrl={termsUrl}
          onConsent={onConsent}
          onOrder={onOrder}
        />
      ) : null}
      {month}
      {meters === null ? null : <Meters meters={meters} />}
      <Ladder card={card} />
      {after}
    </div>
  );
};
