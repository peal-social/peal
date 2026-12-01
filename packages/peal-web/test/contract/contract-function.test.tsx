import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import type { Locale } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";

import { ContractConfirmationView } from "#components/contract/contract-confirmation-view.tsx";
import type { ConfirmationState } from "#components/contract/contract-confirmation-view.tsx";
import { ContractFunctionView } from "#components/contract/contract-function-view.tsx";
import type { ContractFunctionViewProps } from "#components/contract/contract-function-view.tsx";
import { errorOfTag, invalidFields } from "#contract/form.ts";
import type { FunctionValues } from "#contract/form.ts";
import { loadMessages } from "#i18n/messages.ts";

// The contract functions' pages, rendered once in each state. Synthetic
// names and addresses only.

const ignore = () => {
  // The views are rendered once: nothing is clicked.
};

const values: FunctionValues = {
  contract: "Studio Nord",
  desiredOn: "",
  email: "camille@example.test",
  name: "Camille Synthetic",
};

const render = async (
  locale: Locale,
  props: Partial<ContractFunctionViewProps>
) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      <ContractFunctionView
        captcha={null}
        error={null}
        invalid={[]}
        inSession={false}
        kind="cancellation"
        pending={false}
        ready
        signedInAs={null}
        step={{ _tag: "form" }}
        latest="2027-12-15"
        today="2026-11-10"
        values={values}
        onBack={ignore}
        onChange={ignore}
        onContinue={ignore}
        onNotify={ignore}
        {...props}
      />
    </NextIntlClientProvider>
  );

const renderConfirmation = async (locale: Locale, state: ConfirmationState) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      <ContractConfirmationView
        pending={null}
        state={state}
        unavailable={false}
        onApply={ignore}
      />
    </NextIntlClientProvider>
  );

describe("the function to cancel a contract", () => {
  it("asks only what the decree lets a trader ask: name, address, contract, day wanted", async () => {
    const html = await render("fr", {});

    expect(html).toContain("Nom et prénom, ou dénomination sociale");
    expect(html).toContain("Adresse e-mail");
    expect(html).toContain("Nom de l’espace de travail (facultatif)");
    expect(html).toContain("Date de résiliation souhaitée");
    expect(html.match(/<input/gu)).toHaveLength(4);
  });

  it("a member in their session names the contract by their workspace, and writes none", async () => {
    const html = await render("en", {
      inSession: true,
      signedInAs: "camille@example.test",
    });

    expect(html).toContain("You are signed in as camille@example.test");
    expect(html.match(/<input/gu)).toHaveLength(3);
  });

  it("shows a summary to check and modify, then notifies under the decree's words", async () => {
    const html = await render("fr", { step: { _tag: "summary" } });

    expect(html).toContain("Récapitulatif de votre résiliation");
    expect(html).toContain("Camille Synthetic</dd>");
    expect(html).toContain("Dès que le contrat le permet");
    expect(html).toContain(">Notification de la résiliation</button>");
    expect(html).toContain(">Modifier</button>");
  });

  it("says when the notification was received, to the minute, and what follows without a contract number", async () => {
    const html = await render("en", {
      step: { _tag: "received", receivedAt: new Date("2026-11-10T08:05:00Z") },
    });

    expect(html).toContain("Cancellation notified");
    expect(html).toContain("November 10, 2026 at 8:05 AM");
    expect(html).toContain("camille@example.test");
    expect(html).not.toContain("contract number");
  });

  it("says when the contract ends once applied, and why it was refused otherwise", async () => {
    await expect(
      render("en", {
        step: { _tag: "cancelled", endsAt: new Date("2026-12-01T00:00:00Z") },
      })
    ).resolves.toContain("The contract ends on December 1, 2026");
    await expect(
      render("en", {
        kind: "withdrawal",
        step: { _tag: "refused", refusal: "expired" },
      })
    ).resolves.toContain("The 14 days to withdraw were over");
  });
});

describe("the function to withdraw", () => {
  it("refunds what was paid for the rest of the period, as the member sees it", async () => {
    const html = await render("fr", {
      kind: "withdrawal",
      step: { _tag: "withdrawn", refunded: { amount: 2500, currency: "usd" } },
    });

    expect(html).toContain("25,00");
    expect(html).toContain("remboursés");
  });

  it("asks no day, and confirms under the decree's words", async () => {
    const html = await render("fr", {
      kind: "withdrawal",
      step: { _tag: "summary" },
    });

    expect(html).not.toContain("Date souhaitée");
    expect(html).toContain(">Confirmer la rétractation</button>");
  });
});

describe("the rubrics", () => {
  it("are refused as the billing model would refuse them", () => {
    expect(invalidFields(values, false)).toStrictEqual([]);
    expect(
      invalidFields({ ...values, email: "not an address", name: " " }, false)
    ).toStrictEqual(["name", "email"]);
    expect(
      invalidFields({ ...values, contract: "https://example.test" }, false)
    ).toStrictEqual(["contract"]);
    expect(
      invalidFields({ ...values, contract: "https://example.test" }, true)
    ).toStrictEqual([]);
  });

  it("each refusal reads as the page's words", () => {
    expect(errorOfTag("BillingOff")).toBe("notEnabled");
    expect(errorOfTag("TooManyRequests")).toBe("tooMany");
    expect(errorOfTag("PersonRequired")).toBe("forbidden");
    expect(errorOfTag("Anything")).toBe("generic");
  });
});

describe("the page of the emailed link", () => {
  it("lists the contracts its address manages, each with the one action", async () => {
    const html = await renderConfirmation("en", {
      _tag: "choosing",
      preview: {
        contracts: [
          {
            plan: "payAsYouGo",
            workspaceId: "ws-synthetic",
            workspaceName: "Studio Nord",
          },
        ],
        desiredAt: null,
        kind: "cancellation",
        receivedAt: "2026-11-10T08:05:00Z",
      },
    });

    expect(html).toContain("Studio Nord: Per-account pricing");
    expect(html).toContain(">Notify the cancellation</button>");
  });

  it("says what became of the request, and what goes back", async () => {
    const html = await renderConfirmation("en", {
      _tag: "done",
      outcome: {
        desiredAt: null,
        effectiveAt: "2026-12-03T09:00:00Z",
        kind: "cancellation",
        receivedAt: "2026-11-20T10:00:00Z",
        refunded: { amount: 1200, currency: "usd" },
        refusal: null,
        status: "applied",
      },
    });

    expect(html).toContain("The contract ends on December 3, 2026");
    expect(html).toContain("$12.00 is refunded");
  });

  it("a link used, expired or incomplete opens nothing, without saying which", async () => {
    await expect(
      renderConfirmation("fr", { _tag: "notFound" })
    ).resolves.toContain("Ce lien n’ouvre rien");
  });
});
