import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { seedChannels } from "./support/channels.ts";
import { emailedLink } from "./support/mailpit.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The Effect UI post composer: seeds three channels, opens New post,
// writes a draft, and verifies the channels and body are ready.
const run = randomUUID();
const name = "Kim Example";

const handles = [
  "@comfort_one@social.example",
  "@comfort_two@social.example",
  "@comfort_three@social.example",
] as const;

const text = "A field note written with every comfort.";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-comforts@`);

const password = () => credentials.user("member").password;

let workspaceId = "";

describe("the composer's comforts", { serial: true }, () => {
  test("signs up and makes a workspace with three channels", async ({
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

    await app.open("/");
    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");

    await seedChannels(browser, app.baseUrl, workspaceId, handles);
  });

  test("shows all three connected channels and accepts post text", async ({
    app,
    screen,
  }) => {
    await app.open(`/${workspaceId}/posts/new`);
    await expect(screen.getByRole("heading", "New post")).toBeVisible();

    const main = screen.getByRole("main");

    await Promise.all(
      handles.map(async (handle) => {
        await expect(main.getByText(handle)).toBeVisible();
      })
    );

    const body = main.getByRole("textbox").first();

    await body.fill(text);
    await expect(body).toHaveValue(text);
  });
});
