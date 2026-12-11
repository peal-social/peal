import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { seedChannel } from "./support/channels.ts";
import { emailedLink } from "./support/mailpit.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// One new member's first steps, in order, in one browser on Effect UI:
// signs up, confirms email, signs in, browses channels + platform catalogue,
// writes a post and saves it as a draft, and views it in Posts, then
// schedules another from the composer and finds it under Scheduled at its
// time (the browser runs in UTC, see e2e.config.ts).
const run = randomUUID();
const name = "Sam Example";
const handle = "@notes@social.example";
const text = "Our first field note, written once and scheduled from Peal.";
const scheduledText = "Harbour notes go out on the second of June.";

// 10:30 on 2 June next year, always ahead: the field takes it as the
// browser's wall clock, UTC here.
const scheduledFor = new Date(
  Date.UTC(new Date().getUTCFullYear() + 1, 5, 2, 10, 30)
);

const scheduledInput = scheduledFor.toISOString().slice(0, 16);

const scheduledRow = new RegExp(
  `Jun ${String(scheduledFor.getUTCDate())}, 10:30\\sAM`,
  "u"
);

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

  test("schedules a post from the composer", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}/posts/new`);

    await expect(screen.getByRole("heading", "New post")).toBeVisible();
    await screen.getByLabel(handle).tap();
    await screen
      .getByRole("textbox", "Text for all channels")
      .fill(scheduledText);
    await screen.getByLabel("When").fill(scheduledInput);
    await screen.getByRole("button", "Schedule").tap();

    await expect(browser).toHaveURL(
      new RegExp(`/${workspaceId}/posts/post_[0-9a-f]+$`, "u")
    );
    await expect(
      screen.getByText(/^Post scheduled for Jun 2, .*10:30\sAM/u)
    ).toBeVisible();
    await expect(
      screen.getByRole("main").getByText(scheduledText)
    ).toBeVisible();

    // The list reads the post index, which follows the write a moment
    // later, and does not update live: it is opened again until it shows it.
    const listed = screen.getByRole("main").getByText(scheduledRow);

    await expect
      .poll(
        async () => {
          await app.open(`/${workspaceId}/posts?status=scheduled`);

          return await listed.count();
        },
        { timeout: 30_000 }
      )
      .toBe(1);
  });
});
