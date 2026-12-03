import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { seedChannel } from "./support/channels.ts";
import { emailedLink } from "./support/mailpit.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// A member opens the workspace's queue settings and creates a draft post for
// their seeded channel on the Effect UI workspace shell.
const run = randomUUID();
const name = "Robin Example";
const handle = "@queued@social.example";
const first = "A field note for the first slot.";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-queues@`);

const password = () => credentials.user("member").password;

let workspaceId = "";

describe("a member's queue", { serial: true }, () => {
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

  test("opens queue settings in the workspace's settings", async ({
    app,
    browser,
    screen,
  }) => {
    await seedChannel(browser, app.baseUrl, workspaceId, handle);
    await app.open(`/${workspaceId}/settings`);
    await screen
      .getByRole("navigation", "Workspace")
      .getByRole("link", "Queues")
      .tap();

    await expect(
      screen.getByRole("banner").getByRole("heading", "Queues")
    ).toBeVisible();
  });

  test("creates a draft post for the seeded channel", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}/posts/new`);

    await expect(screen.getByRole("heading", "New post")).toBeVisible();
    await screen.getByLabel(handle).tap();
    await screen.getByRole("textbox", "Text for all channels").fill(first);
    await screen.getByRole("button", "Save as draft").tap();

    await expect(screen.getByText("Draft saved.")).toBeVisible();
    await expect(browser).toHaveURL(
      new RegExp(`/${workspaceId}/posts/post_[0-9a-f]+$`, "u")
    );
  });
});
