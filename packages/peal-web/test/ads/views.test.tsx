import { describe, expect, it } from "@effect/vitest";
import { Option, Schema } from "effect";
import { constVoid } from "effect/Function";
import { NextIntlClientProvider } from "next-intl";
import { BoostTotals } from "peal-domain-ads/Reads/PostInsights.query";
import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { checkBoost, emptyBoostDraft } from "#ads/boost-draft.ts";
import type { BoostDraft } from "#ads/boost-draft.ts";
import type { Boost } from "#ads/shapes.ts";
import { toggledAccounts } from "#components/ads/ad-sign-in-view.tsx";
import {
  AdAccountView,
  CampaignsTableView,
  InsightDaysTableView,
  SpendingFormView,
} from "#components/ads/ads-views.tsx";
import {
  BoostFormView,
  BoostSummaryView,
} from "#components/ads/boost-views.tsx";
import { controlsOf, PaidSectionView } from "#components/ads/paid-views.tsx";
import { loadMessages } from "#i18n/messages.ts";

import { at, euroAccount, googleAccount, yenAccount } from "./fixtures.ts";

const render = async (locale: "en" | "fr", view: ReactNode) => {
  const html = renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      {view}
    </NextIntlClientProvider>
  );

  // Formats put narrow and non-breaking spaces in amounts and dates.
  return html.replaceAll(/[\u202F\u00A0]/gu, " ").replaceAll("&#x27;", "'");
};

const postId = "00000000-0000-7000-8000-000000000001";

const targetId = "00000000-0000-7000-8000-0000000000d1";

const ready: BoostDraft = {
  ...emptyBoostDraft,
  accountId: euroAccount.id,
  amount: "50",
  countries: "US, CA",
  declared: true,
  endDate: "2026-11-17",
};

const form = async (
  locale: "en" | "fr",
  props: Partial<ComponentProps<typeof BoostFormView>> = {}
) =>
  await render(
    locale,
    <BoostFormView
      accounts={[euroAccount]}
      adsLink={<button type="button">Open the ads page</button>}
      draft={ready}
      error={null}
      idPrefix="t"
      pending={false}
      problems={[]}
      onChange={constVoid}
      onReview={constVoid}
      {...props}
    />
  );

describe(BoostFormView, () => {
  it("sends the member to the ads page when no account may spend", async () => {
    const html = await form("en", { accounts: [] });

    expect(html).toContain(
      "No ad account may spend through Peal yet. An owner of the workspace must allow an ad account to spend, with a monthly ceiling."
    );
    expect(html).toContain('<button type="button">Open the ads page</button>');
    expect(html).not.toContain("<form");
  });

  it("keeps the review closed until the declaration is ticked, and says why", async () => {
    const undeclared = await form("en", {
      draft: { ...ready, declared: false },
    });

    const declared = await form("en");

    expect(undeclared).toMatch(/<button[^>]*aria-disabled="true"[^>]*>Review/u);
    expect(undeclared).toContain(
      "I declare that this ad is not about housing, employment, financial products or services, or social issues, elections or politics."
    );
    expect(undeclared).toContain(
      "Peal does not boost ads about any of those: without this declaration, nothing is sent."
    );
    expect(declared).not.toMatch(
      /<button[^>]*aria-disabled="true"[^>]*>Review/u
    );
  });

  it("asks who benefits and who pays only for an audience in the European Union", async () => {
    const outside = await form("en");
    const inside = await form("en", { draft: { ...ready, countries: "FR" } });

    expect(outside).not.toContain("Who benefits from the ad");
    expect(inside).toContain("Who benefits from the ad");
    expect(inside).toContain("Who pays for the ad");
    expect(inside).toContain(
      "Required for an audience in the European Union, where the ad says both."
    );
  });

  it("says what is wrong under each field at fault", async () => {
    const html = await form("en", {
      draft: { ...ready, amount: "", countries: "FR", endDate: "" },
      problems: ["amount", "end", "beneficiary", "payer"],
    });

    expect(html).toContain("Enter a budget above zero, such as 50 or 50.00.");
    expect(html).toContain("Choose the last day.");
    expect(html).toContain("Say who benefits from the ad.");
    expect(html).toContain("Say who pays for the ad.");
    expect(html.match(/aria-invalid="true"/gu)).toHaveLength(4);
  });

  it("explains a refusal of the server, with its amounts as money", async () => {
    const html = await form("en", {
      error: {
        ceiling: 50_000,
        committed: 48_000,
        currency: "EUR",
        key: "ceilingExceeded",
        requested: 5000,
      },
    });

    expect(html).toContain(
      "This boost would commit €50.00, and this ad account’s other boosts already commit €480.00 of its monthly ceiling of €500.00. Nothing was reserved or sent."
    );
    expect(html).toContain("Peal never raises it on its own.");
  });

  it("says why the workspace may boost no more this month, and when it may again", async () => {
    const resetsAt = new Date("2026-12-01T00:00:00Z");

    const english = await form("en", {
      error: { key: "limitReached", reason: "paymentMethodRequired", resetsAt },
    });

    const french = await form("fr", {
      error: { key: "limitReached", reason: "other", resetsAt },
    });

    expect(english).toContain(
      "This workspace’s plan includes no more boosts this month. Add a payment method on the billing page for Peal to boost more. Nothing was reserved or sent. Boosts open again on December 1, 2026."
    );
    expect(french).toContain(
      "Cet espace de travail ne peut plus faire de mise en avant ce mois-ci. Rien n’a été réservé ni envoyé. Les mises en avant reprennent le 1 décembre 2026."
    );
  });

  it("lists every rule a boost breaks", async () => {
    const html = await form("en", {
      error: {
        key: "boostInvalid",
        violations: ["runTooLong", "startsTooFarAhead"],
      },
    });

    expect(html).toContain("The run is longer than 90 days.");
    expect(html).toContain("The run starts more than 30 days ahead.");
  });

  it("is written in French", async () => {
    const html = await form("fr", { draft: { ...ready, declared: false } });

    expect(html).toContain(
      "Je déclare que cette publicité ne porte ni sur le logement, ni sur l’emploi, ni sur des produits ou services financiers, ni sur des enjeux sociaux, des élections ou la politique."
    );
    expect(html).toContain("Dernier jour");
  });
});

const boostOf = (draft: BoostDraft, account = euroAccount) =>
  Option.getOrThrow(
    checkBoost(draft, {
      account,
      boostId: "bst_synthetic",
      postId,
      targetId,
      today: { day: 10, month: 11, year: 2026 },
    }).boost
  );

const totalQuote: ComponentProps<typeof BoostSummaryView>["quote"] = {
  capRoom: 88_000,
  ceiling: 50_000,
  commitment: 5000,
  committed: 12_000,
  currency: "EUR",
  days: 8,
  endsAt: at("2026-11-17T22:59:00Z"),
  minorUnitDigits: 2,
  startsAt: at("2026-11-10T09:30:00Z"),
};

const summary = async (
  locale: "en" | "fr",
  props: Partial<ComponentProps<typeof BoostSummaryView>> = {}
) =>
  await render(
    locale,
    <BoostSummaryView
      account={euroAccount}
      boost={boostOf(ready)}
      channel="Facebook (Synthetic Bakery)"
      error={null}
      pending={false}
      postText="Fresh bread every morning."
      quote={totalQuote}
      onBack={constVoid}
      onConfirm={constVoid}
      {...props}
    />
  );

describe(BoostSummaryView, () => {
  it("says what a total budget is, and names the amount and the end on the button", async () => {
    const html = await summary("en");

    expect(html).toContain("Fresh bread every morning.");
    expect(html).toContain("Facebook (Synthetic Bakery)");
    expect(html).toContain(
      "People aged 18 and over, in United States and Canada"
    );
    expect(html).toContain("€50.00 for the whole run");
    expect(html).toMatch(/<button[^>]*>Spend up to €50.00 until Nov 17</u);
  });

  it("writes the run in the account’s time zone, and the room it has", async () => {
    const html = await summary("en");

    expect(html).toContain(
      "From Nov 10, 2026, 10:30 AM to Nov 17, 2026, 11:59 PM: 8 calendar days of the ad account’s time zone (Europe/Paris)"
    );
    expect(html).toContain("A budget for the whole run is never passed.");
    expect(html).toMatch(/Monthly ceiling an owner set<\/dt><dd[^>]*>€500.00/u);
    expect(html).toMatch(
      /Already committed by this ad account’s other boosts<\/dt><dd[^>]*>€120.00/u
    );
    expect(html).toContain(
      "The ad network charges this ad account’s payment method directly. Peal never handles the money."
    );
  });

  it("explains the most a daily budget can cost, which the button names", async () => {
    const html = await summary("en", {
      boost: boostOf({ ...ready, amount: "10", kind: "daily" }),
      quote: { ...totalQuote, capRoom: null, commitment: 12_250 },
    });

    expect(html).toContain("€10.00 a day");
    expect(html).toContain(
      "A daily budget counts for each of the 8 calendar days the run touches, with 75% more, which the ad network may spend above a daily budget on any day, and never more than 7 times it in a week, Sunday to Saturday."
    );
    expect(html).toMatch(/<button[^>]*>Spend up to €122.50 until Nov 17</u);
    expect(html).not.toContain(
      "Room left under the ad account’s own spend cap"
    );
  });

  it("shows who benefits and who pays for an audience in the European Union", async () => {
    const html = await summary("en", {
      boost: boostOf({
        ...ready,
        ageMax: "44",
        beneficiary: "Synthetic Bakery",
        countries: "FR",
        payer: "Synthetic SARL",
      }),
    });

    expect(html).toContain("People aged 18 to 44, in France");
    expect(html).toMatch(
      /Who benefits from the ad<\/dt><dd[^>]*>Synthetic Bakery/u
    );
    expect(html).toMatch(/Who pays for the ad<\/dt><dd[^>]*>Synthetic SARL/u);
  });

  it("shows a refusal above the summary, and waits while it is sent", async () => {
    const refused = await summary("en", {
      error: { key: "spendingNotEnabled" },
    });

    const sending = await summary("en", { pending: true });

    expect(refused).toContain(
      "No owner has allowed this ad account to spend through Peal."
    );
    expect(sending).toMatch(/<button[^>]*aria-disabled="true"[^>]*>Sending…/u);
    expect(sending).not.toContain("Spend up to");
  });

  it("is written in French, with a currency without a minor unit", async () => {
    const html = await summary("fr", {
      account: yenAccount,
      boost: boostOf(
        { ...ready, accountId: yenAccount.id, amount: "5000" },
        yenAccount
      ),
      quote: {
        ...totalQuote,
        commitment: 5000,
        currency: "JPY",
        minorUnitDigits: 0,
      },
    });

    expect(html).toMatch(
      /<button[^>]*>Dépenser jusqu’à 5 000 JPY jusqu’au 18 nov\./u
    );
    expect(html).toContain("Vérifiez avant de dépenser");
  });
});

describe(AdAccountView, () => {
  it("shows an account that may spend: its ceiling and what is committed", async () => {
    const html = await render(
      "en",
      <ul>
        <AdAccountView account={euroAccount} />
      </ul>
    );

    expect(html).toContain("Synthetic Bakery Ads");
    expect(html).toContain("On, up to €500.00 each calendar month");
    expect(html).toMatch(/Committed this month<\/dt><dd[^>]*>€120.00/u);
  });

  it("says when an account does not spend, and its network's status", async () => {
    const html = await render(
      "en",
      <ul>
        <AdAccountView account={yenAccount} />
      </ul>
    );

    expect(html).toMatch(/Spending through Peal<\/dt><dd[^>]*>Off/u);
    expect(html).toContain("Payment failed");
    expect(html).not.toContain("Committed this month");
  });

  it("shows a Google Ads account read only", async () => {
    const html = await render(
      "en",
      <ul>
        <AdAccountView account={googleAccount} />
      </ul>
    );

    expect(html).toContain("Google Ads");
    expect(html).toMatch(
      /Spending through Peal<\/dt><dd[^>]*>Never: Peal only reads Google Ads accounts/u
    );
  });
});

const range = { since: "2026-11-01", until: "2026-11-30" };

describe(CampaignsTableView, () => {
  it("lists each campaign by its name and status, with what it did over the range", async () => {
    const html = await render(
      "en",
      <CampaignsTableView
        account={googleAccount}
        campaigns={[
          { campaignId: "901", name: "Winter search", status: "active" },
          { campaignId: "902", name: "Autumn search", status: "completed" },
        ]}
        range={range}
        totals={
          new Map([
            [
              "901",
              {
                campaignId: "901",
                clicks: 12,
                impressions: 340,
                name: "Winter search",
                results: null,
                spend: 0,
                status: "active",
              },
            ],
          ])
        }
      />
    );

    expect(html).toContain(
      "Campaigns of Synthetic Search Ads, with what each did from 2026-11-01 to 2026-11-30"
    );
    expect(html).toContain("Winter search");
    expect(html).toContain("Active");
    expect(html).toContain("Completed");
    expect(html).toMatch(/340.*Not reported/u);
  });

  it("says when the account has none, in French too", async () => {
    await expect(
      render(
        "en",
        <CampaignsTableView
          account={euroAccount}
          campaigns={[]}
          range={range}
          totals={new Map()}
        />
      )
    ).resolves.toContain("This ad account has no campaign.");
    await expect(
      render(
        "fr",
        <CampaignsTableView
          account={euroAccount}
          campaigns={[{ campaignId: "1", name: "Été", status: "other" }]}
          range={range}
          totals={new Map()}
        />
      )
    ).resolves.toContain("Inconnu");
  });
});

describe(InsightDaysTableView, () => {
  it("writes each day's spend in the account's currency, and results not reported", async () => {
    const html = await render(
      "en",
      <InsightDaysTableView
        account={euroAccount}
        days={[
          {
            clicks: 4,
            day: "2026-11-02",
            impressions: 120,
            results: null,
            spend: 1250,
          },
        ]}
      />
    );

    expect(html).toContain("2026-11-02");
    expect(html).toContain("€12.50");
    expect(html).toContain("Not reported");
  });

  it("says when nothing was read", async () => {
    await expect(
      render("en", <InsightDaysTableView account={euroAccount} days={[]} />)
    ).resolves.toContain("Nothing was read for these days yet.");
  });
});

const spendingForm = async (
  locale: "en" | "fr",
  props: Partial<ComponentProps<typeof SpendingFormView>>
) =>
  await render(
    locale,
    <SpendingFormView
      account={{ ...euroAccount, monthlyCeiling: null, spendingEnabled: false }}
      ceiling="500"
      error={null}
      pending={false}
      onCeilingChange={constVoid}
      onSubmit={constVoid}
      onTurnOff={constVoid}
      {...props}
    />
  );

describe(SpendingFormView, () => {
  it("says what allowing means, with the amount, before the button", async () => {
    const html = await spendingForm("en", {});

    const notice = html.indexOf(
      "Boosts made through Peal may then spend up to €500.00 each calendar month from this ad account’s payment method. The ad network bills the ad account directly, and Peal never raises the ceiling on its own."
    );

    expect(notice).toBeGreaterThan(-1);
    expect(html.indexOf("Allow spending up to this ceiling")).toBeGreaterThan(
      notice
    );
    expect(html).not.toContain("Turn spending off");
  });

  it("keeps the button closed on anything but an amount above zero", async () => {
    const html = await spendingForm("en", { ceiling: "5o0" });

    expect(html).toMatch(
      /<button[^>]*aria-disabled="true"[^>]*>Allow spending up to this ceiling/u
    );
    expect(html).toContain("Enter an amount above zero, such as 50 or 50.00.");
    expect(html).toContain("up to the ceiling you enter each calendar month");
  });

  it("lets an owner change the ceiling or turn spending off once it is on", async () => {
    const html = await spendingForm("fr", { account: euroAccount });

    expect(html).toContain("Modifier le plafond");
    expect(html).toContain("Désactiver les dépenses");
    expect(html).toContain(
      "Les mises en avant créées via Peal pourront alors dépenser jusqu’à 500,00 € par mois civil sur le moyen de paiement de ce compte publicitaire."
    );
  });
});

const boost = (fields: Partial<Boost>): Boost => ({
  accountId: euroAccount.id,
  budget: { amount: 5000, kind: "total" },
  committed: 5000,
  currency: "EUR",
  endsAt: at("2026-11-17T22:59:00Z"),
  failureReason: null,
  id: "bst_synthetic_1",
  networkCode: null,
  state: "active",
  stopping: false,
  targetId,
  ...fields,
});

const paid = async (
  locale: "en" | "fr",
  props: Partial<ComponentProps<typeof PaidSectionView>>
) =>
  await render(
    locale,
    <PaidSectionView
      accounts={[euroAccount]}
      boosts={[]}
      organic={[]}
      renderActions={(shown) => (
        <span>actions:{controlsOf(shown).join(",")}</span>
      )}
      channelName={() => "Facebook (Synthetic Bakery)"}
      {...props}
    />
  );

describe(PaidSectionView, () => {
  it("shows a running boost: its budget, the most it can cost and its end", async () => {
    const html = await paid("en", { boosts: [boost({})] });

    expect(html).toContain("Boost on Facebook (Synthetic Bakery)");
    expect(html).toContain("Running");
    expect(html).toContain(
      "Budget of €50.00 for the whole run, on Synthetic Bakery Ads. It can cost €50.00 at most, and ends on Nov 17, 2026 at 10:59 PM."
    );
    expect(html).toContain("actions:stop");
  });

  it("warns that an unconfirmed boost may be spending, and offers to stop it", async () => {
    const html = await paid("en", {
      boosts: [boost({ state: "unconfirmed" })],
    });

    expect(html).toContain(
      "Peal told the ad network to run this boost and could not read back whether it does. It may be spending."
    );
    expect(html).toContain("actions:stop");
  });

  it("says a stop is on its way, and offers nothing more", async () => {
    const html = await paid("en", {
      boosts: [boost({ stopping: true })],
    });

    expect(html).toContain("Stopping: Peal asked the ad network to pause it");
    expect(html).toContain("actions:<");
  });

  it("says in words why a boost failed, in English and in French", async () => {
    const failed = {
      boosts: [
        boost({
          failureReason: "budgetTooLow",
          networkCode: "1885272",
          state: "failed",
        }),
      ],
    };

    const english = await paid("en", failed);

    expect(english).toContain(
      "It could not be made, and nothing was spent: the budget is under the ad network’s minimum. The ad network’s code: 1885272."
    );
    expect(english).toContain("actions:<");
    await expect(paid("fr", failed)).resolves.toContain(
      "Elle n’a pas pu être créée, et rien n’a été dépensé : le budget est inférieur au minimum du réseau publicitaire."
    );
  });

  it("puts organic counts beside the paid column, never added up", async () => {
    const html = await paid("en", {
      organic: [
        {
          impressions: null,
          likes: 40,
          readAt: at("2026-11-10T10:00:00Z"),
          replies: 3,
          reposts: 5,
          targetId,
        },
      ],
    });

    expect(html).toContain(
      "Paid numbers are part of what the platform counts on the post: the two columns overlap, and are never added up."
    );
    expect(html).toMatch(/Organic<\/h3>.*Likes<\/dt><dd[^>]*>40/u);
    expect(html).toMatch(
      /Impressions<\/dt><dd[^>]*>Not given by the platform/u
    );
    expect(html).toContain("No ad has promoted this post yet.");
  });

  it("shows what the post's ads did, by ad account, in its currency", async () => {
    const html = await paid("en", {
      paid: Schema.decodeUnknownSync(Schema.Array(BoostTotals))([
        {
          adAccountId: euroAccount.id,
          boostId: "boost-synthetic-1",
          campaignId: "c-1",
          clicks: 9,
          currency: "EUR",
          impressions: 800,
          results: 2,
          spend: 3000,
          status: "Active",
        },
        {
          adAccountId: euroAccount.id,
          boostId: "boost-synthetic-2",
          campaignId: null,
          clicks: 0,
          currency: "EUR",
          impressions: 0,
          results: null,
          spend: 0,
          status: "Requested",
        },
      ]),
    });

    expect(html).toContain("Synthetic Bakery Ads, 1 ad");
    expect(html).toContain("€30.00");
    expect(html).toMatch(/Results<\/dt><dd[^>]*>2/u);
  });

  it("says when there is nothing yet", async () => {
    const html = await paid("en", {});

    expect(html).toContain("This post has no boost.");
    expect(html).toContain("No organic count to show.");
  });
});

describe(controlsOf, () => {
  it("stops what is not over, and nothing while a stop is on its way", () => {
    expect(controlsOf({ state: "requested", stopping: false })).toStrictEqual([
      "stop",
    ]);
    expect(controlsOf({ state: "paused", stopping: false })).toStrictEqual([
      "stop",
    ]);
    expect(controlsOf({ state: "active", stopping: true })).toStrictEqual([]);
  });

  it("stops nothing that is over", () => {
    expect(controlsOf({ state: "ended", stopping: false })).toStrictEqual([]);
    expect(controlsOf({ state: "stopped", stopping: false })).toStrictEqual([]);
    expect(controlsOf({ state: "failed", stopping: false })).toStrictEqual([]);
  });
});

const offered = (networkAccountId: string, connectable = true) => ({
  connectable,
  currency: "EUR",
  name: networkAccountId,
  networkAccountId,
  status: "active" as const,
  timeZone: connectable ? "Europe/Paris" : null,
});

describe(toggledAccounts, () => {
  it("keeps the list's order, and never ticks an account Peal cannot connect", () => {
    const accounts = [
      offered("meta:1"),
      offered("meta:2", false),
      offered("meta:3"),
    ];

    expect(toggledAccounts(accounts, ["meta:3"], "meta:1", true)).toStrictEqual(
      ["meta:1", "meta:3"]
    );
    expect(toggledAccounts(accounts, ["meta:1"], "meta:2", true)).toStrictEqual(
      ["meta:1"]
    );
    expect(
      toggledAccounts(accounts, ["meta:1", "meta:3"], "meta:1", false)
    ).toStrictEqual(["meta:3"]);
  });
});
