import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";
import { Schema } from "effect";

import { asPerson } from "./support/person.ts";
import {
  cookieNames,
  eventually,
  fromSite,
  holdsVisitor,
  ingestionWarnings,
  linesSoFar,
  output,
  pageViewOf,
  site,
  StoredSchema,
  storedKeys,
  textOf,
  visitorCookie,
} from "./support/site-measurement.ts";

// How the marketing site measures, read from what the stand-in for PostHog
// received (scripts/posthog.ts) through the web app's relay in its site
// mode, which the run's site (scripts/site.ts) forwards /pulse/ to as the
// tunnel does: counted without a cookie until the visitor answers the
// consent notice and after a refusal, and followed under one cookie once
// allowed. The app-isolation, layout, and script-budget journeys run in
// `site-measurement-app.e2e.ts` and `site-measurement-layout.e2e.ts`.

let visitor = "";

// Every journey below shares the browser's cookies and init scripts, so they
// run one after the other.
describe("the site, its notice and its measurement", { serial: true }, () => {
  describe("the site's measurement", () => {
    test("asks without taking focus, and counts the page without a cookie", async ({
      browser,
      screen,
    }) => {
      await asPerson(browser);

      // Every request the page sends to the relay, by path.
      const pulses: string[] = [];

      await browser.route(/\/pulse\//u, async (route) => {
        pulses.push(new URL(route.request.url).pathname);
        await route.continue();
      });

      const since = linesSoFar();

      await browser.goto(`${site()}/`);

      const notice = screen.getByRole("region", "Can we keep a cookie?");

      await expect(notice).toBeVisible();

      // The two answers: the same variant, the same size.
      const [allowSize, refuseSize] = Schema.decodeUnknownSync(
        Schema.Array(
          Schema.Tuple([Schema.Number, Schema.Number, Schema.String])
        )
      )(
        await browser.evaluate(
          `[...document.querySelectorAll(".peal-consent__answer")].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), b.className]; })`
        )
      );

      expect(allowSize).toEqual(refuseSize);
      expect(allowSize?.[1]).toBe(34);

      expect(
        await browser.evaluate(
          "document.activeElement === document.body || document.activeElement === null"
        )
      ).toBe(true);

      // The page's first link stays a few tabs away: past the notice's
      // policy link and its two answers.
      const reached = async (tabs: number): Promise<boolean> => {
        if (tabs === 0) {
          return false;
        }

        await browser.keyboard.press("Tab");

        return (await browser.evaluate(
          "document.activeElement?.getAttribute('aria-label') === 'Peal home page'"
        )) === true
          ? true
          : await reached(tabs - 1);
      };

      expect(await reached(6)).toBe(true);

      const view = await pageViewOf(since, "/", "the home page's view");

      expect(view.distinctId).toBe("$posthog_cookieless");
      expect(view.properties["$cookieless_mode"]).toBe(true);
      expect(textOf(view.properties["$current_url"])).toBe(`${site()}/`);
      expect(view.properties["environment"]).toBe("e2e");
      expect(view.properties["locale"]).toBe("en");
      expect(view.headers).toContain("user-agent");
      expect(view.headers).toContain("x-forwarded-for");
      expect(view.headers).not.toContain("cookie");

      // Nothing stored in the browser for it.
      expect(await browser.evaluate("document.cookie")).toBe("");

      const stored = Schema.decodeUnknownSync(StoredSchema)(
        await browser.evaluate(storedKeys)
      );

      expect(
        stored.filter((key) => key.startsWith("ph_") || key.startsWith("__ph"))
      ).toEqual([]);

      // Events alone, at the SDK's own endpoint: no configuration, no flags.
      expect(pulses.length).toBeGreaterThan(0);
      expect([...new Set(pulses)]).toEqual(["/pulse/site/e/"]);
    });

    test("sends three campaign labels at most, and nothing else of the query", async ({
      browser,
    }) => {
      await asPerson(browser);

      const since = linesSoFar();

      await browser.goto(
        `${site()}/pricing/?utm_source=newsletter&utm_content=x&email=a@b.test`
      );

      const view = await pageViewOf(
        since,
        "/pricing/",
        "the pricing page's view"
      );

      expect(view.properties["utm_source"]).toBe("newsletter");
      expect(view.properties).not.toHaveProperty("utm_content");
      expect(textOf(view.properties["$current_url"])).toBe(
        `${site()}/pricing/`
      );
      expect(JSON.stringify(view.properties)).not.toContain("a@b.test");
    });

    test("keeps counting without a cookie after Don't allow", async ({
      browser,
      screen,
    }) => {
      await asPerson(browser);
      await browser.goto(`${site()}/`);

      const since = linesSoFar();

      await screen.getByRole("button", "Don’t allow").tap();
      await expect(
        screen.getByRole("region", "Can we keep a cookie?")
      ).toBeHidden();

      const names = await cookieNames(browser);

      expect(names).toContain("peal.consent");
      expect(names).not.toContain(visitorCookie);

      await eventually(
        () =>
          fromSite(since).filter(
            (event) =>
              event.event === "consent_answered" &&
              event.properties["answer"] === "refused"
          ),
        "the refusal"
      );

      const next = linesSoFar();

      await browser.goto(`${site()}/pricing/`);

      const view = await pageViewOf(next, "/pricing/", "a view after refusing");

      expect(view.properties["$cookieless_mode"]).toBe(true);
    });

    test("opens from Cookie settings, with the answer and its date, and gives focus back", async ({
      browser,
      screen,
    }) => {
      await asPerson(browser);
      await browser.goto(`${site()}/`);

      const settings = screen
        .getByRole("contentinfo")
        .getByRole("link", "Cookie settings");

      await settings.tap();

      const notice = screen.getByRole("region", "Can we keep a cookie?");

      await expect(notice).toBeVisible();
      await expect(
        notice.getByText(/^You didn’t allow this on /u)
      ).toBeVisible();
      expect(
        await browser.evaluate("document.activeElement?.textContent ?? ''")
      ).toBe("Can we keep a cookie?");

      await browser.keyboard.press("Escape");
      await expect(notice).toBeHidden();
      expect(
        await browser.evaluate("document.activeElement?.textContent ?? ''")
      ).toBe("Cookie settings");
    });

    test("follows one visitor across pages once allowed", async ({
      browser,
      screen,
    }) => {
      await asPerson(browser);
      await browser.goto(`${site()}/`);
      await screen
        .getByRole("contentinfo")
        .getByRole("link", "Cookie settings")
        .tap();
      await screen.getByRole("button", "Allow").tap();
      await expect(
        screen.getByRole("region", "Can we keep a cookie?")
      ).toBeHidden();

      expect(await holdsVisitor(browser)).toBeTruthy();

      const since = linesSoFar();

      await browser.goto(`${site()}/pricing/`);

      const pricing = await pageViewOf(since, "/pricing/", "a followed view");

      await browser.goto(`${site()}/privacy/`);

      const privacy = await pageViewOf(
        since,
        "/privacy/",
        "a third page's view"
      );

      visitor = pricing.distinctId;

      expect(visitor).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/u
      );
      expect(privacy.distinctId).toBe(visitor);
      expect(pricing.properties).not.toHaveProperty("$cookieless_mode");

      // What the site keeps once allowed, which the privacy policy names.
      const jar = await browser.cookies();

      const stored = Schema.decodeUnknownSync(StoredSchema)(
        await browser.evaluate(storedKeys)
      );

      // The visit's source the SDK keeps: a page without its query, the
      // referrer's origin alone.
      const kept = decodeURIComponent(
        jar.find(({ name }) => name === visitorCookie)?.value ?? ""
      );

      expect(kept).toContain('"u":"');
      expect(kept).not.toMatch(/"u":"[^"]*\?/u);
      expect(kept).not.toMatch(/"r":"https?:\/\/[^"]*\/[^"]/u);

      mkdirSync(output, { recursive: true });
      writeFileSync(
        path.join(output, "posthog-site-storage.json"),
        JSON.stringify(
          {
            cookies: jar.map(({ name, value }) => ({
              name,
              value: decodeURIComponent(value),
            })),
            stored,
          },
          null,
          2
        )
      );
    });

    test("forgets everything once Don't allow follows Allow", async ({
      browser,
      screen,
    }) => {
      // It removes a retired visitor's cookie too, which a sign-up that
      // linked the visitor left (peal-ui's `retiredVisitorCookieName`):
      // set here, as this server's sign-ups link none.
      await asPerson(browser);
      await browser.setCookies([
        { name: "peal_site_retired", url: site(), value: visitor },
      ]);
      await browser.goto(`${site()}/`);
      await screen
        .getByRole("contentinfo")
        .getByRole("link", "Cookie settings")
        .tap();
      expect(await cookieNames(browser)).toContain("peal_site_retired");

      await screen.getByRole("button", "Don’t allow").tap();
      await expect(
        screen.getByRole("region", "Can we keep a cookie?")
      ).toBeHidden();

      expect(await cookieNames(browser)).not.toContain(visitorCookie);
      expect(await cookieNames(browser)).not.toContain("peal_site_retired");

      const stored = Schema.decodeUnknownSync(StoredSchema)(
        await browser.evaluate(storedKeys)
      );

      expect(
        stored.filter((key) => key.startsWith("ph_") || key.startsWith("__ph"))
      ).toEqual([]);

      const next = linesSoFar();

      await browser.goto(`${site()}/pricing/`);

      const view = await pageViewOf(
        next,
        "/pricing/",
        "a view after Don't allow"
      );

      expect(view.properties["$cookieless_mode"]).toBe(true);
    });

    test("asks again, and counts without a cookie, once an answer is 183 days old", async ({
      browser,
      screen,
    }) => {
      await asPerson(browser);
      await browser.clearCookies();
      await browser.setCookies([
        {
          name: "peal.consent",
          url: site(),
          value: `1.a.${String(Math.floor(Date.now() / 86_400_000) - 183)}`,
        },
      ]);

      const next = linesSoFar();

      await browser.goto(`${site()}/`);
      await expect(
        screen.getByRole("region", "Can we keep a cookie?")
      ).toBeVisible();

      const view = await pageViewOf(next, "/", "a view past the answer's days");

      expect(view.properties["$cookieless_mode"]).toBe(true);
      expect(await cookieNames(browser)).not.toContain(visitorCookie);
    });
  });

  // Last, over every journey above: PostHog takes a counted event only
  // with what its hash needs, the user agent, the host and the address.
  describe("what PostHog takes of the site", () => {
    test("drops none of the site's events", () => {
      expect(ingestionWarnings()).toEqual([]);
    });
  });
});
