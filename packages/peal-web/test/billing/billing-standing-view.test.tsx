import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { paymentErrorOf } from "#billing/payments.ts";
import { BillingStandingView } from "#components/billing/billing-standing-view.tsx";
import { loadMessages } from "#i18n/messages.ts";

const free = {
  freeTier: true,
  paid: false,
  plan: "free" as const,
  standing: "free" as const,
};

const counted = { charge: 0, used: 0 };

const meters = {
  assistantImages: counted,
  assistantRequests: { charge: 1250, used: 340 },
  managedAds: counted,
  outboundMessages: counted,
  xApi: counted,
};

const nothing = () => {
  // The view only says what was chosen.
};

const render = async (
  locale: "en" | "fr",
  props: Partial<ComponentProps<typeof BillingStandingView>> = {}
) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      <BillingStandingView
        canManage
        checkedOut={false}
        consented={false}
        error={null}
        meters={null}
        opening={false}
        standing={free}
        termsUrl={null}
        onConsent={nothing}
        onOrder={nothing}
        onPortal={nothing}
        {...props}
      />
    </NextIntlClientProvider>
  );

describe(BillingStandingView, () => {
  it("shows the free tier, with the order behind its unticked box", async () => {
    const html = await render("en");

    expect(html).toContain("Free tier");
    expect(html).toContain("Order with obligation to pay");
    expect(html).toMatch(/aria-disabled="true"[^>]*>.*Order with obligation/su);
    expect(html).toContain("Tick the box above to add a payment method.");
  });

  it("tells a member who may not order who can", async () => {
    const html = await render("en", { canManage: false });

    expect(html).not.toContain("Order with obligation to pay");
    expect(html).toContain(
      "Owners and admins of the workspace add its payment method."
    );
  });

  it("offers the billing portal on per-account pricing, and none of the order", async () => {
    const html = await render("fr", {
      standing: {
        ...free,
        freeTier: false,
        paid: true,
        plan: "payAsYouGo",
        standing: "payAsYouGo",
      },
    });

    expect(html).toContain("Tarif par compte");
    expect(html).toContain("Gérer la facturation");
    expect(html).not.toContain("Commander avec obligation de paiement");
  });

  it("says a payment failed, with the way to update the payment method", async () => {
    const html = await render("en", {
      standing: { ...free, plan: "payAsYouGo", standing: "pastDue" },
    });

    expect(html).toContain("The last payment did not go through.");
    expect(html).toContain("Update the payment method");
  });

  it("lists this month's meters, with what each billed so far", async () => {
    const html = await render("en", { meters });

    expect(html).toContain("Writing assistant requests");
    expect(html).toContain(">340<");
    expect(html).toContain("$12.50");
  });

  it("shows the rate card's ladder, never a typed price", async () => {
    const html = await render("en");

    expect(html).toContain("Accounts 1 to 2");
    expect(html).toContain("Free");
  });

  it("says when this server does not bill", async () => {
    const html = await render("en", { error: "off" });

    expect(html).toContain("Nothing is limited");
  });
});

describe(paymentErrorOf, () => {
  it("words each refusal of the payment routes", () => {
    expect(paymentErrorOf("AlreadySubscribed")).toBe("alreadySubscribed");
    expect(paymentErrorOf("ConsentOutdated")).toBe("consentChanged");
    expect(paymentErrorOf("NotBillingWorkspace")).toBe("forbidden");
    expect(paymentErrorOf("BillingOff")).toBe("off");
    expect(paymentErrorOf("ProviderUnavailable")).toBe("generic");
  });
});
