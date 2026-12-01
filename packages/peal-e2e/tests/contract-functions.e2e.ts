import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

// The functions to cancel a contract and to withdraw from one open for
// anyone, without signing in, under the words the law gives them. The
// run's server bills nobody (no payment provider's key: every model in
// memory), so each page says it sells no subscription, in both languages,
// and the server refuses a request rather than record one no contract
// could answer.
describe("the contract functions", () => {
  test("open without signing in, in English and French", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.clearCookies();
    await app.open("/cancel");

    const main = screen.getByRole("main");

    await expect(
      main.getByRole("heading", "Cancel your contract")
    ).toBeVisible();
    await expect(
      main.getByText(
        "This Peal server sells no subscription: there is no contract to cancel or withdraw from."
      )
    ).toBeVisible();

    await app.open("/fr/withdraw");
    await expect(
      screen.getByRole("heading", "Renoncer au contrat ici")
    ).toBeVisible();
    await expect(
      screen
        .getByRole("main")
        .getByText(
          "Ce serveur Peal ne vend pas d’abonnement : il n’y a aucun contrat à résilier ni dont se rétracter."
        )
    ).toBeVisible();

    // The page of the link emailed to a request's address, without one.
    await app.open("/fr/contract-request");
    await expect(
      screen.getByText(
        "Cette page s’ouvre depuis le lien de l’e-mail que nous vous avons envoyé."
      )
    ).toBeVisible();
  });

  test("say the server bills nobody, and refuse a request", async ({ app }) => {
    const functions = await fetch(`${app.baseUrl}/api/contract-functions`);

    expect(await functions.json()).toEqual({ enabled: false });

    const refused = await fetch(`${app.baseUrl}/api/contract-requests`, {
      body: JSON.stringify({
        contract: null,
        desiredOn: null,
        email: `holder+${randomUUID()}@example.test`,
        kind: "cancellation",
        locale: "en",
        name: "Synthetic Member",
      }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });

    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ _tag: "BillingOff" });
  });
});
