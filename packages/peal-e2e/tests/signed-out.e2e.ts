import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import { Schema } from "effect";

import { confirmedAccount } from "./support/accounts.ts";
import { openedWorkspace } from "./support/workspaces.ts";

// The signed-out pages (DESIGN.md, Signed-out pages): one 288px column
// centred both ways with no card, Peal's 48px mark, the title in `large` at
// weight 500, 44px fields with a 10px radius and their labels shown, the
// controls 16px apart, the footer and the language switch 32px under what
// comes before them; in both themes, on a laptop and on a phone.
const run = randomUUID();

const address = (tag: string) =>
  credentials.user("member").username.replace("@", `+${run}-${tag}@`);

const password = "synthetic signed-out password";

const ColumnLayout = Schema.Struct({
  background: Schema.String,
  canvas: Schema.String,
  columnCentre: Schema.Number,
  columnWidth: Schema.Number,
  footerGap: Schema.Number,
  inputHeights: Schema.Array(Schema.Number),
  inputRadii: Schema.Array(Schema.String),
  labelHeights: Schema.Array(Schema.Number),
  markSize: Schema.Number,
  submitGap: Schema.Number,
  submitHeight: Schema.Number,
  switchGap: Schema.Number,
  titleSize: Schema.String,
  titleWeight: Schema.String,
  viewportCentre: Schema.Number,
});

const columnLayout = `(() => {
  const main = document.querySelector("main");
  const box = (element) => element.getBoundingClientRect();
  const inputs = [...main.querySelectorAll("input")];
  const submit = main.querySelector('button[type="submit"]');
  const footer = main.querySelector('[data-slot="signed-out-footer"]');
  const languages = main.querySelector('[data-slot="language-switch"]');
  const title = main.querySelector("h1");
  const lastInput = inputs.at(-1);
  // The theme's --canvas, resolved to the colour the page draws.
  const probe = document.createElement("span");
  probe.style.color = "var(--canvas)";
  document.body.append(probe);
  const canvas = getComputedStyle(probe).color;
  probe.remove();

  return {
    background: getComputedStyle(document.querySelector('[data-slot="signed-out"]')).backgroundColor,
    canvas,
    columnCentre: box(main).left + box(main).width / 2,
    columnWidth: box(main).width,
    footerGap: box(footer).top - box(submit).bottom,
    inputHeights: inputs.map((input) => box(input).height),
    inputRadii: inputs.map((input) => getComputedStyle(input).borderTopLeftRadius),
    labelHeights: inputs.map((input) => box(input.labels[0]).height),
    markSize: box(main.querySelector("a svg")).height,
    submitGap: box(submit).top - box(lastInput).bottom,
    submitHeight: box(submit).height,
    switchGap: box(languages).top - box(footer).bottom,
    titleSize: getComputedStyle(title).fontSize,
    titleWeight: getComputedStyle(title).fontWeight,
    viewportCentre: innerWidth / 2,
  };
})()`;

const layoutOf = async (browser: Browser) =>
  Schema.decodeUnknownSync(ColumnLayout)(await browser.evaluate(columnLayout));

describe("the signed-out pages", { serial: true }, () => {
  test("draw one 288px column of 44px controls, light and dark, on a laptop and a phone", async ({
    app,
    browser,
    screen,
  }) => {
    // One window after the other, in the one browser: each theme at each width.
    const windows = [
      { colorScheme: "light", width: 1440 },
      { colorScheme: "light", width: 390 },
      { colorScheme: "dark", width: 1440 },
      { colorScheme: "dark", width: 390 },
    ] as const;

    const layoutsAt = async (
      rest: readonly (typeof windows)[number][]
    ): Promise<
      readonly (typeof ColumnLayout.Type & { readonly dark: boolean })[]
    > => {
      const [window, ...others] = rest;

      if (window === undefined) {
        return [];
      }

      await browser.emulateMedia({ colorScheme: window.colorScheme });
      await browser.setViewport({ height: 862, width: window.width });
      await app.open("/login");
      await expect(
        screen.getByRole("heading", "Sign in to Peal")
      ).toBeVisible();

      const layout = await layoutOf(browser);

      return [
        { ...layout, dark: window.colorScheme === "dark" },
        ...(await layoutsAt(others)),
      ];
    };

    const layouts = await layoutsAt(windows);

    const canvasOf = (dark: boolean) =>
      new Set(
        layouts
          .filter((layout) => layout.dark === dark)
          .map((layout) => layout.canvas)
      );

    // One canvas per theme, read from --canvas, and the two themes' differ.
    expect(canvasOf(false).size).toBe(1);
    expect(canvasOf(true).size).toBe(1);
    expect([...canvasOf(false)]).not.toEqual([...canvasOf(true)]);

    for (const layout of layouts) {
      expect(layout.background).toBe(layout.canvas);
      expect(layout.columnWidth).toBe(288);
      expect(
        Math.abs(layout.columnCentre - layout.viewportCentre)
      ).toBeLessThan(1);
      expect(layout.markSize).toBe(48);
      expect(layout.titleSize).toBe("18.4px");
      expect(layout.titleWeight).toBe("500");
      expect(layout.inputHeights).toEqual([44, 44]);
      expect(layout.inputRadii).toEqual(["10px", "10px"]);
      expect(layout.labelHeights.every((height) => height > 0)).toBe(true);
      expect(layout.submitHeight).toBe(44);
      expect(layout.submitGap).toBe(16);
      expect(layout.footerGap).toBe(32);
      expect(layout.switchGap).toBe(32);
    }

    await browser.emulateMedia({ colorScheme: "light" });
  });

  test("sign up, then ask to check the inbox", async ({ app, screen }) => {
    await app.open("/signup");
    await screen.getByLabel("Name").fill("Robin Example");
    await screen.getByLabel("Email").fill(address("sign-up"));
    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("button", "Create my account").tap();

    await expect(screen.getByRole("heading", "Check your inbox")).toBeVisible();
  });

  test("send a reset link from the forgotten-password page", async ({
    app,
    screen,
  }) => {
    const email = address("forgot");

    await confirmedAccount(app.baseUrl, {
      email,
      name: "Sam Example",
      password,
    });
    await app.open("/login");
    await screen.getByRole("link", "Forgot your password?").tap();
    await expect(
      screen.getByRole("heading", "Reset your password")
    ).toBeVisible();
    await screen.getByLabel("Email").fill(email);
    await screen.getByRole("button", "Send the link").tap();

    await expect(screen.getByRole("heading", "Check your inbox")).toBeVisible();
    await expect(
      screen.getByText(
        `If ${email} has an account, a link to reset its password is on its way.`
      )
    ).toBeVisible();
  });

  test("switch to French and back", async ({ app, browser, screen }) => {
    await app.open("/login");
    await screen.getByRole("link", "Français").tap();

    await expect(browser).toHaveURL("/fr/login");
    await expect(
      screen.getByRole("heading", "Se connecter à Peal")
    ).toBeVisible();
    await expect(screen.getByLabel("Adresse e-mail")).toBeVisible();
    await expect(screen.getByLabel("Mot de passe")).toBeVisible();

    await screen.getByRole("link", "English").tap();
    await expect(browser).toHaveURL("/login");
    await expect(screen.getByRole("heading", "Sign in to Peal")).toBeVisible();
  });
  // Last: it leaves the browser signed in.
  test("say a wrong password above Sign in, then sign in", async ({
    app,
    browser,
    screen,
  }) => {
    const email = address("sign-in");

    await confirmedAccount(app.baseUrl, {
      email,
      name: "Sam Example",
      password,
    });
    await app.open("/login");
    await screen.getByLabel("Email").fill(email);
    await screen.getByLabel("Password").fill("not the synthetic password");
    await screen.getByRole("main").getByRole("button", "Sign in").tap();

    await expect(screen.getByRole("alert")).toHaveText(
      "The email or the password is incorrect."
    );
    // The password never reaches the address bar.
    await expect(browser).toHaveURL("/login");

    await screen.getByLabel("Password").fill(password);
    await screen.getByRole("main").getByRole("button", "Sign in").tap();

    const workspace = await openedWorkspace(browser);

    expect(workspace.id).toMatch(/^ws_/u);
  });
});
