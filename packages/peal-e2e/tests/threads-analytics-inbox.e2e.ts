import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import type { Screen } from "e2e";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// A member drafts and discards a post, checks Analytics, and opens Inbox on
// the Effect UI workspace shell.
const run = randomUUID();
const name = "Noor Example";
const handle = "@pools@social.example";
const first = "A synthetic thread, first part: what we found at low tide.";

const addressOf = (label: string) =>
  credentials.user("member").username.replace("@", `+${run}-${label}@`);

const password = "synthetic threads and inbox password";

let workspaceId = "";

const signIn = async (
  app: { readonly open: (path: string) => Promise<void> },
  browser: Browser,
  screen: Screen,
  email: string
) => {
  await browser.clearCookies();
  await app.open("/login");
  await screen.getByLabel("Email").fill(email);
  await screen.getByLabel("Password").fill(password);
  await screen.getByRole("main").getByRole("button", "Sign in").tap();
};

describe("threads, analytics and the inbox", { serial: true }, () => {
  test("a member writes a draft and discards it", async ({
    app,
    browser,
    screen,
  }) => {
    await confirmedAccount(app.baseUrl, {
      email: addressOf("author"),
      name,
      password,
    });

    await signIn(app, browser, screen, addressOf("author"));
    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");

    await seedChannel(browser, app.baseUrl, workspaceId, handle);
    await app.open(`/${workspaceId}/posts/new`);

    await expect(screen.getByRole("heading", "New post")).toBeVisible();
    await screen.getByLabel(handle).tap();
    await screen.getByRole("textbox", "Text for all channels").fill(first);
    await screen.getByRole("button", "Save as draft").tap();

    await expect(screen.getByText("Draft saved.")).toBeVisible();
    await expect(browser).toHaveURL(
      new RegExp(`/${workspaceId}/posts/post_[0-9a-f]+$`, "u")
    );
    await expect(screen.getByRole("main").getByText(first)).toBeVisible();

    await screen.getByRole("button", /Discard/u).tap();
    await expect(browser).toHaveURL(new RegExp(`/${workspaceId}/posts$`, "u"));
  });

  test("opens Analytics and switches ranges", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}`);
    await screen
      .getByRole("navigation", "Workspace")
      .getByRole("link", "Analytics")
      .tap();

    await expect(
      screen.getByRole("heading", "Analytics", { level: 1 })
    ).toBeVisible();
    await expect(browser).toHaveURL(`/${workspaceId}/analytics`);

    await screen.getByRole("button", "7d").tap();
    await screen.getByRole("button", "90d").tap();
  });

  test("opens Inbox and views its tabs", async ({ app, browser, screen }) => {
    await app.open(`/${workspaceId}`);
    await screen
      .getByRole("navigation", "Workspace")
      .getByRole("link", "Inbox")
      .tap();

    await expect(
      screen.getByRole("heading", "Inbox", { level: 1 })
    ).toBeVisible();
    await expect(browser).toHaveURL(`/${workspaceId}/inbox`);
  });
});
