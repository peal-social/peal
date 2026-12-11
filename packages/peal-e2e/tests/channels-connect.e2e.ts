import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { seedChannel } from "./support/channels.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// Connect a channel (DESIGN.md, Catalogue pages): the catalogue's 640px
// column centred in the panel, its 44px search, its cards (one link each,
// 203×156 with 10px corners, 16px padding and a 36px tile) in three
// columns, one at 390px; the search filters the cards and shows the empty
// state when nothing matches; a card opens the platform's page, whose
// breadcrumb names the platform under Connect a channel, with its 48px
// tile, and its form still connects a channel. The unit tests' host lays
// nothing out, so a browser measures it here.
const run = randomUUID();
const name = "Kai Example";

const address = () =>
  credentials.user("member").username.replace("@", `+${run}-connect@`);

// Synthetic, like the address.
const password = "synthetic connect journey password";

let workspaceId = "";

const CatalogSchema = Schema.Struct({
  cards: Schema.Array(
    Schema.Struct({
      height: Schema.Number,
      left: Schema.Number,
      padding: Schema.String,
      radius: Schema.String,
      tile: Schema.Number,
      top: Schema.Number,
      width: Schema.Number,
    })
  ),
  column: Schema.Struct({ left: Schema.Number, width: Schema.Number }),
  firstLabelToGrid: Schema.Number,
  panel: Schema.Struct({ left: Schema.Number, width: Schema.Number }),
  searchHeight: Schema.Number,
  title: Schema.Struct({ fontSize: Schema.String, fontWeight: Schema.String }),
});

// The catalogue's column, search, title and cards, as the browser lays them.
const catalogNow = async (browser: Browser) =>
  Schema.decodeUnknownSync(CatalogSchema)(
    await browser.evaluate(`(() => {
      const box = (el) => el.getBoundingClientRect();
      const page = document.querySelector('[data-slot="catalog-page"]');
      const column = box(page.querySelector('[data-slot="catalog-page-column"]'));
      const panel = box(page);
      const title = getComputedStyle(page.querySelector("h2"));
      const search = page.querySelector('[data-slot="catalog-page-search"] input');
      const section = page.querySelector('[data-slot="catalog-section"]');
      const label = box(section.querySelector("h3"));
      const grid = box(section.querySelector('[data-slot="catalog-grid"]'));
      return {
        cards: [...page.querySelectorAll('[data-slot="catalog-card"]')].slice(0, 4).map((card) => {
          const at = box(card);
          const style = getComputedStyle(card);
          return {
            height: at.height,
            left: at.left,
            padding: style.padding,
            radius: style.borderRadius,
            tile: box(card.querySelector('[data-slot="catalog-card-tile"]')).width,
            top: at.top,
            width: at.width,
          };
        }),
        column: { left: column.left, width: column.width },
        firstLabelToGrid: grid.top - label.bottom,
        panel: { left: panel.left, width: panel.width },
        searchHeight: box(search).height,
        title: { fontSize: title.fontSize, fontWeight: title.fontWeight },
      };
    })()`)
  );

interface Pass {
  readonly colorScheme: "dark" | "light";
  readonly width: number;
}

const measuredPass = async (browser: Browser, pass: Pass) => {
  const at = `${pass.colorScheme} ${String(pass.width)}`;

  await browser.emulateMedia({ colorScheme: pass.colorScheme });
  await browser.setViewport({ height: 900, width: pass.width });

  const now = await catalogNow(browser);
  const [first, second, , fourth] = now.cards;

  // The column is 640px, centred in the panel.
  expect(now.column.width, at).toBe(640);
  expect(
    Math.abs(
      now.column.left -
        now.panel.left -
        (now.panel.width - now.column.width) / 2
    ),
    at
  ).toBeLessThanOrEqual(1);
  expect(now.searchHeight, at).toBe(44);
  expect(now.title.fontSize, at).toBe("24.6px");
  expect(now.title.fontWeight, at).toBe("500");
  expect(Math.round(now.firstLabelToGrid), at).toBe(15);
  // Three cards a row, 16px apart, the fourth under the first.
  expect(Math.round(first?.width ?? 0), at).toBe(203);
  expect(first?.height, at).toBeGreaterThanOrEqual(156);
  expect(first?.radius, at).toBe("10px");
  expect(first?.padding, at).toBe("16px");
  expect(first?.tile, at).toBe(36);
  expect(Math.round((second?.left ?? 0) - (first?.left ?? 0)), at).toBe(
    203 + 16
  );
  expect(fourth?.left, at).toBe(first?.left);
};

const measuredPasses = async (
  browser: Browser,
  passes: readonly Pass[]
): Promise<void> => {
  const [pass, ...rest] = passes;

  if (pass === undefined) {
    return;
  }

  await measuredPass(browser, pass);
  await measuredPasses(browser, rest);
};

describe("connecting a channel", { serial: true }, () => {
  test("a member signs in", async ({ app, browser, screen }) => {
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
  });

  test("the catalogue's column, search and cards at 1440 and 1024, light and dark", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 900, width: 1440 });
    await app.open(`/${workspaceId}/channels/new`);
    await expect(screen.getByRole("link", "Connect Mastodon")).toBeVisible();
    // The header's h1 and the page's h2 give the page one name.
    await expect(
      screen.getByRole("heading", "Connect a channel", { level: 1 })
    ).toBeVisible();
    await expect(
      screen.getByRole("heading", "Connect a channel", { level: 2 })
    ).toBeVisible();

    await measuredPasses(browser, [
      { colorScheme: "light", width: 1440 },
      { colorScheme: "dark", width: 1440 },
      { colorScheme: "light", width: 1024 },
      { colorScheme: "dark", width: 1024 },
    ]);

    // At 1440 the panel starts after the rail and the contextual sidebar
    // (48 + 244 = 292px), so the centred 640px column runs from 542px to
    // 1182px. (The reference's catalogue sits in a settings frame with no
    // rail, which puts the same centred column at 518px.)
    await browser.emulateMedia({ colorScheme: "light" });
    await browser.setViewport({ height: 900, width: 1440 });
    const wide = await catalogNow(browser);
    expect(Math.round(wide.column.left)).toBe(542);
    expect(Math.round(wide.column.width)).toBe(640);
  });

  test("at 390px the cards stack in one column and the search stays 44px", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ height: 844, width: 390 });
    await app.open(`/${workspaceId}/channels/new`);
    await expect(screen.getByRole("link", "Connect Mastodon")).toBeVisible();

    const narrow = await catalogNow(browser);
    const [first, second] = narrow.cards;

    expect(narrow.searchHeight).toBe(44);
    expect(second?.left).toBe(first?.left);
    expect(first?.width).toBe(narrow.column.width);

    await browser.setViewport({ height: 900, width: 1440 });
  });

  test("the search filters the cards, hides empty kinds, and says when nothing matches", async ({
    app,
    screen,
  }) => {
    await app.open(`/${workspaceId}/channels/new`);
    const search = screen.getByRole("searchbox", "Search platforms");

    await search.fill("masto");
    await expect(screen.getByRole("link", "Connect Mastodon")).toBeVisible();
    await expect(screen.getByRole("link", "Connect Bluesky")).toBeHidden();
    await expect(screen.getByRole("heading", "Chats")).toBeHidden();

    await search.fill("zzz-nothing");
    await expect(
      screen.getByRole("status").getByRole("heading", "No matching platforms")
    ).toBeVisible();
    await expect(screen.getByRole("link", "Connect Mastodon")).toBeHidden();

    // Clear search brings the cards back and focus to the search.
    await screen.getByRole("button", "Clear search").tap();
    await expect(screen.getByRole("link", "Connect Mastodon")).toBeVisible();
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
  });

  test("a card opens the platform's page, named in the breadcrumb, with its 48px tile", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}/channels/new`);
    await screen.getByRole("link", "Connect Mastodon").tap();

    await expect(browser).toHaveURL(
      `${app.baseUrl}/${workspaceId}/channels/new/mastodon`
    );
    await expect(
      screen.getByRole("heading", "Mastodon", { level: 1 })
    ).toBeVisible();
    await expect(
      screen.getByRole("heading", "Mastodon", { level: 2 })
    ).toBeVisible();
    // The crumb back to the catalogue says the catalogue's own name.
    await expect(
      screen
        .getByRole("navigation", "Where you are")
        .getByRole("link", "Connect a channel")
    ).toHaveAttribute("href", `/${workspaceId}/channels/new`);

    const tile = await browser.evaluate(
      `document.querySelector('[data-slot="catalog-item-tile"]').getBoundingClientRect().width`
    );

    expect(tile).toBe(48);
  });

  test("reconnecting a channel through its platform's page keeps one row for it", async ({
    app,
    browser,
    screen,
  }) => {
    // The fake platform's secret sign-in answers the identifier as the
    // account's id and "@identifier" as its handle: signing in again with
    // "connect-one" reaches the seeded account.
    const identifier = "connect-one";
    const handle = `@${identifier}`;

    const channelId = await seedChannel(
      browser,
      app.baseUrl,
      workspaceId,
      handle,
      "mastodon",
      identifier
    );

    await app.open(
      `/${workspaceId}/channels/new/mastodon?reconnect=${channelId}`
    );
    await expect(
      screen.getByRole("heading", "Mastodon", { level: 2 })
    ).toBeVisible();
    await expect(screen.getByText("Features")).toBeVisible();

    await screen.getByLabel("Handle (optional)").fill(identifier);
    // Synthetic: the run's fake platform takes any secret.
    await screen.getByLabel("Secret").fill("synthetic-reconnect-secret");
    await screen.getByRole("button", "Connect Mastodon").tap();

    await expect(browser).toHaveURL(`${app.baseUrl}/${workspaceId}/channels`);

    const rows = screen
      .getByRole("list", "Connected accounts")
      .getByRole("listitem");

    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0).getByText(handle)).toBeVisible();
  });

  test("Mastodon's form connects a channel and opens the channels list", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open(`/${workspaceId}/channels/new/mastodon`);

    const connect = screen.getByRole("button", "Connect Mastodon");

    // The run's server connects Mastodon with a secret: the form waits for it.
    await expect(connect).toBeDisabled();
    await screen
      .getByLabel("Handle (optional)")
      .fill("@connect-two@social.example");
    // Synthetic: the run's fake platform takes any secret.
    await screen.getByLabel("Secret").fill("synthetic-connect-secret");
    await expect(connect).toBeEnabled();
    await connect.tap();

    await expect(browser).toHaveURL(`${app.baseUrl}/${workspaceId}/channels`);
    await expect(
      screen.getByRole("list", "Connected accounts").getByRole("listitem")
    ).toHaveCount(2);
  });
});
