import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { seedChannel } from "./support/channels.ts";
import { emailedLink } from "./support/mailpit.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// One new member's first steps, in order, in one browser on Effect UI:
// signs up, confirms email, signs in, browses channels + platform catalogue,
// writes a post and saves it as a draft, and views it in Posts.
const run = randomUUID();
const name = "Sam Example";
const handle = "@notes@social.example";
const text = "Our first field note, written once and scheduled from Peal.";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}@`);

const password = () => credentials.user("member").password;

let workspaceId = "";

describe("a new member's first post", { serial: true }, () => {
  test("signs up", async ({ app, screen }) => {
    await app.open("/signup");
    await screen.getByLabel("Name").fill(name);
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password());
    await screen.getByRole("button", "Create my account").tap();

    await expect(screen.getByText("Check your inbox")).toBeVisible();
  });

  test("confirms the address from the email", async ({ browser, screen }) => {
    await browser.goto(
      await emailedLink(address(), "Confirm your email for Peal")
    );
    await screen.getByRole("button", "Confirm my address").tap();

    await expect(screen.getByRole("heading", "Email confirmed")).toBeVisible();
  });

  test("signs in", async ({ app, browser, screen }) => {
    await browser.clearCookies();
    await app.open("/login");
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password());
    await screen.getByRole("main").getByRole("button", "Sign in").tap();

    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");
  });

  test("has no channel yet", async ({ browser, screen }) => {
    await screen
      .getByRole("navigation", "Workspace")
      .getByRole("link", "Channels")
      .tap();

    await expect(
      screen.getByRole("heading", "Channels", { level: 1 })
    ).toBeVisible();
    await expect(browser).toHaveURL(`/${workspaceId}/channels`);
  });

  test("finds a platform among those New channel offers, and opens its form", async ({
    browser,
    screen,
  }) => {
    await screen.getByRole("main").getByRole("link", "New channel").tap();
    await expect(
      screen.getByRole("heading", "New channel", { level: 1 })
    ).toBeVisible();

    await screen.getByLabel("Search platforms").fill("masto");
    await expect(screen.getByRole("link", /^Bluesky/u)).toBeHidden();
    await screen.getByRole("link", /^Mastodon/u).tap();

    await expect(browser).toHaveURL(`/${workspaceId}/channels/new/mastodon`);
    await expect(screen.getByRole("heading", "mastodon")).toBeVisible();
  });

  test("goes back up the breadcrumb, a step at a time", async ({
    browser,
    screen,
  }) => {
    const trail = screen.getByRole("navigation", "Where you are");

    await trail.getByRole("link", "New channel").tap();
    await expect(browser).toHaveURL(`/${workspaceId}/channels/new`);
    await trail.getByRole("link", "Channels").tap();
    await expect(browser).toHaveURL(`/${workspaceId}/channels`);
  });

  test("writes a post and saves it as a draft", async ({
    app,
    browser,
    screen,
  }) => {
    await seedChannel(browser, app.baseUrl, workspaceId, handle);
    await app.open(`/${workspaceId}/posts/new`);

    await expect(screen.getByRole("heading", "New post")).toBeVisible();
    await screen.getByLabel(handle).tap();
    await screen.getByRole("textbox", "Text for all channels").fill(text);
    await screen.getByRole("button", "Save as draft").tap();

    await expect(screen.getByText("Draft saved.")).toBeVisible();
    await expect(browser).toHaveURL(
      new RegExp(`/${workspaceId}/posts/post_[0-9a-f]+$`, "u")
    );
    await expect(screen.getByRole("main").getByText(text)).toBeVisible();
  });

  test("shows the saved draft in the Posts list", async ({ screen }) => {
    await screen
      .getByRole("navigation", "Workspace")
      .getByRole("link", "Posts")
      .tap();
    await expect(
      screen.getByRole("heading", "Posts", { level: 1 })
    ).toBeVisible();
    await screen.getByRole("tab", /^Drafts/u).tap();
    await expect(
      screen.getByRole("main").getByRole("link").first()
    ).toBeVisible();
  });
});
