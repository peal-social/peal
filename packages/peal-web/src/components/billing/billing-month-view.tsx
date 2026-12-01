"use client";

import { useFormatter, useTranslations } from "next-intl";
import { displayVatRate } from "peal-contract/billing-plans";
import {
  accountsCharge,
  freeAccountsOf,
  rateCard,
  withDisplayVat,
} from "peal-contract/rate-card";
import type { RateCard } from "peal-contract/rate-card";
import type { Standing } from "peal-domain-billing/Customer/Entitlements";
import type { SpendGroup } from "peal-domain-billing/Meter";
import type { Plan } from "peal-domain-billing/Plan";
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
import { useId, useState } from "react";

import { nextAccountOf } from "#billing/ladder.ts";
import type { PastMonth } from "#billing/payments.ts";
import { useMoney } from "#billing/size.ts";

// What the billing page shows beside the plan and this month's meters:
// the pool's social accounts this month, the spend caps, X's rates passed
// on, and the months before. Each view takes its figures as props, every
// price from the rate card.

/** The pool this month, as the billing model counts it. */
export interface MonthFacts {
  readonly plan: Plan;
  readonly standing: Standing;
  readonly freeTier: boolean;
  /** The social accounts connected across the workspaces it pays for. */
  readonly connected: number;
  /** The workspaces it pays for, itself included. */
  readonly workspaces: number;
  /** The account-days the month's daily peaks made so far; null while read. */
  readonly accountDays: number | null;
}

const Section = ({
  children,
  id,
  title,
}: {
  readonly children: React.ReactNode;
  readonly id: string;
  readonly title: string;
}) => (
  <section className="flex flex-col gap-3" aria-labelledby={id}>
    <h2 id={id} className="text-xl font-semibold tracking-tight">
      {title}
    </h2>
    {children}
  </section>
);

/**
 * The pool's social accounts this month, for the members of the paying
 * workspace: how many are connected across its workspaces, the
 * account-days counted, what they cost by the ladder, and what one more
 * costs. A legacy plan, priced by tiers, shows the count alone.
 */
export const ThisMonthView = ({
  card = rateCard,
  facts,
}: {
  readonly facts: MonthFacts;
  readonly card?: RateCard;
}) => {
  const t = useTranslations("Billing.month");
  const dollars = useMoney("usd");
  const free = freeAccountsOf(card);

  const pooled =
    facts.workspaces > 1
      ? t("pooledPool", {
          pooled: facts.connected,
          workspaces: facts.workspaces,
        })
      : t("pooledHere", { pooled: facts.connected });

  if (facts.standing === "legacy") {
    return (
      <Section id="billing-month" title={t("title")}>
        <p className="text-sm">{pooled}</p>
      </Section>
    );
  }

  const next = nextAccountOf(facts.connected, card);

  const cents =
    facts.accountDays === null
      ? null
      : accountsCharge(facts.accountDays, "usd", card);

  const nothingFree = facts.plan === "free" && !facts.freeTier;

  const nextLine = () => {
    if (next.price.excluded > 0) {
      return t("nextAccount", {
        included: dollars(next.price.included),
        position: next.position,
        price: dollars(next.price.excluded),
        rate: displayVatRate,
      });
    }

    return nothingFree
      ? null
      : t("nextAccountFree", { free, position: next.position });
  };

  const nextText = nextLine();

  return (
    <Section id="billing-month" title={t("title")}>
      <p className="text-sm">{pooled}</p>
      {facts.accountDays === null || cents === null ? null : (
        <>
          <p className="text-2xl font-semibold tabular-nums">
            {t("accountDays", { days: facts.accountDays })}
          </p>
          <p className="text-sm tabular-nums">
            {t(
              facts.plan === "payAsYouGo" ? "estimatePaying" : "estimateFree",
              {
                estimate: dollars(cents),
                included: dollars(withDisplayVat(cents)),
                rate: displayVatRate,
              }
            )}
          </p>
        </>
      )}
      {nextText === null ? null : (
        <p className="text-muted-foreground text-sm tabular-nums">{nextText}</p>
      )}
    </Section>
  );
};

/**
 * A workspace another pays for: its members read that it is pooled with
 * the paying workspace, never that workspace's money.
 */
export const BilledElsewhereView = () => {
  const t = useTranslations("Billing.month");

  return (
    <Section id="billing-elsewhere" title={t("title")}>
      <p className="text-sm">{t("billedBy")}</p>
      <p className="text-muted-foreground text-sm">{t("elsewhere")}</p>
    </Section>
  );
};

/** A spend cap's figures: the one set, else the rate card's. */
export interface SpendCapFacts {
  readonly group: SpendGroup;
  /** In cents, excluding VAT. */
  readonly cents: number;
}

/** The spend caps the rate card offers, each the customer's own or the card's. */
export const spendCapsOf = (
  set: { readonly assistant: number | null; readonly x: number | null },
  card: RateCard = rateCard
): readonly SpendCapFacts[] => {
  const assistant = set.assistant ?? card.meters.assistantRequests.ceiling;
  const x = set.x ?? card.x.defaultCeiling;

  return [
    ...(assistant === null
      ? []
      : [{ cents: assistant, group: "assistant" as const }]),
    { cents: x, group: "x" as const },
  ];
};

/** Dollars typed in a cap's field as cents; null for anything else. */
export const centsOfDollars = (typed: string): number | null => {
  const trimmed = typed.trim();

  if (!/^\d+(?:\.\d{1,2})?$/u.test(trimmed)) {
    return null;
  }

  return Math.round(Number(trimmed) * 100);
};

const CapForm = ({
  cap,
  canManage,
  onSave,
}: {
  readonly cap: SpendCapFacts;
  readonly canManage: boolean;
  readonly onSave: (group: SpendGroup, cents: number) => Promise<boolean>;
}) => {
  const t = useTranslations("Billing.meters");
  const dollars = useMoney("usd");
  const id = useId();
  const [typed, setTyped] = useState((cap.cents / 100).toFixed(2));
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const cents = centsOfDollars(typed);

  const save = async (value: number) => {
    setSaving(true);
    const saved = await onSave(cap.group, value);

    setFailed(!saved);
    setSaving(false);
  };

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();

        if (cents === null) {
          return;
        }

        void save(cents);
      }}
    >
      <Label htmlFor={id}>{t(`ceiling.${cap.group}`)}</Label>
      <p className="text-muted-foreground text-sm">
        {t("ceiling.now", {
          ceiling: dollars(cap.cents),
          included: dollars(withDisplayVat(cap.cents)),
          rate: displayVatRate,
        })}
      </p>
      {canManage ? (
        <div className="flex items-center gap-2">
          <Input
            id={id}
            className="w-32"
            inputMode="decimal"
            value={typed}
            aria-invalid={cents === null}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
          />
          <Button
            type="submit"
            variant="outline"
            disabled={cents === null || saving}
            focusableWhenDisabled
          >
            {t("ceiling.save")}
          </Button>
        </div>
      ) : null}
      {failed ? (
        <p className="text-destructive text-sm" aria-live="assertive">
          {t("ceiling.failed")}
        </p>
      ) : null}
    </form>
  );
};

/** The spend caps of the paying workspace, set by those who manage its billing. */
export const SpendCapsView = ({
  canManage,
  caps,
  onSave,
}: {
  readonly caps: readonly SpendCapFacts[];
  readonly canManage: boolean;
  readonly onSave: (group: SpendGroup, cents: number) => Promise<boolean>;
}) => {
  const t = useTranslations("Billing.caps");

  return (
    <Section id="billing-caps" title={t("title")}>
      <p className="text-muted-foreground text-sm">{t("description")}</p>
      {caps.map((cap) => (
        <CapForm
          key={cap.group}
          cap={cap}
          canManage={canManage}
          onSave={onSave}
        />
      ))}
    </Section>
  );
};

// X's rates passed on, in the rate card's thousandths of a dollar.
const xItems = [
  "postCreate",
  "postCreateWithUrl",
  "postRead",
  "userRead",
] as const;

/** X's API, passed on at X's published rates with nothing added. */
export const XRatesView = ({
  card = rateCard,
}: {
  readonly card?: RateCard;
}) => {
  const t = useTranslations("Billing.meters.xPassThrough");
  const format = useFormatter();

  const price = (thousandths: number) =>
    format.number(thousandths / 1000, {
      currency: "USD",
      maximumFractionDigits: 3,
      style: "currency",
    });

  return (
    <Section id="billing-x" title={t("title")}>
      <p className="text-muted-foreground text-sm">{t("description")}</p>
      <div className="bg-card rounded-md border">
        <Table>
          <TableCaption>{t("caption")}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("item")}</TableHead>
              <TableHead scope="col" className="text-right">
                {t("rate")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("rateIncluded", { rate: displayVatRate })}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {xItems.map((item) => (
              <TableRow key={item}>
                <TableHead scope="row">{t(`names.${item}`)}</TableHead>
                <TableCell variant="numeric">
                  {price(card.x.rates[item])}
                </TableCell>
                <TableCell variant="numeric">
                  {price(withDisplayVat(card.x.rates[item]))}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-muted-foreground text-xs">
        {t("readOn", { day: card.x.ratesReadOn })}
      </p>
    </Section>
  );
};

/** The months before this one: their account-days and what their meters billed. */
export const MonthsView = ({
  months,
}: {
  readonly months: readonly PastMonth[];
}) => {
  const t = useTranslations("Billing.months");
  const dollars = useMoney("usd");
  const format = useFormatter();

  const named = (month: string) =>
    format.dateTime(new Date(`${month}-01T00:00:00Z`), {
      month: "long",
      timeZone: "UTC",
      year: "numeric",
    });

  const counted = months.filter(
    ({ accountDays, charge }) => accountDays > 0 || charge > 0
  );

  return (
    <Section id="billing-months" title={t("title")}>
      <p className="text-muted-foreground text-sm">{t("description")}</p>
      {counted.length === 0 ? (
        <p className="text-sm">{t("nothing")}</p>
      ) : (
        <div className="bg-card rounded-md border">
          <Table>
            <TableCaption>{t("caption")}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t("month")}</TableHead>
                <TableHead scope="col" className="text-right">
                  {t("accountDays")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("meters")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {counted.map(({ accountDays, charge, month }) => (
                <TableRow key={month}>
                  <TableHead scope="row">{named(month)}</TableHead>
                  <TableCell variant="numeric">
                    {format.number(accountDays)}
                  </TableCell>
                  <TableCell variant="numeric">{dollars(charge)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
};
