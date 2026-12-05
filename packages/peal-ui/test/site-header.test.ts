// The Effect UI header as the server renders it: brand link, navigation items,
// theme toggle, and accessible mobile menu trigger with zero React.
import { Effect } from "effect";
import { HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";
import { SiteHeaderIsland } from "../src/effect/island-header.ts";
import type { SiteHeaderProps } from "../src/effect/site-types.ts";

const props: SiteHeaderProps = {
  drawer: { close: "Close", open: "Open the menu", title: "Menu" },
  home: { href: "/", label: "Peal home page", name: "Peal" },
  items: [
    {
      feature: {
        caption: "",
        description: "Every page in one place.",
        href: "/resources",
        marks: [{ kind: "letters", letters: "Gh" }],
        title: "Star the repository",
      },
      groups: [
        {
          label: "Resources",
          links: [
            {
              href: "/docs",
              icon: "book-open",
              title: "Docs",
            },
          ],
        },
      ],
      kind: "menu",
      label: "Resources",
      preview: "rows",
      value: "resources",
    },
    {
      feature: {
        caption: "",
        description: "Write it once, adjust it where a platform needs to.",
        href: "/docs/platforms",
        illustration: "fan-out",
        title: "One post, every platform",
      },
      footer: { href: "/docs/platforms", label: "Compare every platform" },
      groups: [
        {
          label: "Social",
          links: [{ href: "/docs/platforms/bluesky", title: "Bluesky" }],
        },
      ],
      kind: "menu",
      label: "Platforms",
      preview: "menu",
      value: "platforms",
    },
  ],
  label: "Main",
};

const renderHeader = async () => {
  const rendered = await Effect.runPromise(
    HtmlServer.renderToHtml(SiteHeaderIsland, props, { static: true }),
  );

  return rendered.html;
};

describe("SiteHeaderIsland SSR", () => {
  it("renders the site header landmark and home link", async () => {
    const html = await renderHeader();

    expect(html).toContain('data-slot="site-header"');
    expect(html).toContain('aria-label="Peal home page"');
    expect(html).toContain('aria-label="Main"');
  });

  it("renders top-level navigation menu triggers with aria-expanded", async () => {
    const html = await renderHeader();

    expect(html).toContain("Resources");
    expect(html).toContain("Platforms");
    expect(html).toContain('aria-expanded="false"');
  });

  it("renders an accessible mobile menu drawer trigger", async () => {
    const html = await renderHeader();

    expect(html).toContain('aria-label="Open the menu"');
  });
});
