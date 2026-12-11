import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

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

  // DESIGN.md, Form controls (File drop): files dragged over the drop zone
  // turn its border --brand and its fill --brand-tint.
  test("the drop zone takes the brand colours while files are dragged over it", async ({
    browser,
    screen,
  }) => {
    const main = screen.getByRole("main");

    await main.getByRole("button", "Upload media").tap();
    await expect(browser.locator('[data-slot="file-drop"]')).toBeVisible();

    const Looks = Schema.Struct({
      background: Schema.String,
      border: Schema.String,
      brand: Schema.String,
      tint: Schema.String,
    });

    const looksNow = async (drag: "enter" | "leave" | null) =>
      Schema.decodeUnknownSync(Looks)(
        await browser.evaluate(`(() => {
          const zone = document.querySelector('[data-slot="file-drop"]');
          const drag = ${JSON.stringify(drag)};
          if (drag !== null) {
            const data = new DataTransfer();
            data.items.add(new File(["synthetic"], "synthetic.png", { type: "image/png" }));
            zone.dispatchEvent(new DragEvent("drag" + drag, { bubbles: true, cancelable: true, dataTransfer: data }));
          }
          const probe = document.createElement("div");
          probe.style.color = "var(--brand)";
          probe.style.backgroundColor = "var(--brand-tint)";
          document.body.append(probe);
          const probed = getComputedStyle(probe);
          const looks = {
            brand: probed.color,
            tint: probed.backgroundColor,
          };
          probe.remove();
          const style = getComputedStyle(zone);
          return { ...looks, background: style.backgroundColor, border: style.borderTopColor };
        })()`)
      );

    const rest = await looksNow(null);
    expect(rest.border).not.toBe(rest.brand);

    await looksNow("enter");
    await expect(browser.locator('[data-slot="file-drop"]')).toHaveAttribute(
      "data-drag-over",
      ""
    );
    // The colours fade in: read them once the transition has ended.
    await expect
      .poll(async () => {
        const looks = await looksNow(null);

        return looks.border === looks.brand && looks.background === looks.tint;
      })
      .toBe(true);

    await looksNow("leave");
    await expect
      .poll(
        async () =>
          await browser.evaluate(
            "document.querySelector('[data-slot=file-drop]').hasAttribute('data-drag-over')"
          )
      )
      .toBe(false);
  });

  test("below 1024px the media inspector opens as a modal bottom sheet, traps focus, and Escape dismisses even from the alt-text textarea", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 844, width: 390 });
    await app.open(`/${workspaceId}/media`);

    const card = browser.locator('[data-slot="media-card"]').first();
    await expect(card).toBeVisible();
    await card.tap();

    const inspector = browser.locator('[data-slot="inspector-pane"]');
    await expect(inspector).toBeVisible();
    await expect(inspector).toHaveAttribute("role", "dialog");
    await expect(inspector).toHaveAttribute("aria-modal", "true");
    await expect(inspector).toHaveAttribute("data-side", "bottom");

    const focusInside = await browser.evaluate<boolean>(
      `document.querySelector('[data-slot="inspector-pane"]').contains(document.activeElement)`
    );

    expect(focusInside).toBe(true);

    // Typing inside the alt-text textarea and pressing Escape closes the modal
    // sheet immediately and restores focus to the card that opened it.
    const altInput = screen.getByLabel("Description");
    await expect(altInput).toBeVisible();
    await altInput.fill("Harbour at dawn");
    await expect(altInput).toBeFocused();

    await browser.keyboard.press("Escape");
    await expect(inspector).toBeHidden();
    await expect(card).toBeFocused();
    expect(
      await browser.evaluate<boolean>(
        `document.querySelector('[data-slot="workspace-main"]')?.closest('[inert]') !== null`
      )
    ).toBe(false);
  });
});
