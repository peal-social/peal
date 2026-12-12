import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The Analytics board (DESIGN.md, Analytics widgets): a widget's period
// select redraws its range, Engagement over time switches to its table and
// back, the export still downloads, and a widget's header is one line from a
// 480px card while a narrower card keeps its ⋯ on the title's line; in
// French at 1100px no title, range or the organic notice is cut. The unit
// tests' host lays nothing out, so a browser checks the geometry here.
const run = randomUUID();
const name = "Sam Example";
const handle = "@analytics@social.example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-analytics@`);

// Synthetic, like the address.
const password = "synthetic analytics journey password";

let workspaceId = "";

const HeaderSchema = Schema.Struct({
  controlsTop: Schema.Number,
  menuTop: Schema.Number,
  titleTop: Schema.Number,
  width: Schema.Number,
});

// The header of the widget titled `title`: where its title, its selects and
// its ⋯ sit, and the card's width.
const headerOf = async (browser: Browser, title: string) =>
  Schema.decodeUnknownSync(HeaderSchema)(
    await browser.evaluate(`(() => {
      const card = [...document.querySelectorAll('[data-slot="widget-card"]')].find(
        (each) => each.querySelector('[data-slot="widget-title"]')?.textContent === ${JSON.stringify(title)},
      );
      const top = (slot) => card.querySelector('[data-slot="' + slot + '"]').getBoundingClientRect().top;
      return {
        controlsTop: top("widget-controls"),
        menuTop: top("widget-menu"),
        titleTop: top("widget-title"),
        width: card.getBoundingClientRect().width,
      };
    })()`)
  );

describe("the analytics board", { serial: true }, () => {
  test("a member with a channel opens Analytics", async ({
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

    await seedChannel(browser, app.baseUrl, workspaceId, handle);
    await browser.setViewport({ height: 900, width: 1440 });
    await app.open(`/${workspaceId}/analytics`);
    await expect(screen.getByRole("heading", "Top posts")).toBeVisible({
      timeout: 20_000,
    });
  });

  test("a wide widget's header is one line; a narrow one keeps its ⋯ beside the title", async ({
    browser,
  }) => {
    const wide = await headerOf(browser, "Top posts");

    expect(wide.width).toBeGreaterThanOrEqual(480);
    expect(Math.abs(wide.controlsTop - wide.titleTop)).toBeLessThanOrEqual(1);
    expect(Math.abs(wide.menuTop - wide.titleTop)).toBeLessThanOrEqual(1);

    // One column of the four-column board at 1440 is under 480px.
    const narrow = await headerOf(browser, "Followers");

    expect(narrow.width).toBeLessThan(480);
    expect(Math.abs(narrow.menuTop - narrow.titleTop)).toBeLessThanOrEqual(1);
    expect(narrow.controlsTop).toBeGreaterThan(narrow.titleTop);
  });

  test("view-bar 7d/30d/90d updates widgets consistently, narrow 1280×800 controls stay on one line, and duplicate Export widget is absent", async ({
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 800, width: 1280 });

    // Paired period + channel selects in narrow 1-column cards stay on one horizontal line
    // and never overflow the card right edge at 1280×800.
    const controlsLayout = Schema.decodeUnknownSync(
      Schema.Struct({
        aligned: Schema.Boolean,
        noCardOverflow: Schema.Boolean,
        triggersInsideCard: Schema.Boolean,
      })
    )(
      await browser.evaluate(`(() => {
        const cards = ["Followers", "Engagement"].map((title) =>
          [...document.querySelectorAll('[data-slot="widget-card"]')].find(
            (each) => each.querySelector('[data-slot="widget-title"]')?.textContent === title,
          ),
        );
        return {
          aligned: cards.every((card) => {
            const triggers = [...card.querySelectorAll('[data-slot="widget-controls"] [data-slot="select-trigger"]')];
            return triggers.length === 2 &&
              Math.abs(triggers[0].getBoundingClientRect().top - triggers[1].getBoundingClientRect().top) <= 1;
          }),
          noCardOverflow: cards.every((card) => card.scrollWidth <= card.clientWidth),
          triggersInsideCard: cards.every((card) => {
            const triggers = [...card.querySelectorAll('[data-slot="widget-controls"] [data-slot="select-trigger"]')];
            return triggers.length === 2 &&
              triggers[triggers.length - 1].getBoundingClientRect().right <= card.getBoundingClientRect().right;
          }),
        };
      })()`)
    );

    expect(controlsLayout).toEqual({
      aligned: true,
      noCardOverflow: true,
      triggersInsideCard: true,
    });

    // Single-metric widget cards do not repeat the card title inside widget-metric.
    const repeatedLabel = await browser.evaluate<boolean>(`(() => {
      const card = [...document.querySelectorAll('[data-slot="widget-card"]')].find(
        (each) => each.querySelector('[data-slot="widget-title"]')?.textContent === "Followers",
      );
      const metric = card.querySelector('[data-slot="widget-metric"]');
      return metric !== null && metric.textContent.includes("Followers");
    })()`);

    expect(repeatedLabel).toBe(false);

    // Clicking 7d in the view bar updates every compatible dashboard widget.
    await screen.getByRole("button", "7d").tap();
    await expect(screen.getByRole("combobox", "Followers — Period")).toHaveText(
      "Last 7 days"
    );
    await expect(
      screen.getByRole("combobox", "Engagement — Period")
    ).toHaveText("Last 7 days");

    // Reset back to 30d so subsequent assertions start from the 30-day default.
    await screen.getByRole("button", "30d").tap();
    await expect(screen.getByRole("combobox", "Followers — Period")).toHaveText(
      "Last 30 days"
    );

    // Add widgets drawer does not offer a duplicate Export widget.
    await screen.getByRole("button", "Add widgets").tap();
    await expect(screen.getByRole("button", "Add Export")).toHaveCount(0);
    await browser.keyboard.press("Escape");

    await browser.setViewport({ height: 900, width: 1440 });
  });

  test("changing a widget's period redraws its range", async ({
    browser,
    screen,
  }) => {
    const period = screen.getByRole("combobox", "Followers — Period");

    await expect(period).toHaveText("Last 30 days");
    await period.tap();
    await screen.getByRole("option", "Last 7 days").tap();
    await expect(period).toHaveText("Last 7 days");

    // The range line's two ends are 6 days apart.
    const days = await browser.evaluate(`(() => {
      const card = [...document.querySelectorAll('[data-slot="widget-card"]')].find(
        (each) => each.querySelector('[data-slot="widget-title"]')?.textContent === "Followers",
      );
      const [from, to] = [...card.querySelectorAll('[data-slot="widget-range"] time')].map(
        (each) => Date.parse(each.getAttribute("datetime")),
      );
      return (to - from) / 86400000;
    })()`);

    expect(days).toBe(6);
  });

  test("Engagement over time switches to its table and back", async ({
    screen,
  }) => {
    await screen.getByRole("button", "Table").tap();
    await expect(screen.getByRole("columnheader", "Day")).toBeVisible();
    await screen.getByRole("button", "Chart").tap();
    await expect(screen.getByRole("columnheader", "Day")).toBeHidden();
  });

  test("the export still downloads", async ({ browser, screen }) => {
    await screen.getByRole("button", "Export").tap();

    const file = await browser.waitForDownload(async () => {
      await screen.getByRole("button", /^Posts of the range/u).tap();
    });

    expect(file.suggestedFilename).toMatch(/\.csv$/u);
  });
  test("in French at 1100px every widget's title and range show whole, and the organic notice keeps its last word", async ({
    app,
    browser,
    screen,
  }) => {
    // The app follows the account's language, whatever the address.
    await app.open(`/${workspaceId}/settings/account/preferences`);
    await screen.getByRole("combobox", "Language").tap();
    await screen.getByRole("option", "Français").tap();
    await expect(screen.getByRole("combobox", "Langue")).toBeVisible({
      timeout: 20_000,
    });

    await browser.setViewport({ height: 900, width: 1100 });
    await app.open(`/fr/${workspaceId}/analytics`);
    // The French page has drawn its board and its view bar.
    await expect
      .poll(
        async () =>
          await browser.evaluate(`(() => {
            const organic = [...document.querySelectorAll('[data-slot="tag"]')].some((tag) =>
              tag.textContent.startsWith("Statistiques organiques"),
            );
            const ranges = document.querySelectorAll('[data-slot="widget-range"] time').length;
            return organic && ranges > 0;
          })()`),
        { timeout: 20_000 }
      )
      .toBe(true);

    const cut = Schema.decodeUnknownSync(
      Schema.Struct({
        cards: Schema.Number,
        cutTexts: Schema.Array(Schema.String),
        organic: Schema.String,
      })
    )(
      await browser.evaluate(`(() => {
        const cut = (each) => each.scrollWidth > each.clientWidth + 0.5;
        const cards = [...document.querySelectorAll('[data-slot="widget-card"]')];
        const texts = cards.flatMap((card) => [
          card.querySelector('[data-slot="widget-title"] span'),
          card.querySelector('[data-slot="widget-range"]'),
        ]);
        const organic = [...document.querySelectorAll('[data-slot="tag"]')].find((tag) =>
          tag.textContent.startsWith("Statistiques organiques"),
        );
        return {
          cards: cards.length,
          cutTexts: texts
            .filter((each) => each !== null && cut(each))
            .map((each) => each.textContent),
          organic:
            organic === undefined
              ? "missing"
              : cut(organic) || cut(organic.firstElementChild ?? organic)
                ? "cut: " + organic.scrollWidth + " > " + organic.clientWidth
                : organic.textContent,
        };
      })()`)
    );

    expect(cut.cards).toBeGreaterThan(0);
    expect(cut.cutTexts).toEqual([]);
    expect(cut.organic).toMatch(/uniquement$/u);

    // At 1280×800 in French, 1-column card selects ("30 derniers jours" + "Tous les canaux")
    // stay on one line and inside the card without horizontal overflow.
    await browser.setViewport({ height: 800, width: 1280 });

    const frNarrowLayout = Schema.decodeUnknownSync(
      Schema.Struct({
        aligned: Schema.Boolean,
        noCardOverflow: Schema.Boolean,
        triggersInsideCard: Schema.Boolean,
      })
    )(
      await browser.evaluate(`(() => {
        const cards = ["Abonnés", "Engagement"].map((title) =>
          [...document.querySelectorAll('[data-slot="widget-card"]')].find(
            (each) => each.querySelector('[data-slot="widget-title"]')?.textContent === title,
          ),
        );
        return {
          aligned: cards.every((card) => {
            const triggers = [...card.querySelectorAll('[data-slot="widget-controls"] [data-slot="select-trigger"]')];
            return triggers.length === 2 &&
              Math.abs(triggers[0].getBoundingClientRect().top - triggers[1].getBoundingClientRect().top) <= 1;
          }),
          noCardOverflow: cards.every((card) => card.scrollWidth <= card.clientWidth),
          triggersInsideCard: cards.every((card) => {
            const triggers = [...card.querySelectorAll('[data-slot="widget-controls"] [data-slot="select-trigger"]')];
            return triggers.length === 2 &&
              triggers[triggers.length - 1].getBoundingClientRect().right <= card.getBoundingClientRect().right;
          }),
        };
      })()`)
    );

    expect(frNarrowLayout).toEqual({
      aligned: true,
      noCardOverflow: true,
      triggersInsideCard: true,
    });
  });
});
