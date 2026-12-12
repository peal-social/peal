import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { emailedLink } from "./support/mailpit.ts";

// A new workspace's second setup step (DESIGN.md, the frame's `setup`):
// once made, the workspace opens on its channels; Skip for now opens the
// workspace's home, where no setup card shows. The run's server fakes
// every platform with a sign-in by secret, which the step does not offer:
// ticking a platform and its run of sign-ins are covered below the pages
// (the web app's test/setup and test/home).
const run = randomUUID();

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-setup@`);

const password = () => credentials.user("member").password;

const setupStep = /\/create\/[^/]+\/channels$/u;

describe("the setup step", { serial: true }, () => {
  test("opens once the first workspace is made", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/signup");
    await screen.getByLabel("Name").fill("Sam Example");
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password());
    await screen.getByRole("button", "Create my account").tap();
    await expect(screen.getByText("Check your inbox")).toBeVisible();

    await browser.goto(
      await emailedLink(address(), "Confirm your email for Peal")
    );
    // The page confirms from the browser once the person says so: signed
    // in then.
    await screen.getByRole("button", "Confirm my address").tap();
    await expect(screen.getByRole("heading", "Email confirmed")).toBeVisible();

    await app.open("/");
    await screen.getByRole("button", "Create workspace").tap();
    await expect(browser).toHaveURL(setupStep, { timeout: 30_000 });
    await expect(
      screen.getByRole("heading", "Set up your channels")
    ).toBeVisible();
  });

  test("shows enabled Connect a channel + Skip for now links, and Skip opens home without a setup card", async ({
    browser,
    screen,
  }) => {
    const main = screen.getByRole("main");

    await expect(main.getByRole("link", "Connect a channel")).toHaveCount(1);
    await expect(browser.locator("main button:disabled")).toHaveCount(0);

    await main.getByRole("link", "Skip for now").tap();
    await expect(browser).not.toHaveURL(setupStep);

    await expect(
      main.getByRole("heading", "Connect your channels")
    ).toBeVisible();
    await expect(
      main.getByRole("heading", "Set up your channels")
    ).toBeHidden();
  });
});
