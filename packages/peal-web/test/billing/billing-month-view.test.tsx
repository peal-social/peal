import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { NextIntlClientProvider } from "next-intl";
import { accountsCharge, rateCard } from "peal-contract/rate-card";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { pastMonthsOf, payerOf } from "#billing/payments.ts";
import {
  BilledElsewhereView,
  centsOfDollars,
  MonthsView,
  SpendCapsView,
  spendCapsOf,
  ThisMonthView,
  XRatesView,
} from "#components/billing/billing-month-view.tsx";
import type { MonthFacts } from "#components/billing/billing-month-view.tsx";
import { loadMessages } from "#i18n/messages.ts";

const render = async (locale: "en" | "fr", node: ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      {node}
    </NextIntlClientProvider>
  );

const paying: MonthFacts = {
  accountDays: 90,
  connected: 3,
  freeTier: true,
  plan: "payAsYouGo",
  standing: "payAsYouGo",
  workspaces: 1,
};

// Every save lands: the views only report what they were told.
const saved = async () => {
  await Promise.resolve();

  return true;
};

describe("the pool's month", () => {
  it("counts the accounts and the account-days, and prices them by the ladder", async () => {
    const html = await render("en", <ThisMonthView facts={paying} />);
    const cents = accountsCharge(90, "usd", rateCard);

    expect(html).toContain("3 accounts connected");
    expect(html).toContain("90 account-days so far");
    expect(html).toContain(`$${(cents / 100).toFixed(2)}`);
    expect(html).toContain("So far this month");
  });

  it("names the workspaces the account pays for when it pays for several", async () => {
    const html = await render(
      "fr",
      <ThisMonthView facts={{ ...paying, workspaces: 3 }} />
    );

    expect(html).toContain("sur les 3 espaces de travail");
  });

  it("says what the month would cost on the free tier, and nothing of account-days while they are read", async () => {
    const free = await render(
      "en",
      <ThisMonthView facts={{ ...paying, plan: "free", standing: "free" }} />
    );

    const reading = await render(
      "en",
      <ThisMonthView facts={{ ...paying, accountDays: null }} />
    );

    expect(free).toContain(
      "With a payment method, the month so far would cost"
    );
    expect(reading).not.toContain("account-days so far");
  });

  it("shows a legacy plan's count alone, with no price by the day", async () => {
    const html = await render(
      "en",
      <ThisMonthView facts={{ ...paying, plan: "pro", standing: "legacy" }} />
    );

    expect(html).toContain("3 accounts connected");
    expect(html).not.toContain("account-days");
  });

  it("tells a workspace another pays for only that it does", async () => {
    const html = await render("en", <BilledElsewhereView />);

    expect(html).toContain("Another workspace pays for this one");
    expect(html).not.toContain("$");
  });

  it("takes the workspace itself as its payer until billing names another", () => {
    expect(payerOf("ws-a", null)).toBe("ws-a");
    expect(payerOf("ws-a", "ws-b")).toBe("ws-b");
  });
});

describe("spend caps", () => {
  it("offers the customer's own caps, else the rate card's", () => {
    expect(spendCapsOf({ assistant: null, x: 1500 })).toContainEqual({
      cents: 1500,
      group: "x",
    });
    expect(
      spendCapsOf({ assistant: null, x: null }).find(
        ({ group }) => group === "x"
      )
    ).toStrictEqual({ cents: rateCard.x.defaultCeiling, group: "x" });
  });

  it("reads dollars typed as cents, and nothing else", () => {
    expect(centsOfDollars("12.5")).toBe(1250);
    expect(centsOfDollars(" 3 ")).toBe(300);
    expect(centsOfDollars("1.234")).toBeNull();
    expect(centsOfDollars("-1")).toBeNull();
    expect(centsOfDollars("ten")).toBeNull();
  });

  it("lets only those who manage billing change a cap", async () => {
    const caps = spendCapsOf({ assistant: null, x: 2500 });

    const managing = await render(
      "en",
      <SpendCapsView canManage caps={caps} onSave={saved} />
    );

    const reading = await render(
      "en",
      <SpendCapsView canManage={false} caps={caps} onSave={saved} />
    );

    expect(managing).toContain("Save the ceiling");
    expect(reading).not.toContain("Save the ceiling");
    expect(reading).toContain("$25.00");
  });
});

describe("X's rates and the months before", () => {
  it("lists X's rates from the rate card, with the day they were read", async () => {
    const html = await render("en", <XRatesView />);

    expect(html).toContain("A post sent with a link");
    expect(html).toContain(rateCard.x.ratesReadOn);
  });

  it("lists the months that counted anything, newest first, and says when none did", async () => {
    const html = await render(
      "en",
      <MonthsView
        months={[
          { accountDays: 60, charge: 125, month: "2026-11" },
          { accountDays: 0, charge: 0, month: "2026-10" },
        ]}
      />
    );

    const none = await render(
      "fr",
      <MonthsView months={[{ accountDays: 0, charge: 0, month: "2026-10" }]} />
    );

    expect(html).toContain("November 2026");
    expect(html).not.toContain("October 2026");
    expect(html).toContain("$1.25");
    expect(none).toContain("Rien n’a été compté");
  });

  it("goes back six months from the one now falls in", () => {
    expect(
      pastMonthsOf(DateTime.makeUnsafe("2026-03-15T00:00:00Z"))
    ).toStrictEqual([
      "2026-02",
      "2026-01",
      "2025-12",
      "2025-11",
      "2025-10",
      "2025-09",
    ]);
  });
});
