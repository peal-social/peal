import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import type { Screen } from "e2e";

import { seedChannel } from "./support/channels.ts";
import { emailedLink } from "./support/mailpit.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// A member imports posts from a CSV file, in one browser: a file whose
// row names a channel the workspace does not have is refused, with nothing
// to import; a file of one row next year is checked, imported, and its post
// cancelled, so nothing goes out. The module loads again for each attempt,
// so a retry signs up under a new address.
const run = randomUUID();
const name = "Kim Example";
const handle = "@imported@social.example";
const text = "A field note scheduled from a file.";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-import@`);

const password = () => credentials.user("member").password;

// The files the run writes, under the ignored output folder.
const files = path.join(import.meta.dirname, "..", ".e2e", "csv-import");

const csvFile = async (file: string, rows: readonly string[]) => {
  const written = path.join(files, `${run}-${file}`);

  await mkdir(files, { recursive: true });
  await writeFile(
    written,
    ["text,social_accounts,at,time_zone", ...rows, ""].join("\n")
  );

  return written;
};

// Next year, so the row is never in the past whenever the test runs.
const nextYear = String(new Date().getUTCFullYear() + 1);

let workspaceId = "";

const cancelOpenPost = async (screen: Screen) => {
  await expect(screen.getByRole("heading", "Scheduled post")).toBeVisible();
  await screen.getByRole("button", "Cancel the post").tap();
  await screen
    .getByRole("dialog", "Cancel this post?")
    .getByRole("button", "Cancel the post")
    .tap();
  await expect(
    screen.getByRole("region", "Notifications").getByText("Post cancelled.")
  ).toBeVisible();
};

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

    // The confirmation link signs the member in.
    await browser.goto(
      await emailedLink(address(), "Confirm your email for Peal")
    );
    // The link's page confirms nothing until asked: it posts the token.
    await screen.getByRole("button", "Confirm my address").tap();
    await expect(screen.getByRole("heading", "Email confirmed")).toBeVisible();

    await app.open("/");
    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");
  });

  test("opens the import from Posts", async ({ app, browser, screen }) => {
    await app.open(`/${workspaceId}/posts`);
    // The page's actions are in the panel's header.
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

  test("refuses a row whose channel is not the workspace's", async ({
    screen,
  }) => {
    const unknown = "00000000-0000-7000-8000-00000000dead";

    await screen
      .getByLabel("CSV file")
      .setInputFiles(await csvFile("unknown.csv", [`${text},${unknown},now,`]));

    await expect(
      screen.getByText(`These channels are not the workspace’s: ${unknown}.`, {
        exact: false,
      })
    ).toBeVisible();
    await expect(
      screen.getByText("1 row cannot be made, so nothing will be made.", {
        exact: false,
      })
    ).toBeVisible();
    await expect(screen.getByRole("button", "Import 1 post")).toBeHidden();
  });

  // The run's server lives in memory and ends with the run, so a post left
  // scheduled when a test stops goes nowhere.
  test("checks a valid file, imports it and cancels its post", async ({
    app,
    browser,
    screen,
  }) => {
    const channelId = await seedChannel(
      browser,
      app.baseUrl,
      workspaceId,
      handle
    );

    await app.open(`/${workspaceId}/posts/import`);
    await expect(screen.getByText(channelId)).toBeVisible();

    await screen
      .getByLabel("CSV file")
      .setInputFiles(
        await csvFile("valid.csv", [
          `${text},${channelId},${nextYear}-03-02 09:00,Europe/Paris`,
        ])
      );

    await expect(
      screen.getByText("The row is valid.", { exact: false })
    ).toBeVisible();

    await screen.getByRole("button", "Import 1 post").tap();
    await screen
      .getByRole("dialog", "Import these posts?")
      .getByRole("button", "Import")
      .tap();

    await expect(screen.getByText("1 post was made.")).toBeVisible();

    // Nothing goes out: the imported post is cancelled.
    await screen.getByRole("link", "Open the post").tap();
    await cancelOpenPost(screen);
  });
});
