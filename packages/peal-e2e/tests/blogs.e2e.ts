import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// Blogs lists the workspace's websites, each opening its articles.
const run = randomUUID();
const password = "synthetic blogs password";
const title = "A synthetic field guide";
const escapedTitle = title.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
const articleLinkPattern = new RegExp(`^${escapedTitle}`, "u");

describe("Blogs", () => {
  test("lists the websites, each with its own articles", async ({
    app,
    browser,
    screen,
  }) => {
    const email = credentials
      .user("member")
      .username.replace("@", `+${run}-blogs@`);

    await confirmedAccount(app.baseUrl, {
      email,
      name: "Sam Example",
      password,
    });
    await app.open("/login");
    await screen.getByLabel("Email").fill(email);
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();

    const { id: workspaceId } = await openedWorkspace(browser);

    // With no website, the page says how to connect one.
    await screen
      .getByRole("navigation", "Workspace")
      .getByRole("link", "Blogs")
      .tap();
    await expect(browser).toHaveURL(`/${workspaceId}/blogs`);
    await expect(
      screen.getByRole("heading", "No website connected")
    ).toBeVisible();

    // When no website is connected, Go to Channels appears once (in the page empty state).
    const emptyPage = browser.locator(
      '[data-slot="empty-state"][data-variant="page"]'
    );

    await expect(
      screen.getByRole("main").getByRole("link", "Go to Channels")
    ).toHaveCount(1);
    await emptyPage.getByRole("link", { name: "Go to Channels" }).click();
    await expect(browser).toHaveURL(`/${workspaceId}/channels/new`);
    await app.open(`/${workspaceId}/blogs`);
    await expect(
      screen.getByRole("heading", "No website connected")
    ).toBeVisible();

    const site = await seedChannel(
      browser,
      app.baseUrl,
      workspaceId,
      "notes.example",
      "wordpress"
    );

    const other = await seedChannel(
      browser,
      app.baseUrl,
      workspaceId,
      "other.example",
      "wordpress"
    );

    // A draft article for the website, written on its blog's New article:
    // saving it opens it at its own address, which names its id.
    await app.open(`/${workspaceId}/blogs/${site}/new`);

    const editor = screen.getByRole("main");

    await editor.getByLabel("Title").fill(title);
    await editor.getByRole("textbox", "Body").tap();
    await browser.keyboard.type("A first paragraph, written in Peal.");
    await editor.getByRole("button", "Save").tap();
    await expect(
      screen.getByRole("region", "Notifications (F6)").getByText("Saved.")
    ).toBeVisible();

    const articlePage = new RegExp(
      `/${workspaceId}/blogs/${site}/(?<article>art_[^/?#]+)$`,
      "u"
    );

    await expect(browser).toHaveURL(articlePage);

    const articleId =
      articlePage.exec(await browser.url())?.groups?.["article"] ?? "";

    // Back up the breadcrumb at once, the blog lists it: its list waits
    // for what this tab just wrote.
    await screen
      .getByRole("navigation", "Where you are")
      .getByRole("link", "Blog")
      .tap();
    await expect(browser).toHaveURL(`/${workspaceId}/blogs/${site}`);
    await expect(screen.getByRole("heading", /notes\.example/u)).toBeVisible();
    await expect(
      screen.getByRole("main").getByRole("link", articleLinkPattern)
    ).toBeVisible();

    // Blogs lists the websites, each opening its own articles.
    await app.open(`/${workspaceId}/blogs`);
    await screen
      .getByRole("main")
      .getByRole("link", /notes\.example/u)
      .tap();
    await expect(browser).toHaveURL(`/${workspaceId}/blogs/${site}`);
    await expect(screen.getByRole("heading", /notes\.example/u)).toBeVisible();
    await expect(
      screen.getByRole("main").getByRole("link", articleLinkPattern)
    ).toBeVisible();

    // Another website's blog holds none of this one's articles.
    await app.open(`/${workspaceId}/blogs/${other}`);
    await expect(
      screen.getByRole("main").getByRole("heading", "No articles yet")
    ).toBeVisible();
    await expect(
      screen.getByRole("main").getByRole("link", articleLinkPattern)
    ).not.toBeVisible();

    // An article under another website's blog moves to its own.
    await app.open(`/${workspaceId}/blogs/${other}/${articleId}`);
    await expect(browser).toHaveURL(
      `/${workspaceId}/blogs/${site}/${articleId}`
    );
  });
});
