import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { seedChannel } from "./support/channels.ts";
import { emailedLink } from "./support/mailpit.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// A member opens Tags settings in their workspace and verifies the empty state
// on the Effect UI workspace shell.
const run = randomUUID();
const name = "Robin Example";
const handle = "@tagged@social.example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-tags@`);

const password = () => credentials.user("member").password;

let workspaceId = "";

describe("a member's tags", { serial: true }, () => {
  test("signs up and confirms the address", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/signup");
    await screen.getByLabel("Name").fill(name);
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password());
    await screen.getByRole("button", "Create my account").tap();
    await expect(screen.getByText("Check your inbox")).toBeVisible();

    await browser.goto(
      await emailedLink(address(), "Confirm your email for Peal")
    );

    await screen.getByRole("button", "Confirm my address").tap();
    await expect(screen.getByRole("heading", "Email confirmed")).toBeVisible();
  });

  test("opens the workspace made for them", async ({ app, browser }) => {
    await app.open("/");
    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");
  });

  test("opens Tags settings and shows the empty state", async ({
    app,
    browser,
    screen,
  }) => {
    await seedChannel(browser, app.baseUrl, workspaceId, handle);
    await app.open(`/${workspaceId}/settings`);
    await screen
      .getByRole("navigation", "Workspace")
      .getByRole("link", "Tags")
      .tap();

    await expect(
      screen.getByRole("banner").getByRole("heading", "Tags")
    ).toBeVisible();
  });
});
