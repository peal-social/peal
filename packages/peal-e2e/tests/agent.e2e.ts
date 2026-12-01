import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { emailedLink } from "./support/mailpit.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// A member opens the agent, which the run's server answers with its own
// text model (the local entry's), and the panel opens, minimizes and
// closes from the bottom bar. No test sends a message.
const run = randomUUID();

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-agent@`);

const password = () => credentials.user("member").password;

let workspaceId = "";

describe("the agent", { serial: true }, () => {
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
    // The link's page confirms only once asked, then signs the browser in.
    await screen.getByRole("button", "Confirm my address").tap();
    await expect(screen.getByRole("heading", "Email confirmed")).toBeVisible();

    await app.open("/");
    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");
  });

  test("opens the agent's page, its composer ready for a message", async ({
    app,
    screen,
  }) => {
    await app.open(`/${workspaceId}/agent`);

    const main = screen.getByRole("main");

    // The run's server answers with its own text model, so the agent is
    // on without a provider of the workspace's.
    await expect(main.getByLabel("Message to Peal")).toBeEnabled();
    await expect(
      main.getByRole("region", "Get started with some examples")
    ).toBeVisible();
  });

  test("opens the panel from the bottom bar, minimizes it and closes it", async ({
    screen,
  }) => {
    const panel = screen.getByRole("region", "Peal's agent");

    await screen.getByRole("button", "Agent").tap();
    await expect(panel).toBeVisible();
    await expect(panel.getByText("Welcome to Peal")).toBeVisible();

    await panel.getByRole("button", "Minimize").tap();
    await expect(panel).toBeHidden();

    // A chat nothing was sent in is no tab of the bar: Agent shows it again.
    await expect(screen.getByRole("button", "New chat")).toBeHidden();
    await screen.getByRole("button", "Agent").tap();
    await expect(panel).toBeVisible();

    await panel.getByRole("button", "Close").tap();
    await expect(panel).toBeHidden();
  });
});
