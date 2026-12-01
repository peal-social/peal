import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  FeedItemsView,
  FeedPreviewView,
} from "#components/feeds/feed-views.tsx";
import { loadMessages } from "#i18n/messages.ts";

// Synthetic titles and addresses only.

const render = async (locale: "en" | "fr", node: ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      {node}
    </NextIntlClientProvider>
  );

describe("a feed's items", () => {
  it("says what became of each item, and nothing of one still waiting", async () => {
    const html = await render(
      "en",
      <FeedItemsView
        items={[
          {
            digest: "a",
            link: "https://news.example/a",
            outcome: "made",
            publishedAt: DateTime.makeUnsafe("2026-11-30T09:00:00Z"),
            reason: null,
            title: "Synthetic news",
          },
          {
            digest: "b",
            link: null,
            outcome: "skipped",
            publishedAt: null,
            reason: "existing",
            title: null,
          },
        ]}
      />
    );

    expect(html).toContain("Synthetic news");
    expect(html).toContain("a post was made");
    expect(html).toContain("as the feed held it when it was added");
  });

  it("says when nothing was read yet", async () => {
    await expect(render("fr", <FeedItemsView items={[]} />)).resolves.not.toBe(
      ""
    );
  });
});

describe("a feed's preview", () => {
  it("shows each item as the template writes it, or that it writes nothing", async () => {
    const html = await render(
      "en",
      <FeedPreviewView
        title="Synthetic news"
        items={[
          { link: "https://news.example/a", text: "Title a" },
          { link: "https://news.example/b", text: null },
        ]}
      />
    );

    expect(html).toContain("The newest items of Synthetic news");
    expect(html).toContain("Title a");
    expect(html).toContain("The template writes nothing from this item.");
  });
});
