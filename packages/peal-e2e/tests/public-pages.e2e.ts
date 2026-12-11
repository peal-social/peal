import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";
import { Schema } from "effect";

// The public pages on the signed-out column (DESIGN.md, Signed-out pages):
// Peal's 48px mark, one h1 in `large` at weight 500, the column 288px wide,
// or 640px for a list or a document, and each action a 44px pill. The run's
// server bills nobody, so the contract functions show their words and say
// they sell no subscription.
const ColumnLayout = Schema.Struct({
  actionHeights: Schema.Array(Schema.Number),
  columnWidth: Schema.Number,
  headings: Schema.Number,
  markSize: Schema.Number,
  titleSize: Schema.String,
  titleWeight: Schema.String,
});

const columnLayout = `(() => {
  const main = document.querySelector("main");
  const title = main.querySelector("h1");
  const actions = [
    ...main.querySelectorAll('[data-slot="signed-out-content"] a[data-slot="button"], [data-slot="signed-out-content"] button'),
  ];

  return {
    actionHeights: actions.map((action) => action.getBoundingClientRect().height),
    columnWidth: main.getBoundingClientRect().width,
    headings: document.querySelectorAll("h1").length,
    markSize: main.querySelector("a svg").getBoundingClientRect().height,
    titleSize: getComputedStyle(title).fontSize,
    titleWeight: getComputedStyle(title).fontWeight,
  };
})()`;

const layoutOf = async (browser: Browser) =>
  Schema.decodeUnknownSync(ColumnLayout)(await browser.evaluate(columnLayout));

const expectColumn = (
  layout: typeof ColumnLayout.Type,
  columnWidth: number
) => {
  expect(layout.headings).toBe(1);
  expect(layout.columnWidth).toBe(columnWidth);
  expect(layout.markSize).toBe(48);
  expect(layout.titleSize).toBe("18.4px");
  expect(layout.titleWeight).toBe("500");
  expect(layout.actionHeights.every((height) => height === 44)).toBe(true);
};

describe("the public pages", { serial: true }, () => {
  test("draw the signed-out column, 288px or 640px wide", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.clearCookies();
    await browser.setViewport({ height: 862, width: 1440 });

    // An address that holds nothing: the way home is a 44px pill.
    await app.open("/no/such/deep/path/here");
    await expect(screen.getByRole("heading", "Page not found")).toBeVisible();
    await expect(
      screen.getByRole("link", "Back to the home page")
    ).toBeVisible();
    expectColumn(await layoutOf(browser), 288);

    await app.open("/cancel");
    await expect(
      screen.getByRole("heading", "Cancel your contract")
    ).toBeVisible();
    expectColumn(await layoutOf(browser), 288);

    await app.open("/data-deletion/del-synthetic-e2e");
    await expect(
      screen.getByRole("heading", "Data deletion request")
    ).toBeVisible();
    await expect(screen.getByText("del-synthetic-e2e")).toBeVisible();
    expectColumn(await layoutOf(browser), 288);

    await app.open("/oauth/consent");
    await expect(
      screen.getByText("Sign in to Peal to continue.")
    ).toBeVisible();
    await expect(
      screen.getByRole("main").getByRole("link", "Sign in")
    ).toBeVisible();
    expectColumn(await layoutOf(browser), 288);

    await app.open("/withdraw");
    await expect(
      screen.getByRole("heading", "Withdraw from contract here")
    ).toBeVisible();
    expectColumn(await layoutOf(browser), 288);

    await app.open("/oauth/workspace");
    await expect(
      screen.getByText("Sign in to Peal to continue.")
    ).toBeVisible();
    expectColumn(await layoutOf(browser), 288);

    // A connect link opened without its end: the page says it opens nothing.
    await app.open("/connect/link");
    await expect(
      screen
        .getByRole("main")
        .getByText(
          "This link opens nothing. Check that you have the whole address, or ask for a new link."
        )
    ).toBeVisible();
    expectColumn(await layoutOf(browser), 288);

    // A review link opened without its end takes the document column.
    await app.open("/review");
    await expect(screen.getByText("This link is incomplete")).toBeVisible();
    expectColumn(await layoutOf(browser), 640);

    // The request's page takes the document column.
    await app.open("/contract-request");
    await expect(
      screen.getByText(
        "This page opens from the link in the email we sent you."
      )
    ).toBeVisible();
    expectColumn(await layoutOf(browser), 640);
  });
});
