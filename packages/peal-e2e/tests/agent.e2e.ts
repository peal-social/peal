import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { emailedLink } from "./support/mailpit.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// A member opens the agent, which the run's server answers with its own
// text model (the local entry's, in memory), and the panel opens, minimizes
// and closes from the bottom bar. On the agent's page a suggestion fills the
// composer without sending; the person sends it, "New chat" comes back to
// an empty composer, and a long French suggestion stays inside its row.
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

  test("fills the composer from a suggestion, never sending it", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}/agent`);
    const composer = screen.getByRole("textbox", "Message to Peal");
    const send = screen.getByRole("button", "Send");

    await expect(screen.getByRole("heading", "Welcome to Peal")).toBeVisible();
    await expect(send).toBeDisabled();

    await screen.getByRole("button", /^Check this week/u).tap();
    await expect(composer).toHaveValue(
      "What's scheduled this week, and which days have nothing going out?"
    );
    // Filling it sent nothing: the page is still the new chat's.
    await expect(browser).toHaveURL(`/${workspaceId}/agent`);
    await expect(send).toBeEnabled();
  });

  test("sends the message and opens its chat, then starts a new one", async ({
    browser,
    screen,
  }) => {
    await screen.getByRole("button", "Send").tap();
    await expect
      .poll(async () => await browser.url(), { timeout: 15_000 })
      .toMatch(new RegExp(`/${workspaceId}/agent/[^/]+$`, "u"));
    await expect(
      screen
        .getByRole("main")
        .getByText(
          "What's scheduled this week, and which days have nothing going out?"
        )
    ).toBeVisible();

    // The chat list lives in the Agent contextual sidebar, with the open chat
    // marked current and "New chat" as the header's compose button.
    const sidebar = screen.getByRole("complementary", "Agent");
    await expect(sidebar.getByText("Agent", { exact: true })).toBeVisible();

    const activeRow = browser.locator(
      '[data-slot="context-sidebar"] [data-slot="sidebar-item"][aria-current="page"]'
    );

    await expect(activeRow).toHaveCount(1);
    await expect(browser.locator("select")).toHaveCount(0);

    // The active chat pill spans the full 220px sidebar body width (no inline
    // action buttons stealing horizontal space).
    const activeRowWidth = await browser.evaluate<number>(
      `Math.round(document.querySelector('[data-slot="context-sidebar"] [data-slot="sidebar-item"][aria-current="page"]').getBoundingClientRect().width)`
    );

    expect(activeRowWidth).toBeGreaterThanOrEqual(200);

    // The row's ⋯ menu toggles Favourite -> Remove from favourites.
    const rowMenuBtn = sidebar
      .getByRole("button", /^More actions for /u)
      .first();

    await rowMenuBtn.tap();
    await screen.getByRole("menuitem", "Favourite").tap();
    await rowMenuBtn.tap();
    await expect(
      screen.getByRole("menuitem", "Remove from favourites")
    ).toBeVisible();
    await browser.keyboard.press("Escape");

    // "New chat" starts over: a draft written in this chat stays behind.
    const composer = screen.getByRole("textbox", "Message to Peal");
    await composer.fill("A draft I leave behind.");
    await sidebar.getByRole("button", "New chat").tap();
    await expect(browser).toHaveURL(`/${workspaceId}/agent`);
    await expect(composer).toHaveValue("");
  });

  test("at 800px the header's menu opens the chat list in the drawer; choosing a chat closes it and opens it in the panel", async ({
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 800 });
    await screen.getByRole("button", "Open the menu").tap();

    const drawer = screen.getByRole("dialog", "Agent");
    await expect(drawer.getByRole("button", "New chat")).toBeVisible();

    const chatLink = drawer
      .getByRole("navigation", "Recent chats")
      .getByRole("link")
      .first();

    await expect(chatLink).toBeVisible();
    await chatLink.tap();

    await expect(drawer).toBeHidden();
    await expect
      .poll(async () => await browser.url(), { timeout: 15_000 })
      .toMatch(new RegExp(`/${workspaceId}/agent/[^/]+$`, "u"));

    await screen.getByRole("button", "Open the menu").tap();
    await drawer.getByRole("button", "New chat").tap();
    await expect(drawer).toBeHidden();
    await expect(browser).toHaveURL(`/${workspaceId}/agent`);
    await browser.setViewport({ height: 900, width: 1440 });
  });

  test("deleting a chat closes its confirm if the sidebar collapses, and moves focus to New chat when the last chat goes", async ({
    browser,
    screen,
  }) => {
    const sidebar = screen.getByRole("complementary", "Agent");

    const rowMenuBtn = sidebar
      .getByRole("button", /^More actions for /u)
      .first();

    // Open the delete confirm, narrow to <= 880px -> dialog unmounts and
    // releases inert so the page is never trapped behind a display:none aside.
    await rowMenuBtn.tap();
    await screen.getByRole("menuitem", "Delete").tap();
    await expect(
      screen.getByRole("alertdialog", "Delete this chat?")
    ).toBeVisible();
    await browser.setViewport({ height: 900, width: 800 });
    await expect(browser.locator('[role="alertdialog"]')).toHaveCount(0);
    await expect(screen.getByRole("button", "Open the menu")).toBeVisible();
    await browser.setViewport({ height: 900, width: 1440 });
    await expect(
      screen.getByRole("alertdialog", "Delete this chat?")
    ).toBeHidden();

    // Confirming deletion of the last chat moves focus to New chat.
    await rowMenuBtn.tap();
    await screen.getByRole("menuitem", "Delete").tap();
    await screen
      .getByRole("alertdialog", "Delete this chat?")
      .getByRole("button", "Delete")
      .tap();
    await expect(sidebar.getByRole("button", "New chat")).toBeFocused({
      timeout: 15_000,
    });
  });

  test("keeps a long French suggestion inside its row at 1024 and 390", async ({
    browser,
    screen,
  }) => {
    // The longest suggestion a translation could give, synthetic French text
    // in the first row, measured in the browser's layout: what overflows.
    const overflowingAt = async (viewport: {
      readonly height: number;
      readonly width: number;
    }): Promise<string[]> => {
      await browser.setViewport(viewport);
      await expect(
        screen.getByRole("heading", "Welcome to Peal")
      ).toBeVisible();

      return await browser.evaluate<string[]>(`(() => {
        const row = document.querySelector('[data-slot="agent-suggestion"]');
        const description = row?.querySelector('[data-slot="agent-suggestion-description"]');
        const title = description?.previousElementSibling;
        if (!row || !description || !title) return ["no suggestion row"];
        title.textContent = "Rattraper tous les commentaires en retard de la semaine";
        description.textContent =
          "Retrouver les commentaires de la semaine qui attendent encore une réponse sur Instagram, LinkedIn, Mastodon et Bluesky, du plus ancien au plus récent";
        return [
          ...document.querySelectorAll(
            '[data-slot="agent-suggestion"], [data-slot="agent-suggestion-description"]'
          ),
        ]
          .filter((element) => element.scrollWidth > element.clientWidth)
          .map((element) => element.textContent ?? "");
      })()`);
    };

    expect(await overflowingAt({ height: 768, width: 1024 })).toEqual([]);
    expect(await overflowingAt({ height: 844, width: 390 })).toEqual([]);
  });
});
