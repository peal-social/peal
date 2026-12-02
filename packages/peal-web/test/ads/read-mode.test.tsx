import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { NextIntlClientProvider } from "next-intl";
import { AccountListed } from "peal-domain-ads/AdAccount/Accounts.query";
import type { NetworkOffer } from "peal-domain-ads/AdAccount/Networks.query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { adAccountOf } from "#ads/shapes.ts";
import { AdAccountView, spendingShownOf } from "#components/ads/ads-views.tsx";
import { loadMessages } from "#i18n/messages.ts";

import { at, euroAccount, googleAccount } from "./fixtures.ts";

// An ad account on a server that reads ads only (`PEAL_ADS=read`): its
// network takes boosts, but nothing spends here. Synthetic ids only.

const render = async (locale: "en" | "fr", view: ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      {view}
    </NextIntlClientProvider>
  ).replaceAll("&#x27;", "'");

const metaRow = Schema.decodeUnknownSync(AccountListed)({
  adAccountId: "meta:1001@ws_synthetic",
  amountSpent: null,
  connected: true,
  connectionId: "connection-synthetic",
  currency: "EUR",
  name: "Synthetic Bakery Ads",
  networkAccountId: "meta:1001",
  readAt: null,
  spendCap: null,
  status: "active",
  timeZone: "Europe/Paris",
  workspaceId: "ws_synthetic",
});

const offers = (mode: NetworkOffer["mode"]): readonly NetworkOffer[] => [
  { mode, network: "meta", spends: true },
  { mode: "read", network: "google", spends: false },
];

const now = at("2026-11-20T09:00:00Z");

const readOnlyMeta = {
  ...euroAccount,
  boosts: false,
  committedThisMonth: null,
  monthlyCeiling: null,
  serverReadsOnly: true,
  spendingEnabled: false,
};

describe(adAccountOf, () => {
  it("takes boosts on a Meta account only where this server spends on Meta", () => {
    const spending = adAccountOf(
      metaRow,
      null,
      offers("spend"),
      "ws_synthetic",
      now
    );

    const reading = adAccountOf(
      metaRow,
      null,
      offers("read"),
      "ws_synthetic",
      now
    );

    expect([spending.boosts, spending.serverReadsOnly]).toStrictEqual([
      true,
      false,
    ]);
    expect([reading.boosts, reading.serverReadsOnly]).toStrictEqual([
      false,
      true,
    ]);
  });
});

describe(spendingShownOf, () => {
  it("shows the read-only notice, never the spending form, on a server that reads only", () => {
    expect(spendingShownOf(readOnlyMeta, true)).toBe("serverReadsOnly");
    expect(spendingShownOf(readOnlyMeta, false)).toBe("serverReadsOnly");
  });

  it("shows the form to owners and a note to others where the server spends", () => {
    expect(spendingShownOf(euroAccount, true)).toBe("form");
    expect(spendingShownOf(euroAccount, false)).toBe("ownersOnly");
  });

  it("shows nothing for a network that never spends", () => {
    expect(spendingShownOf(googleAccount, true)).toBeNull();
  });
});

describe(AdAccountView, () => {
  it("says a Meta account never spends on a server that reads only, in both languages", async () => {
    const view = (
      <ul>
        <AdAccountView account={readOnlyMeta} />
      </ul>
    );

    await expect(render("en", view)).resolves.toMatch(
      /Spending through Peal<\/dt><dd[^>]*>Never: this server only reads ad accounts/u
    );
    await expect(render("fr", view)).resolves.toContain(
      "Jamais : ce serveur ne fait que lire les comptes publicitaires"
    );
  });
});
