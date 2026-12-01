import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { emailedLink } from "./support/mailpit.ts";

// The confirmation link opens a page that confirms the address from the
// browser (DESIGN.md's `sign-in` column), and changes nothing until the
// person presses its button: a mail scanner opening the link confirms
// nothing. Its token leaves the address bar at once. Pressing it confirms
// the address and signs the browser in, whichever browser opened it.
const run = randomUUID();

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-confirm@`);

// A password of its own, plain, as the API is sent it.
const password = () => "synthetic confirmation password";

// How the API answers the account's sign-in with its password: 403
// (`EMAIL_NOT_VERIFIED`) before its address is confirmed.
const signInAnswer = async (baseUrl: string): Promise<string> => {
  const answer = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    body: JSON.stringify({ email: address(), password: password() }),
    headers: { "content-type": "application/json", origin: baseUrl },
    method: "POST",
  });

  return `${String(answer.status)} ${await answer.text()}`.slice(0, 200);
};

describe("confirming an address", { serial: true }, () => {
  test("confirms nothing until the person says so, then signs them in", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/signup");
    await screen.getByLabel("Name").fill("Robin Example");
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password());
    await screen.getByRole("button", "Create my account").tap();
    await expect(screen.getByText("Check your inbox")).toBeVisible();

    // Another browser: none of the sign-up's cookies.
    await browser.clearCookies();
    await browser.goto(
      await emailedLink(address(), "Confirm your email for Peal")
    );

    // Nothing changes until the person says so, and the token is gone
    // from the address bar.
    await expect(
      screen.getByRole("button", "Confirm my address")
    ).toBeVisible();
    await expect(browser).toHaveURL("/confirm-email");
    expect(await signInAnswer(app.baseUrl)).toContain("EMAIL_NOT_VERIFIED");

    await screen.getByRole("button", "Confirm my address").tap();

    await expect(screen.getByRole("heading", "Email confirmed")).toBeVisible();
    await expect(
      screen.getByRole("link", "Go to your workspaces")
    ).toBeVisible();
    expect(await signInAnswer(app.baseUrl)).toMatch(/^200 /u);
  });
});
