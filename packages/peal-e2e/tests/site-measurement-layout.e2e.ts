import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { gzipSync } from "node:zlib";

import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { siteRoot } from "../scripts/site.ts";
import { asPerson } from "./support/person.ts";
import {
  cookieNames,
  keep,
  noticeBox,
  output,
  site,
  titles,
  visitorCookie,
} from "./support/site-measurement.ts";

// Notice layout, reduced-motion, Global Privacy Control, and script budgets,
// split from `site-measurement.e2e.ts` so Chromium shards stay balanced and
// every e2e file finishes well under 20s.
describe(
  "the site's notice layout and privacy signals",
  { serial: true },
  () => {
    describe("the notice on a phone and on a desktop", () => {
      const phones = [
        { height: 568, width: 320 },
        { height: 667, width: 375 },
      ] as const;

      for (const locale of ["en", "fr"] as const) {
        const home = locale === "en" ? "/" : "/fr/";

        for (const size of phones) {
          const name = `${String(size.width)}x${String(size.height)}`;

          test(`fits ${name} in ${locale}, under the header, and leaves the footer reachable`, async ({
            app,
            browser,
            screen,
          }) => {
            await asPerson(browser);
            await browser.clearCookies();
            await browser.setViewport(size);
            await browser.goto(`${site()}${home}`);
            await expect(
              screen.getByRole("region", titles[locale])
            ).toBeVisible();
            // Its rise ends.
            await sleep(600);

            const box = await noticeBox(browser);

            expect(box.width).toBeLessThanOrEqual(box.innerWidth);
            expect(box.height).toBeLessThanOrEqual(box.innerHeight / 2);

            const headerBottom = await browser.evaluate(
              "document.querySelector('header').getBoundingClientRect().bottom"
            );

            expect(Number(headerBottom)).toBeLessThanOrEqual(box.top);

            keep(
              await app.screenshot(`notice-${locale}-${name}`),
              `site-notice-${locale}-${name}.png`
            );

            await browser.evaluate(
              "window.scrollTo(0, document.body.scrollHeight)"
            );
            await sleep(300);

            const footerBottom = await browser.evaluate(
              "[...document.querySelectorAll('footer')].at(-1).getBoundingClientRect().bottom"
            );

            const scrolled = await noticeBox(browser);

            expect(Number(footerBottom)).toBeLessThanOrEqual(scrolled.top + 1);
          });
        }
      }
    });

    describe("the notice with reduced motion", () => {
      test("stays still, and leaves at once", async ({ browser, screen }) => {
        await asPerson(browser);
        await browser.emulateMedia({ reducedMotion: "reduce" });
        await browser.clearCookies();
        await browser.goto(`${site()}/`);
        await expect(
          screen.getByRole("region", "Can we keep a cookie?")
        ).toBeVisible();

        const art =
          "document.querySelector('.peal-consent__canvas').toDataURL()";

        const first = await browser.evaluate(art);

        await sleep(500);
        expect(await browser.evaluate(art)).toBe(first);

        await screen.getByRole("button", "Allow").tap();
        expect(
          await browser.evaluate(
            "document.querySelector('.peal-consent').hidden"
          )
        ).toBe(true);
      });
    });

    describe("a browser that asks not to be followed", () => {
      test("is never asked nor measured", async ({ browser, screen }) => {
        await asPerson(browser);
        await browser.addInitScript(
          "Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { configurable: true, get: () => true })"
        );
        // The page an earlier journey left measures its leaving: it goes
        // before the count starts.
        await browser.goto("about:blank");
        await sleep(500);
        await browser.clearCookies();

        const pulses: string[] = [];

        await browser.route(/\/pulse\//u, async (route) => {
          pulses.push(route.request.url);
          await route.continue();
        });

        await browser.goto(`${site()}/`);
        await sleep(3000);

        await expect(
          screen.getByRole("region", "Can we keep a cookie?")
        ).toBeHidden();
        expect(pulses).toEqual([]);

        await screen
          .getByRole("contentinfo")
          .getByRole("link", "Cookie settings")
          .tap();
        await expect(
          screen.getByText(
            "Your browser asks sites not to track you, so we measure nothing here and there’s nothing to choose."
          )
        ).toBeVisible();
        await expect(screen.getByRole("button", "Allow")).toBeHidden();
        expect(pulses).toEqual([]);
      });

      test("removes what an earlier visit left once the browser asks not to be followed", async ({
        browser,
        screen,
      }) => {
        await asPerson(browser);
        await browser.addInitScript(
          "Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { configurable: true, get: () => true })"
        );

        // What an earlier visit, before the signal, left behind.
        await browser.setCookies([
          {
            name: "peal_site_retired",
            url: site(),
            value: "019a0000-0000-7000-8000-00000000517e",
          },
          { name: visitorCookie, url: site(), value: "%7B%7D" },
        ]);

        await browser.goto(`${site()}/`);
        await screen
          .getByRole("contentinfo")
          .getByRole("link", "Cookie settings")
          .tap();
        await expect(
          screen.getByText(
            "Your browser asks sites not to track you, so we measure nothing here and there’s nothing to choose."
          )
        ).toBeVisible();

        const left = await cookieNames(browser);

        expect(left).not.toContain("peal_site_retired");
        expect(left).not.toContain(visitorCookie);
      });
    });
  }
);

// The scripts the site's layout loads, gzip: the one loaded up front with
// what it imports, the notice, and the measurement (peal-ui's guide).
const budgets = {
  measurement: 70_000,
  notice: 10_000,
  support: 5000,
  upFront: 2048,
};

describe("the site's scripts", () => {
  test("stay within their budgets", () => {
    const assets = path.join(siteRoot, "_astro");
    const files = readdirSync(assets);
    const read = (name: string) => readFileSync(path.join(assets, name));

    const gzip = (names: readonly string[]) =>
      names.reduce(
        (total, name) => total + gzipSync(read(name), { level: 9 }).length,
        0
      );

    const staticImports = (name: string): string[] =>
      [
        ...read(name)
          .toString("utf-8")
          .matchAll(/from"\.\/(?<file>[^"]+\.js)"/gu),
      ].map((match) => match.groups?.["file"] ?? "");

    const entry =
      /src="\/_astro\/(?<file>base\.astro_astro_type_script[^"]+\.js)"/u.exec(
        readFileSync(path.join(siteRoot, "index.html"), "utf-8")
      )?.groups?.["file"] ?? "";

    const named = (prefix: string) =>
      files.filter((file) => file.startsWith(prefix));

    const upFront = [entry, ...staticImports(entry)];

    const outside = (names: readonly string[]) =>
      names.filter((name) => !upFront.includes(name));

    const element = named("element.").filter((file) => file.endsWith(".js"));

    const notice = [
      ...element,
      ...outside(element.flatMap(staticImports)),
      ...named("element.").filter((file) => file.endsWith(".css")),
    ];

    // The support chat's launcher (peal-ui's `support/launcher.ts`), which
    // the up-front script loads where a page has `<peal-support>`.
    const launcher = named("launcher.").filter((file) => file.endsWith(".js"));

    const support = [
      ...launcher,
      ...outside(launcher.flatMap(staticImports)),
      ...named("launcher.").filter((file) => file.endsWith(".css")),
    ];

    const start = named("start.");

    const measurement = [
      ...start,
      ...outside(start.flatMap(staticImports)),
      ...named("module.slim.no-external."),
    ];

    const sizes = {
      measurement: gzip([...new Set(measurement)]),
      notice: gzip([...new Set(notice)]),
      support: gzip([...new Set(support)]),
      upFront: gzip([...new Set(upFront)]),
    };

    writeFileSync(
      path.join(output, "site-budgets.json"),
      JSON.stringify(
        { budgets, files: { measurement, notice, support, upFront }, sizes },
        null,
        2
      )
    );

    expect(entry).not.toBe("");
    expect(sizes.upFront).toBeLessThanOrEqual(budgets.upFront);
    expect(sizes.notice).toBeLessThanOrEqual(budgets.notice);
    expect(launcher.length).toBeGreaterThan(0);
    expect(sizes.support).toBeLessThanOrEqual(budgets.support);
    expect(sizes.measurement).toBeLessThanOrEqual(budgets.measurement);
  });
});
