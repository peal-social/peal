import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { seedChannel } from "./support/channels.ts";
import { emailedLink } from "./support/mailpit.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// Opening CSV import from Posts, seeing the no-channels notice, then
// seeing the CSV file input once a channel is connected.
const run = randomUUID();
const name = "Nadia Example";
const handle = "@import_channel@social.example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-import@`);

const password = () => credentials.user("member").password;

let workspaceId = "";

describe("a member's CSV import", { serial: true }, () => {
  test("signs up and opens the workspace made for them", async ({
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

    await app.open("/");
    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");
  });

  test("opens the import from Posts", async ({ app, browser, screen }) => {
    await app.open(`/${workspaceId}/posts`);
    await screen
      .getByRole("banner")
      .getByRole("link", "Import from a file")
      .tap();

    await expect(screen.getByRole("heading", "Import posts")).toBeVisible();
    await expect(browser).toHaveURL(`/${workspaceId}/posts/import`);
    await expect(
      screen.getByText(
        "No channel is connected yet: connect one before importing."
      )
    ).toBeVisible();
  });

  test("shows the CSV picker once a channel is connected", async ({
    app,
    browser,
    screen,
  }) => {
    await seedChannel(browser, app.baseUrl, workspaceId, handle);
    await app.open(`/${workspaceId}/posts/import`);

    await expect(screen.getByRole("heading", "Import posts")).toBeVisible();
    await expect(screen.getByLabel("CSV file")).toBeVisible();
  });
});
