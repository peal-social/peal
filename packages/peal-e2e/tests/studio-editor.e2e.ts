import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { seedImage } from "./support/media.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The Studio editor (DESIGN.md, Studio editor): the format in the view bar,
// text from its popover, a shape from the tool row, the Generate popover,
// a file from the library pane and Export's enabled state; the library
// beside the canvas in a wide panel and a sheet in a narrow one. Nothing
// here exports: an export starts a paid render, so the test checks only
// that the button is ready (the unit tests check that its request carries
// no prompt).
const run = randomUUID();
const name = "Robin Example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-editor@`);

// Synthetic, like the address.
const password = "synthetic studio editor journey password";

let workspaceId = "";
let imageId = "";

const BoxSchema = Schema.Struct({ left: Schema.Number, width: Schema.Number });

const LayoutSchema = Schema.Struct({
  library: Schema.NullOr(BoxSchema),
  panel: BoxSchema,
});

// The library pane (null while it is hidden) and the panel it sits in.
const layoutNow = async (browser: Browser) =>
  Schema.decodeUnknownSync(LayoutSchema)(
    await browser.evaluate(`(() => {
      const box = (element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, width: rect.width };
      };
      const library = document.querySelector('[data-slot="studio-library"]');
      return {
        library: library === null || library.getClientRects().length === 0 ? null : box(library),
        panel: box(document.querySelector('[data-slot="workspace-main"]')),
      };
    })()`)
  );

describe("the Studio editor", { serial: true }, () => {
  test("a member opens the editor with a file in the library", async ({
    app,
    browser,
    screen,
  }) => {
    await confirmedAccount(app.baseUrl, { email: address(), name, password });

    await browser.clearCookies();
    await app.open("/login");
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();

    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");

    imageId = await seedImage(
      browser,
      app.baseUrl,
      workspaceId,
      "Harbour at dawn.png",
      "The harbour at dawn"
    );

    await browser.setViewport({ height: 900, width: 1440 });
    await app.open(`/${workspaceId}/editor`);
    await expect(screen.getByRole("heading", "Add files")).toBeVisible();
    await expect(screen.getByRole("button", "Export video")).toBeDisabled();
  });

  test("the library sits beside the canvas at 1440 and becomes a sheet at 800", async ({
    browser,
    screen,
  }) => {
    const wide = await layoutNow(browser);

    expect(wide.library?.width).toBe(363);
    expect(
      Math.round((wide.library?.left ?? 0) + (wide.library?.width ?? 0))
    ).toBe(Math.round(wide.panel.left + wide.panel.width));

    // Wider than 800px, "Add from library" moves focus to the pane.
    await screen.getByRole("button", "Add from library").tap();
    await expect(screen.getByRole("complementary", "Library")).toBeFocused();

    await browser.setViewport({ height: 900, width: 800 });
    const narrow = await layoutNow(browser);

    expect(narrow.library).toBeNull();

    const pill = screen.getByRole("button", "Library");

    await pill.tap();
    const sheet = screen.getByRole("dialog", "Library");

    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByRole("button", `Add “Image · ${imageId}”`)
    ).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(pill).toBeFocused();

    // The empty state's button opens the same sheet; the first clip added
    // from it takes the button away, so focus moves to the list of clips.
    const addFromLibrary = screen.getByRole("button", "Add from library");

    await addFromLibrary.tap();
    await expect(addFromLibrary).toHaveAttribute("aria-expanded", "true");
    await sheet.getByRole("button", `Add “Image · ${imageId}”`).tap();
    await expect(sheet).toBeHidden();
    await expect(screen.getByRole("list", "Clips")).toBeFocused();

    await screen.getByRole("button", `Remove “Image · ${imageId}”`).tap();
    await expect(screen.getByRole("heading", "Add files")).toBeVisible();

    await browser.setViewport({ height: 900, width: 1440 });
  });

  test("changes the format", async ({ screen }) => {
    await screen.getByRole("combobox", "Format").tap();
    await screen.getByRole("option", "9:16 · Portrait").tap();

    await expect(screen.getByRole("combobox", "Format")).toHaveText(
      "9:16 · Portrait"
    );
  });

  test("adds text from its popover, focus in its field and back on its pill", async ({
    browser,
    screen,
  }) => {
    const pill = screen.getByRole("button", "Add text");

    await pill.tap();
    await expect(screen.getByLabel("Your text")).toBeFocused();
    await browser.keyboard.press("Escape");
    await expect(pill).toBeFocused();

    await pill.tap();
    await screen.getByLabel("Your text").fill("Spring menu at the harbour");
    await browser.keyboard.press("Enter");

    await expect(
      screen.getByRole("button", "Remove “Spring menu at the harbour”")
    ).toBeVisible();
    await expect(pill).toBeFocused();
    await expect(screen.getByRole("button", "Export video")).toBeEnabled();
  });

  test("adds a shape from the tool row", async ({ screen }) => {
    await screen.getByRole("button", "Add a rectangle").tap();

    await expect(
      screen.getByRole("button", "Remove “Rectangle”")
    ).toBeVisible();
  });

  test("opens Generate, whose clip waits for a picture and holds the export", async ({
    screen,
  }) => {
    await screen
      .getByRole("toolbar", "Tools")
      .getByRole("button", "Generate")
      .tap();
    await expect(screen.getByLabel("Prompt")).toBeFocused();
    await screen.getByLabel("Prompt").fill("A lighthouse at dusk");
    await screen.getByRole("button", "Generate an image").tap();

    await expect(
      screen.getByText(
        "Generate or delete the AI clips that have no picture yet",
        {
          exact: false,
        }
      )
    ).toBeVisible();
    await expect(screen.getByRole("button", "Export video")).toBeDisabled();

    await screen.getByRole("button", "Remove “A lighthouse at dusk”").tap();
    await expect(screen.getByRole("button", "Export video")).toBeEnabled();
  });

  test("adds a file from the library pane", async ({ screen }) => {
    await screen.getByRole("button", `Add “Image · ${imageId}”`).tap();

    await expect(
      screen.getByRole("button", `Remove “Image · ${imageId}”`)
    ).toBeVisible();
    await expect(screen.getByRole("button", "Export video")).toBeEnabled();
  });
});
