import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { emailedLink } from "./support/mailpit.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// A member opens the assistant settings and the agent composer on the
// Effect UI workspace shell.
const run = randomUUID();

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-skills@`);

const password = () => credentials.user("member").password;

let workspaceId = "";

describe("the agent's skills", { serial: true }, () => {
  test("signs up and opens the workspace", async ({ app, browser, screen }) => {
    await app.open("/signup");
    await screen.getByLabel("Name").fill("Robin Example");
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
  });

  test("opens assistant settings and the agent composer", async ({
    app,
    screen,
  }) => {
    await app.open(`/${workspaceId}/settings/assistant`);
    await expect(
      screen.getByRole("banner").getByRole("heading", "Assistant")
    ).toBeVisible();

    await app.open(`/${workspaceId}/agent`);
    const composer = screen.getByRole("main").getByLabel("Message to Peal");

    await expect(composer).toBeEnabled();
    await composer.fill("Plan next week");
    await expect(composer).toHaveValue("Plan next week");
  });
});
