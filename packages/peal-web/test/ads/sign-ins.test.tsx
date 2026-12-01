import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import { UserId } from "peal-domain-shared/User.id";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { signInsOf } from "#ads/shapes.ts";
import type { AdSignIn } from "#ads/shapes.ts";
import {
  AdAccountView,
  AdSignInsView,
  GoogleAdsDisclosureView,
} from "#components/ads/ads-views.tsx";
import { loadMessages } from "#i18n/messages.ts";

import { at, euroAccount } from "./fixtures.ts";

// The ads page's sign-ins, an account's spend cap at its network, and the
// Google Ads disclosure. Synthetic ids only.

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

  return html.replaceAll(/[  ]/gu, " ").replaceAll("&#x27;", "'");
};

const userId = UserId.make("user-synthetic");

describe(signInsOf, () => {
  it("lists the sign-ins newest first, each with what it allows on this server, and leaves out a network turned off", () => {
    const signIns = signInsOf(
      {
        "connection-google": {
          access: "working",
          network: "google",
          signedInAt: at("2026-11-02T09:00:00Z"),
          userId,
        },
        "connection-meta": {
          access: "reconnectNeeded",
          network: "meta",
          signedInAt: at("2026-11-20T09:00:00Z"),
          userId,
        },
      },
      [
        { mode: "spend", network: "meta", spends: true },
        { mode: "read", network: "google", spends: false },
      ]
    );

    expect(signIns.map(({ id, maySpend }) => [id, maySpend])).toStrictEqual([
      ["connection-meta", true],
      ["connection-google", false],
    ]);

    const metaRead = signInsOf(
      {
        "connection-meta": {
          access: "working",
          network: "meta",
          signedInAt: at("2026-11-20T09:00:00Z"),
          userId,
        },
      },
      [{ mode: "read", network: "meta", spends: true }]
    );

    expect(metaRead[0]?.maySpend).toBeFalsy();

    expect(
      signInsOf(
        {
          "connection-meta": {
            access: "working",
            network: "meta",
            signedInAt: at("2026-11-20T09:00:00Z"),
            userId,
          },
        },
        [{ mode: "off", network: "meta", spends: true }]
      )
    ).toStrictEqual([]);
  });
});

const working: AdSignIn = {
  access: "working",
  id: "connection-1",
  maySpend: true,
  network: "meta",
  signedInAt: at("2026-11-20T09:00:00Z"),
};

describe(AdSignInsView, () => {
  it("names each sign-in's network and day, and what it allows", async () => {
    const html = await render("en", <AdSignInsView signIns={[working]} />);

    expect(html).toContain("Meta, signed in on Nov 20, 2026");
    expect(html).toContain("Working");
    expect(html).toContain("It allows making and running ads.");
    expect(html).not.toContain("Reconnect needed:");
  });

  it("says when the network refused a sign-in, and that one reads only", async () => {
    const html = await render(
      "en",
      <AdSignInsView
        signIns={[
          {
            ...working,
            access: "reconnectNeeded",
            maySpend: false,
            network: "google",
          },
        ]}
      />
    );

    expect(html).toContain("Reconnect needed: the ad network refused");
    expect(html).toContain("It allows reading only.");
  });

  it("says when nobody signed in, in French too", async () => {
    await expect(
      render("en", <AdSignInsView signIns={[]} />)
    ).resolves.toContain(
      "Nobody has signed in to an ad network for this workspace yet."
    );
    await expect(
      render("fr", <AdSignInsView signIns={[]} />)
    ).resolves.not.toContain("Nobody");
  });
});

describe("an account's own spend cap", () => {
  it("shows the cap set at the network and what was spent against it, once read", async () => {
    const html = await render(
      "en",
      <ul>
        <AdAccountView
          account={{
            ...euroAccount,
            amountSpent: 12_345,
            spendCap: 500_000,
            syncedAt: at("2026-11-30T10:00:00Z"),
          }}
        />
      </ul>
    );

    expect(html).toMatch(/spend cap<\/dt><dd[^>]*>€5,000.00/u);
    expect(html).toMatch(/Spent against its own cap<\/dt><dd[^>]*>€123.45/u);
    expect(html).toContain("Nov 30, 2026");
    expect(html).toContain("Read every six hours");
  });

  it("says none is set at the network, and nothing before the first read", async () => {
    const read = await render(
      "en",
      <ul>
        <AdAccountView
          account={{ ...euroAccount, syncedAt: at("2026-11-30T10:00:00Z") }}
        />
      </ul>
    );

    expect(read).toContain("None set at the ad network");
    expect(read).not.toContain("Spent against its own cap");

    const never = await render(
      "en",
      <ul>
        <AdAccountView account={euroAccount} />
      </ul>
    );

    expect(never).not.toContain("spend cap");
    expect(never).toContain("Not synced yet");
  });
});

describe(GoogleAdsDisclosureView, () => {
  it("says what Peal reads, that it changes nothing, how often, and how to remove it, with the docs", async () => {
    const html = await render(
      "en",
      <GoogleAdsDisclosureView docsUrl="https://docs.example.test/guides/engage/ads#google" />
    );

    expect(html).toContain(
      "Peal reads, for each Google Ads account you choose"
    );
    expect(html).toContain("Peal never changes anything there");
    expect(html).toContain("every six hours");
    expect(html).toContain("revoke Peal's access in your Google account");
    expect(html).toContain(
      'href="https://docs.example.test/guides/engage/ads#google"'
    );
  });

  it("links no docs where the operator publishes none, and reads in French", async () => {
    const html = await render("fr", <GoogleAdsDisclosureView docsUrl={null} />);

    expect(html).toContain("Peal lit, pour chaque compte Google Ads");
    expect(html).not.toContain("<a ");
  });
});
