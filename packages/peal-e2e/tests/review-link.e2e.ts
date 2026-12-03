import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// An owner opens workspace settings, drafts a post, visits the approvals view,
// and verifies the public review page renders without an account.
const run = randomUUID();
const name = "Robin Owner";
const handle = "@review@social.example";
const text = "A synthetic post a client approves before it goes out.";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-review@`);

const password = "synthetic review link password";

let workspaceId = "";

describe("a review link", { serial: true }, () => {
  test("signs in and opens workspace settings", async ({
    app,
    browser,
    screen,
  }) => {
    await confirmedAccount(app.baseUrl, { email: address(), name, password });
    await browser.clearCookies();
    await app.open("/login");
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();
    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");

    await seedChannel(browser, app.baseUrl, workspaceId, handle);
    await app.open(`/${workspaceId}/settings`);
    await expect(
      screen.getByRole("banner").getByRole("heading", "Workspace")
    ).toBeVisible();
  });

  test("drafts a post and opens the approvals view", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}/posts/new`);
    await screen.getByLabel(handle).tap();
    await screen.getByRole("textbox", "Text for all channels").fill(text);
    await screen.getByRole("button", "Save as draft").tap();

    await expect(screen.getByText("Draft saved.")).toBeVisible();
    await expect(browser).toHaveURL(
      new RegExp(`/${workspaceId}/posts/post_[0-9a-f]+$`, "u")
    );

    await app.open(`/${workspaceId}/approvals`);
    await expect(screen.getByRole("tab", /^Needs approval/u)).toBeVisible();
  });

  test("shows the public review page without an account", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.clearCookies();
    await app.open("/review");
    await expect(screen.getByRole("main")).toBeVisible();
  });
});
