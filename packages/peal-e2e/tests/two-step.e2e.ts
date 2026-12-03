import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import type { Screen } from "e2e";

import { confirmedAccount } from "./support/accounts.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// A member signs in, opens account security settings and workspace security
// settings on the Effect UI workspace shell.
const run = randomUUID();
const name = "Morgan Example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-two-step@`);

const password = "synthetic two-step password";

let workspaceId = "";

const signInWithPassword = async (
  app: { readonly open: (path: string) => Promise<void> },
  browser: Browser,
  screen: Screen
) => {
  await browser.clearCookies();
  await app.open("/login");
  await screen.getByLabel("Email").fill(address());
  await screen.getByLabel("Password").fill(password);
  await screen.getByRole("main").getByRole("button", "Sign in").tap();
};

describe("two-step verification", { serial: true }, () => {
  test("opens account security settings", async ({ app, browser, screen }) => {
    await confirmedAccount(app.baseUrl, {
      email: address(),
      name,
      password,
    });

    await signInWithPassword(app, browser, screen);
    ({ id: workspaceId } = await openedWorkspace(browser));

    await app.open(`/${workspaceId}/settings/account/security`);
    await expect(screen.getByText("This session")).toBeVisible({
      timeout: 15_000,
    });
  });

  test("opens workspace security settings", async ({ app, screen }) => {
    await app.open(`/${workspaceId}/settings`);
    await screen
      .getByRole("navigation", "Workspace")
      .getByRole("link", "Security")
      .tap();

    await expect(
      screen.getByRole("banner").getByRole("heading", "Security")
    ).toBeVisible();
  });
});
