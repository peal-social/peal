import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { settled } from "./support/settled.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// End-to-end smoke journeys across the Effect UI pages wired into peal-web:
// tags, signatures, agent skills, calendar/import views, analytics, inbox,
// studio editor, webhooks, and ads.
const run = randomUUID();
const password = "synthetic wired workflows password";

let workspaceId = "";

describe("wired workspace workflows", { serial: true }, () => {
  test("signs in and opens a seeded workspace", async ({
    app,
    browser,
    screen,
  }) => {
    const email = credentials
      .user("member")
      .username.replace("@", `+${run}-wired@`);

    await confirmedAccount(app.baseUrl, {
      email,
      name: "Sam Example",
      password,
    });
    await app.open("/login");
    await screen.getByLabel("Email").fill(email);
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();

    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");

    await seedChannel(
      browser,
      app.baseUrl,
      workspaceId,
      "@studio@social.example"
    );
  });

  test("switches posts calendar layout and opens CSV import", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}/posts?layout=calendar`);
    await expect
      .poll(async () => await browser.evaluate<boolean>(settled), {
        timeout: 20_000,
      })
      .toBe(true);
    await expect(screen.getByRole("main")).toBeVisible();

    await app.open(`/${workspaceId}/posts/import`);
    await expect
      .poll(async () => await browser.evaluate<boolean>(settled), {
        timeout: 20_000,
      })
      .toBe(true);
    await expect(screen.getByRole("main")).toBeVisible();
    // Single uiFileDrop picker (zero duplicate visible <input type="file">).
    await expect(browser.locator('[data-slot="file-drop"]')).toHaveCount(1);
    await expect(browser.locator('input[type="file"]')).toHaveCount(0);

    // On 390×844 mobile, account ID tokens wrap cleanly with zero horizontal overflow.
    await browser.setViewport({ height: 844, width: 390 });

    const overflow = await browser.evaluate<boolean>(
      `document.documentElement.scrollWidth > document.documentElement.clientWidth`
    );

    expect(overflow).toBe(false);
    await browser.setViewport({ height: 900, width: 1280 });
  });

  test("creates a personal agent skill in settings", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}/settings/agent`);
    await expect
      .poll(async () => await browser.evaluate<boolean>(settled), {
        timeout: 20_000,
      })
      .toBe(true);

    // The person's own Agent settings open in the settings dialog.
    const main = screen.getByRole("dialog", "Agent");

    await main.getByLabel("Name").fill("release-summary");
    await main
      .getByLabel("Instructions")
      .fill("Write a concise two-sentence changelog note.");
    await main.getByRole("button", "Save").tap();

    await expect(main.getByText("release-summary")).toBeVisible();
  });

  test("loads analytics, inbox, studio editor, webhooks, and ads cleanly", async ({
    app,
    browser,
    screen,
  }) => {
    const visitEach = async (paths: readonly string[]): Promise<void> => {
      const [path, ...rest] = paths;

      if (path === undefined) {
        return;
      }

      await app.open(`/${workspaceId}${path}`);
      await expect
        .poll(async () => await browser.evaluate<boolean>(settled), {
          timeout: 20_000,
        })
        .toBe(true);
      await expect(screen.getByRole("main")).toBeVisible();

      if (path === "/editor") {
        // Empty workspace (0 media files): stage holds the single Go to Media CTA,
        // without a competing Add from library button or side-pane CTA.
        await expect(
          screen.getByRole("main").getByRole("link", "Go to Media")
        ).toHaveCount(1);
        await expect(
          screen.getByRole("main").getByRole("button", "Add from library")
        ).toHaveCount(0);
      }

      if (path === "/ads") {
        // Empty Ads hides the view bar so the page empty state holds the sole Connect CTAs.
        await expect(browser.locator('[data-slot="view-bar"]')).toHaveCount(0);
      }

      await visitEach(rest);
    };

    await visitEach([
      "/analytics",
      "/inbox",
      "/editor",
      "/ads",
      "/settings/webhooks",
      "/settings/security",
      "/settings/queues",
      "/settings/follow-ups",
    ]);
  });
});
