import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import type { Screen } from "e2e";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The Posts calendar (DESIGN.md, Calendar): its address names the Posts
// page in its header, the toolbar moves between months and switches to a
// week, a day with more posts than it shows opens them all in a popover
// that gives focus back on Escape, an event shows the post's first line
// from the posts' list, its tooltip says it with the channels, and an
// event opens its post. The unit
// tests' host lays nothing out and moves no real focus, so a browser
// checks them here.
const run = randomUUID();
const name = "Sam Example";
const handle = "@calendar@social.example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-calendar@`);

// Synthetic, like the address.
const password = "synthetic calendar journey password";

// Four drafts written today: a month shows three a day, then "+1".
const firstLines = [
  "Calendar post one for the synthetic journey",
  "Calendar post two for the synthetic journey",
  "Calendar post three for the synthetic journey",
  "Calendar post four for the synthetic journey",
] as const;

let workspaceId = "";

// A day's "+N" button.
const moreSelector =
  '[data-slot="calendar-day-cell"] [data-slot="popover-trigger"]';

const monthShown = async (browser: Browser): Promise<string | null> =>
  await browser.evaluate<string | null>(
    `document.querySelector('[data-slot="calendar-title"] time')?.getAttribute("datetime") ?? null`
  );

const cellCount = async (browser: Browser): Promise<number> =>
  await browser.evaluate<number>(
    `document.querySelectorAll('[data-slot="calendar-day-cell"]').length`
  );

// Writes a draft for each line, one after the other, as a member does in
// the composer.
const writeDrafts = async (
  app: { readonly open: (path: string) => Promise<void> },
  screen: Screen,
  lines: readonly string[]
): Promise<void> => {
  const [line, ...rest] = lines;

  if (line === undefined) {
    return;
  }

  await app.open(`/${workspaceId}/posts/new`);
  await expect(screen.getByRole("heading", "New post")).toBeVisible();
  await screen.getByLabel(handle).tap();
  await screen
    .getByRole("textbox", "Text for all channels")
    .fill(`${line}\nIts second line.`);
  await screen.getByRole("button", "Save as draft").tap();
  await expect(screen.getByText("Draft saved.")).toBeVisible();
  await writeDrafts(app, screen, rest);
};

describe("the posts calendar", { serial: true }, () => {
  test("a member writes four drafts", async ({ app, browser, screen }) => {
    await confirmedAccount(app.baseUrl, { email: address(), name, password });

    await browser.clearCookies();
    await app.open("/login");
    await screen.getByLabel("Email").fill(address());
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();

    ({ id: workspaceId } = await openedWorkspace(browser));
    expect(workspaceId).not.toBe("");

    await seedChannel(browser, app.baseUrl, workspaceId, handle);

    await writeDrafts(app, screen, firstLines);
  });

  test("its address names Posts, and the toolbar moves between months", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });

    // The calendar reads the posts once they are recorded, a moment after
    // the saves: today shows three of the four, then "+1".
    await expect
      .poll(
        async () => {
          await app.open(`/${workspaceId}/calendar`);

          return await browser.locator(moreSelector).count();
        },
        { timeout: 30_000 }
      )
      .toBe(1);
    expect(
      await browser
        .locator(
          '[data-slot="calendar-day-events"] [data-slot="calendar-event"]'
        )
        .count()
    ).toBe(3);

    // The location header is the Posts one, never the app's name.
    await expect(screen.getByRole("heading", "Posts")).toBeVisible();
    await expect(screen.getByRole("table")).toBeVisible();
    expect(await cellCount(browser)).toBeGreaterThanOrEqual(35);
    // The chip row of channels is gone: the channel filter is in Filter.
    expect(
      await browser.evaluate<number>(
        `document.querySelectorAll('[data-slot="calendar-channel-filter"]').length`
      )
    ).toBe(0);

    const thisMonth = await monthShown(browser);

    expect(thisMonth).toMatch(/^\d{4}-\d{2}$/u);

    await screen.getByRole("button", "Next month").tap();
    await expect
      .poll(async () => await monthShown(browser))
      .not.toBe(thisMonth);
    await screen.getByRole("button", "Previous month").tap();
    await expect.poll(async () => await monthShown(browser)).toBe(thisMonth);
  });

  test("+1 opens the day's posts, and Escape gives focus back to it", async ({
    browser,
  }) => {
    const more = browser.locator(moreSelector);

    await expect(more).toHaveText("+1");
    await more.tap();

    // Every post of the day, the one the cell had no room for too.
    await expect(
      browser.locator('[data-slot="calendar-event-list"]')
    ).toBeVisible();
    expect(
      await browser
        .locator(
          '[data-slot="calendar-event-list"] [data-slot="calendar-event"]'
        )
        .count()
    ).toBe(4);

    await browser.keyboard.press("Escape");
    await expect(
      browser.locator('[data-slot="calendar-event-list"]')
    ).toBeHidden();
    await expect(more).toBeFocused();
  });

  test("an event shows its post's first line, and its tooltip says it with the channel", async ({
    browser,
    screen,
  }) => {
    const event = browser
      .locator('[data-slot="calendar-day-events"] [data-slot="calendar-event"]')
      .first();

    // The cell holds the first line the posts' list keeps, never the second.
    await expect(event).toHaveText(
      /^Calendar post (?:one|two|three|four) for the synthetic journey$/u
    );

    // Under the pointer its tooltip says the same line, the channel and when.
    await event.hover();
    await expect(screen.getByRole("tooltip")).toBeVisible();
    await expect(
      browser.locator('[data-slot="calendar-event-text"]')
    ).toHaveText(
      /^Calendar post (?:one|two|three|four) for the synthetic journey$/u
    );
    await expect(screen.getByRole("tooltip")).toHaveText(
      /Calendar post .* for the synthetic journey.*@calendar@social\.example · /u
    );
  });

  test("Week shows seven days, and an event opens its post", async ({
    browser,
    screen,
  }) => {
    await screen.getByRole("button", "Week").tap();
    await expect.poll(async () => await cellCount(browser)).toBe(7);
    // The week around today, where the drafts were written.
    await screen.getByRole("button", "Today").tap();

    expect(
      await browser
        .locator(
          '[data-slot="calendar-day-events"] [data-slot="calendar-event"]'
        )
        .count()
    ).toBe(firstLines.length);

    await browser
      .locator('[data-slot="calendar-day-events"] [data-slot="calendar-event"]')
      .first()
      .tap();
    await expect(browser).toHaveURL(
      new RegExp(`/${workspaceId}/posts/post_[0-9a-f]+$`, "u")
    );
    await expect(
      screen.getByRole(
        "heading",
        /^POST-[0-9A-Z]{4}\s*Calendar post (?:one|two|three|four) for the synthetic journey/u
      )
    ).toBeVisible();
  });
});
