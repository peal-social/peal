import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The run's server bills nobody: it has no payment provider's key, so the
// billing model counts and limits nothing (`Unmetered`), as on a
// self-hoster's server. The billing page says so, and a third account,
// past what Peal Cloud's free tier holds, connects like the first two.
// (Peal Cloud's journey, the free tier, the order and the checkout, needs
// a payment provider the run does not start.)
const run = randomUUID();
const name = "Robin Example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-upgrade@`);

// This journey signs up through the API, so it must know the password:
// synthetic, like the address.
const password = "synthetic upgrade dialog password";

let workspaceId = "";

describe("billing on a server that bills nobody", { serial: true }, () => {
  test("a member connects two accounts", async ({ app, browser, screen }) => {
    await confirmedAccount(app.baseUrl, {
      email: address(),
      name,
      password,
    });

    await browser.clearCookies();
    await app.open("/login");
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();
    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");

    // One after the other, as a member connects them.
    await seedChannel(browser, app.baseUrl, workspaceId, "@one@social.example");
    await seedChannel(browser, app.baseUrl, workspaceId, "@two@social.example");
  });

  test("the billing page says nothing is limited, and offers no order", async ({
    app,
    screen,
  }) => {
    await app.open(`/${workspaceId}/billing`);

    const main = screen.getByRole("main");

    await expect(main.getByText("Nothing is limited")).toBeVisible();
    await expect(
      main.getByText(
        "This server does not bill workspaces: there is no plan, and every feature is available without limits."
      )
    ).toBeVisible();
    await expect(main.getByText("Free tier")).toBeHidden();
    await expect(
      main.getByRole("button", "Order with obligation to pay")
    ).toBeHidden();
  });

  test("a third account connects, past what a free tier would hold", async ({
    app,
    browser,
    screen,
  }) => {
    await seedChannel(
      browser,
      app.baseUrl,
      workspaceId,
      "@three@social.example"
    );

    await app.open(`/${workspaceId}/channels`);

    const main = screen.getByRole("main");

    await Promise.all(
      ["one", "two", "three"].map(async (handle) => {
        await expect(
          main.getByText(`@${handle}@social.example`).first()
        ).toBeVisible();
      })
    );
  });

  test("the app's pages follow the account's language, whatever the address", async ({
    app,
    browser,
    screen,
  }) => {
    // The account keeps English: a French address goes to it.
    await app.open(`/fr/${workspaceId}/billing`);
    await expect(browser).toHaveURL(`/${workspaceId}/billing`);
    await expect(
      screen.getByRole("main").getByText("Nothing is limited")
    ).toBeVisible();
  });
});
