import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The Posts list's rows (DESIGN.md, Data lists; INTERACTIONS.md, Posts
// List): j and k move keyboard focus from row to row and the focused row
// draws the cursor's ring on its highlight, x selects the row, Escape clears
// the selection. The unit tests' host moves no real focus and draws no
// ::before, so a browser checks them here.
const run = randomUUID();
const name = "Sam Example";
const handle = "@rows@social.example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-rows@`);

// Synthetic, like the address.
const password = "synthetic rows journey password";

const drafts = [
  "A first synthetic draft for the rows journey.",
  "A second synthetic draft for the rows journey.",
] as const;

let workspaceId = "";

const RowsSchema = Schema.Struct({
  focusedIndex: Schema.Number,
  rows: Schema.Array(
    Schema.Struct({
      height: Schema.Number,
      highlightLeft: Schema.String,
      highlightRight: Schema.String,
      ring: Schema.String,
      top: Schema.Number,
    })
  ),
});

// The rows' boxes, their highlight's inset and ring, and which one has focus.
const rowsNow = async (browser: Browser) =>
  Schema.decodeUnknownSync(RowsSchema)(
    await browser.evaluate(`(() => {
      const rows = [...document.querySelectorAll('[data-slot="data-row"]')];
      return {
        focusedIndex: rows.indexOf(document.activeElement),
        rows: rows.map((row) => {
          const box = row.getBoundingClientRect();
          const before = getComputedStyle(row, "::before");
          return {
            height: box.height,
            highlightLeft: before.left,
            highlightRight: before.right,
            ring: before.boxShadow,
            top: box.top,
          };
        }),
      };
    })()`)
  );

// The light theme's --brand-focus, #415eee, as the browser computes it.
const focusRing = "rgb(65, 94, 238) 0px 0px 0px 1px inset";

describe("the posts list's rows", { serial: true }, () => {
  test("a member writes two drafts", async ({ app, browser, screen }) => {
    await confirmedAccount(app.baseUrl, {
      email: address(),
      name,
      password,
    });

    await browser.clearCookies();
    await app.open("/login");
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();

    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");

    await seedChannel(browser, app.baseUrl, workspaceId, handle);

    // One after the other, as a member writes them.
    const wrote = async (text: string) => {
      await app.open(`/${workspaceId}/posts/new`);
      await expect(screen.getByRole("heading", "New post")).toBeVisible();
      await screen.getByLabel(handle).tap();
      await screen.getByRole("textbox", "Text for all channels").fill(text);
      await screen.getByRole("button", "Save as draft").tap();
      await expect(screen.getByText("Draft saved.")).toBeVisible();
    };

    await wrote(drafts[0]);
    await wrote(drafts[1]);
  });

  test("rows are 44px apart, their highlight inset 8px; j and k move focus and the ring, x selects and Escape clears", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    const list = screen.getByRole("listbox", "All posts");
    const rows = list.getByRole("option");

    // The list reads the posts once they are recorded, a moment after the
    // save: open it again until both drafts show.
    await expect
      .poll(
        async () => {
          await app.open(`/${workspaceId}/posts`);

          return await rows.count();
        },
        { timeout: 30_000 }
      )
      .toBe(2);

    const rest = await rowsNow(browser);
    const [first, second] = rest.rows;

    expect(first?.height).toBe(44);
    expect((second?.top ?? 0) - (first?.top ?? 0)).toBe(44);
    expect(first?.highlightLeft).toBe("8px");
    expect(first?.highlightRight).toBe("8px");
    expect(first?.ring).toBe("none");

    // j puts keyboard focus on the first row, which draws the ring.
    await browser.keyboard.press("j");
    await expect(list).toHaveAttribute("data-modality", "keyboard");
    await expect(rows.nth(0)).toBeFocused();
    const firstFocused = await rowsNow(browser);
    expect(firstFocused.rows[0]?.ring).toBe(focusRing);

    await browser.keyboard.press("j");
    await expect(rows.nth(1)).toBeFocused();

    const moved = await rowsNow(browser);
    expect(moved.focusedIndex).toBe(1);
    expect(moved.rows[1]?.ring).toBe(focusRing);
    expect(moved.rows[0]?.ring).toBe("none");

    await browser.keyboard.press("k");
    await expect(rows.nth(0)).toBeFocused();

    // x selects the row under the cursor; Escape clears the selection and
    // keeps the cursor where it was.
    await browser.keyboard.press("x");
    await expect(rows.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(rows.nth(0).getByRole("checkbox")).toHaveAttribute(
      "aria-checked",
      "true"
    );
    const selected = await rowsNow(browser);
    expect(selected.rows[0]?.ring).toBe(focusRing);

    await browser.keyboard.press("Escape");
    await expect(rows.nth(0)).toHaveAttribute("aria-selected", "false");
    await expect(rows.nth(0)).toBeFocused();
  });
});
