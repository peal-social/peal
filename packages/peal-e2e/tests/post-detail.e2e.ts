import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// A post's page (DESIGN.md, Detail pages; INTERACTIONS.md, Post Page): opened
// from the list, its two columns in a wide panel and one in a narrow one,
// its ⋯ menu's Duplicate, Cancel the post asking first, and a comment sent
// with ⌘Enter. The unit tests' host lays nothing out and moves no real
// focus, so a browser checks them here.
const run = randomUUID();
const name = "Sam Example";
const handle = "@detail@social.example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-detail@`);

// Synthetic, like the address.
const password = "synthetic post detail journey password";

const text = "A synthetic post for the post page journey.\nIts second line.";

let workspaceId = "";

const BoxSchema = Schema.Struct({ left: Schema.Number, width: Schema.Number });

const ColumnsSchema = Schema.Struct({
  content: BoxSchema,
  panel: BoxSchema,
  properties: BoxSchema,
  propertiesAbove: Schema.Boolean,
});

// The content and properties columns, and the panel they sit in.
const columnsNow = async (browser: Browser) =>
  Schema.decodeUnknownSync(ColumnsSchema)(
    await browser.evaluate(`(() => {
      const box = (selector) => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return { left: rect.left, width: rect.width };
      };
      const content = document.querySelector('[data-slot="detail-content"]');
      const properties = document.querySelector('[data-slot="detail-properties"]');
      return {
        content: box('[data-slot="detail-content"]'),
        panel: box('[data-slot="workspace-main"]'),
        properties: box('[data-slot="detail-properties"]'),
        propertiesAbove:
          properties.getBoundingClientRect().bottom <= content.getBoundingClientRect().top,
      };
    })()`)
  );

describe("a post's page", { serial: true }, () => {
  test("a member writes a draft", async ({ app, browser, screen }) => {
    await confirmedAccount(app.baseUrl, { email: address(), name, password });

    await browser.clearCookies();
    await app.open("/login");
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();

    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");

    await seedChannel(browser, app.baseUrl, workspaceId, handle);
    await app.open(`/${workspaceId}/posts/new`);
    await expect(screen.getByRole("heading", "New post")).toBeVisible();
    await screen.getByLabel(handle).tap();
    await screen.getByRole("textbox", "Text for all channels").fill(text);
    await screen.getByRole("button", "Save as draft").tap();
    await expect(screen.getByText("Draft saved.")).toBeVisible();
  });

  test("opens from the list, its columns side by side in a wide panel and stacked in a narrow one", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    const row = browser.locator('[data-slot="context-menu-trigger"]').first();

    // The list reads the post once it is recorded, a moment after the save.
    await expect
      .poll(
        async () => {
          await app.open(`/${workspaceId}/posts`);

          return await browser
            .locator('[data-slot="context-menu-trigger"]')
            .count();
        },
        { timeout: 30_000 }
      )
      .toBe(1);

    await row.secondaryTap();
    await screen.getByRole("menuitem", "Open the post").tap();

    await expect(browser).toHaveURL(
      new RegExp(`/${workspaceId}/posts/post_[0-9a-f]+$`, "u")
    );
    // The post's code, then its first line, are the page's heading.
    await expect(
      screen.getByRole("heading", /^POST-[0-9A-Z]{4}\s*A synthetic post/u)
    ).toBeVisible();
    await expect(
      screen.getByRole("main").getByText("Its second line.", { exact: false })
    ).toBeVisible();

    // 1440: the panel is 1186px wide, so the columns sit side by side,
    // centred as a pair, 43px apart.
    const wide = await columnsNow(browser);

    expect(wide.content.width).toBe(620);
    expect(wide.properties.width).toBe(363);
    expect(
      wide.properties.left - (wide.content.left + wide.content.width)
    ).toBe(43);

    const before = wide.content.left - wide.panel.left;

    const after =
      wide.panel.left +
      wide.panel.width -
      (wide.properties.left + wide.properties.width);

    expect(Math.abs(before - after)).toBeLessThanOrEqual(1);

    // 1024: the panel is under 800px, so one column holds the properties,
    // then the content.
    await browser.setViewport({ height: 900, width: 1024 });
    const narrow = await columnsNow(browser);

    expect(narrow.panel.width).toBeLessThanOrEqual(800);
    expect(narrow.propertiesAbove).toBe(true);
    expect(narrow.content.left).toBe(narrow.properties.left);
    expect(narrow.content.width).toBeLessThanOrEqual(620);
  });

  test("⋯ → Duplicate copies the post and opens the copy", async ({
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    const from = await browser.url();

    await screen.getByRole("button", "More actions").tap();
    await screen.getByRole("menuitem", "Duplicate").tap();

    await expect(
      screen.getByText("A copy was made as a draft.", { exact: false })
    ).toBeVisible();
    await expect
      .poll(async () => await browser.url(), { timeout: 15_000 })
      .not.toBe(from);
    await expect(browser).toHaveURL(
      new RegExp(`/${workspaceId}/posts/post_[0-9a-f]+$`, "u")
    );
  });

  test("Cancel the post asks first, on its safe answer, and Escape gives focus back to ⋯", async ({
    browser,
    screen,
  }) => {
    const more = screen.getByRole("button", "More actions");
    const confirm = screen.getByRole("alertdialog", "Cancel this post?");

    const status = screen
      .getByRole("complementary", "Properties")
      .getByText("Scheduled", { exact: true });

    // Schedule the copy, so it can be cancelled.
    await screen.getByRole("button", "Scheduled for: Not scheduled").tap();
    await screen.getByLabel("When").fill("2031-06-02T10:30");
    await screen.getByRole("button", "Schedule").tap();
    await expect(status).toBeVisible({ timeout: 15_000 });
    // Focus moves to the post's new time, which took the button's place.
    await expect(screen.getByRole("group", /^Scheduled for: /u)).toBeFocused();

    await more.tap();
    await screen.getByRole("menuitem", "Cancel the post").tap();

    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole("button", "Keep it")).toBeFocused();

    await browser.keyboard.press("Escape");
    await expect(confirm).toBeHidden();
    await expect(more).toBeFocused();
    // Nothing was cancelled.
    await expect(status).toBeVisible();
  });

  test("⌘Enter in the composer posts a comment", async ({ screen }) => {
    const composer = screen.getByRole("textbox", "Your comment");
    const comment = "A synthetic comment sent from the keyboard.";

    await composer.fill(comment);
    // Ctrl+Enter, which the composer takes as ⌘Enter does on a Mac.
    await composer.press("Control+Enter");

    await expect(screen.getByText(comment)).toBeVisible({ timeout: 15_000 });
    await expect(composer).toHaveValue("");
  });
});
