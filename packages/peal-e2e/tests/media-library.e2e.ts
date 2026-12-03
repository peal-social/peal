import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { emailedLink } from "./support/mailpit.ts";
import { seedImage, seedVideo } from "./support/media.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// A member finds a file in the media library by its name, narrows it by
// kind, and clears the search.
const run = randomUUID();
const name = "Sasha Example";
const harbour = "Harbour at dawn.png";
const clip = "Harbour boats.mp4";

const longDescription = "The harbour at dawn, boats still moored. "
  .repeat(40)
  .trim();

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-media@`);

const password = () => credentials.user("member").password;

let workspaceId = "";

describe("a member's media library", { serial: true }, () => {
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

  test("finds a file by its name, whatever its case", async ({
    app,
    browser,
    screen,
  }) => {
    await seedImage(
      browser,
      app.baseUrl,
      workspaceId,
      harbour,
      longDescription
    );
    await seedImage(
      browser,
      app.baseUrl,
      workspaceId,
      "Beach.png",
      "Sand and sea"
    );
    await seedVideo(
      browser,
      app.baseUrl,
      workspaceId,
      "A clip of the harbour's boats",
      clip
    );
    await app.open(`/${workspaceId}/media`);

    const main = screen.getByRole("main");

    await expect(main.getByText("3 files shown.")).toBeVisible();

    await main.getByRole("searchbox", "Search the library").fill("HARBOUR AT");

    await expect(main.getByText("1 file shown.")).toBeVisible();
  });

  test("narrows the search by kind, and clears it", async ({ screen }) => {
    const main = screen.getByRole("main");

    await main.getByRole("searchbox", "Search the library").fill("harbour");
    await expect(main.getByText("2 files shown.")).toBeVisible();

    await main.getByRole("button", "Image").tap();
    await expect(main.getByText("1 file shown.")).toBeVisible();

    await main
      .getByRole("searchbox", "Search the library")
      .fill("nothing here");
    await expect(main.getByText("No matching files")).toBeVisible();
    await expect(main.getByRole("button", "Clear the search")).toBeVisible();
    await main.getByRole("button", "Clear the search").tap();

    await expect(main.getByText("3 files shown.")).toBeVisible();
  });
});
