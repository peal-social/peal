// The Effect UI footer language selector as the server renders it: every
// language is rendered as a crawlable link with hreflang, lang, and
// aria-current on the active locale.
import { Effect } from "effect";
import { HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";
import { SiteFooterIsland } from "../src/effect/island-footer.ts";

const renderFooter = async () => {
  const rendered = await Effect.runPromise(
    HtmlServer.renderToHtml(
      SiteFooterIsland,
      {
        columns: [],
        home: { href: "/", label: "Peal home page", name: "Peal" },
        languages: {
          label: "Langue",
          links: [
            { href: "/", hrefLang: "en", label: "English", lang: "en" },
            {
              current: true,
              href: "/fr",
              hrefLang: "fr",
              label: "Français",
              lang: "fr",
            },
          ],
        },
      },
      { static: true },
    ),
  );

  return rendered.html;
};

describe("SiteFooterIsland language links", () => {
  it("names its trigger after the page's word for language and the current one", async () => {
    const html = await renderFooter();

    expect(html).toContain('aria-label="Langue, Français"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
  });

  it("puts every language's link in SSR HTML for crawlers and readers without JavaScript", async () => {
    const html = await renderFooter();

    expect(html).toContain('aria-label="Langue"');
    expect(html).toContain('href="/"');
    expect(html).toContain('hreflang="en"');
    expect(html).toContain('href="/fr"');
    expect(html).toContain('hreflang="fr"');
    expect(html).toContain('aria-current="page"');
  });

  it("keeps the popover menu unmounted while closed so it never renders visibly on initial paint", async () => {
    const html = await renderFooter();

    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('role="menu"');
    expect(html).not.toContain('role="menuitem"');
  });
});
