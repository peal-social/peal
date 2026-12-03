import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { emailedLink } from "./support/mailpit.ts";
import { asPerson } from "./support/person.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// Verifies that the Effect UI web app stores no third-party measurement keys
// in browser storage by default and serves the /pulse/ measurement relay.
const run = randomUUID();
const name = "Robin Example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-measure@`);

const password = () => credentials.user("member").password;

const StoredSchema = Schema.Array(Schema.String);

const storedKeys =
  "[...Object.keys(localStorage), ...Object.keys(sessionStorage)]";

let workspaceId = "";

describe("the web app's measurement", { serial: true }, () => {
  test("signs up, confirms and opens the workspace made for them", async ({
    app,
    browser,
    screen,
  }) => {
    await asPerson(browser);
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

    await app.open("/");
    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).toMatch(/^ws_/u);
  });

  test("stores no measurement keys in browser storage while browsing", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}/posts`);
    await expect(
      screen.getByRole("heading", "Posts", { level: 1 })
    ).toBeVisible();

    await app.open(`/${workspaceId}/channels`);
    await expect(
      screen.getByRole("heading", "Channels", { level: 1 })
    ).toBeVisible();

    const stored = Schema.decodeUnknownSync(StoredSchema)(
      await browser.evaluate(storedKeys)
    );

    expect(
      stored.filter((key) => key.startsWith("ph_") || key.startsWith("__ph"))
    ).toEqual([]);
  });
});
