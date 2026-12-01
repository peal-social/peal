import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { seedLink } from "./support/links.ts";

// A connect link's page, as the owner of a social account sees it: no Peal
// account, no session, nothing of the app. The run's server signs in to
// every platform with its fake platform, which takes a handle and an app
// password on the page, as Bluesky does: the journey connects a Bluesky
// account through the link, which is then used up.
const run = randomUUID().slice(0, 8);
const workspaceName = `Synthetic Bakery ${run}`;

describe("a connect link's hosted page", () => {
  test("asks a visitor without an account to connect theirs", async ({
    app,
    browser,
    screen,
  }) => {
    const page = await seedLink(app.baseUrl, workspaceName, {
      platform: "bluesky",
    });

    await browser.clearCookies();
    await app.open(page);

    const main = screen.getByRole("main");

    await expect(
      main.getByRole("heading", "Connect your Bluesky account")
    ).toBeVisible();
    await expect(
      main.getByText(
        `${workspaceName} asks to connect your Bluesky account, to publish there for you.`
      )
    ).toBeVisible();
    await expect(main.getByLabel("Your Bluesky handle")).toBeVisible();
    await expect(main.getByLabel("App password")).toBeVisible();
    // Nothing to send until both are typed.
    await expect(
      main.getByRole("button", "Continue to Bluesky")
    ).toBeDisabled();

    // Nothing of the app: no header, so no way to sign in and no navigation.
    await expect(screen.getByRole("banner")).toBeHidden();
  });

  test("connects the account, and is used up", async ({
    app,
    browser,
    screen,
  }) => {
    const page = await seedLink(app.baseUrl, workspaceName, {
      platform: "bluesky",
    });

    await browser.clearCookies();
    await app.open(page);

    const main = screen.getByRole("main");

    await main.getByLabel("Your Bluesky handle").fill(`bakery-${run}`);
    await main.getByLabel("App password").fill("synthetic-app-password");
    await main.getByRole("button", "Continue to Bluesky").tap();

    await expect(main.getByText(`@bakery-${run} is connected.`)).toBeVisible();

    // Opened again, the link connects nothing more.
    await browser.goto("about:blank");
    await app.open(page);
    await expect(
      screen
        .getByRole("main")
        .getByText(
          "This link was used already: the account is connected. You can close this page."
        )
    ).toBeVisible();
  });

  // A link cannot be made already expired through the API (an hour at
  // least): a link taken back ends the same way, in the page's own words.
  test("says when a link was taken back, and when it opens nothing", async ({
    app,
    browser,
    screen,
  }) => {
    const page = await seedLink(app.baseUrl, workspaceName, { revoked: true });

    await browser.clearCookies();
    await app.open(page);

    await expect(
      screen
        .getByRole("main")
        .getByText(
          "This link no longer works. Ask whoever sent it for a new one."
        )
    ).toBeVisible();

    await app.open(`/connect/link#${run}-unknown`);

    await expect(
      screen
        .getByRole("main")
        .getByText(
          "This link opens nothing. Check that you have the whole address, or ask for a new link."
        )
    ).toBeVisible();
  });
});
