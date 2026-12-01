import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";

import type { CountsState } from "#analytics/post-counts.ts";
import { CountsRowView } from "#components/analytics/post-metrics.tsx";
import { readingLines } from "#components/analytics/readings-chart.tsx";
import { loadMessages } from "#i18n/messages.ts";

const at = DateTime.makeUnsafe("2026-11-25T12:07:00Z");

const latest = {
  clicks: null,
  impressions: null,
  likes: 12,
  quotes: null,
  reach: null,
  replies: 3,
  reposts: 4,
  saves: null,
};

const read: CountsState = {
  _tag: "read",
  ended: undefined,
  paused: undefined,
  tracked: {
    lastCollectedAt: at,
    latest,
    snapshots: [{ collectedAt: at, metrics: latest }],
  },
};

const render = async (state: CountsState, locale: "en" | "fr" = "en") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      <ul>
        <CountsRowView name="@alice@mastodon.test on Mastodon" state={state} />
      </ul>
    </NextIntlClientProvider>
  ).replaceAll(/[  ]/gu, " ");

describe(CountsRowView, () => {
  it("names its channel as a heading, with its counts and when they were read", async () => {
    const html = await render(read);

    expect(html).toContain(">@alice@mastodon.test on Mastodon</h3>");
    expect(html).toContain(">12<");
    expect(html).toContain("Read Nov 25, 2026, 12:07 PM");
    expect(html).not.toContain("No longer read");
  });

  it("gives the 30 days for a post past them, and the removal for one removed", async () => {
    await expect(render({ ...read, ended: "window" })).resolves.toContain(
      "Peal reads a post’s counts for 30 days after it goes live."
    );

    const removed = await render({ _tag: "ended", reason: "removed" });

    expect(removed).toContain(
      "No longer read. The post was removed from the platform."
    );
    expect(removed).not.toContain("30 days");
  });

  it("says a channel turned off is not read", async () => {
    await expect(
      render({ _tag: "paused", status: "disabled" })
    ).resolves.toContain(
      "Peal reads no counts while this channel is turned off."
    );
  });

  it("says counts show once read, and promises nothing else", async () => {
    await expect(render({ _tag: "toCome" })).resolves.toContain(
      "Counts show here once Peal reads them."
    );
    await expect(render({ _tag: "none" })).resolves.toContain(
      "Peal has no counts for this post on this channel."
    );
    await expect(render({ _tag: "story" })).resolves.toContain(
      "Peal has no counts for stories."
    );
  });

  it("says a profile on LinkedIn gives no counts", async () => {
    await expect(
      render({ _tag: "uncounted", platform: "linkedin" })
    ).resolves.toContain(
      "LinkedIn gives Peal no counts for a profile’s posts."
    );
  });

  it("says when they were read in the reader's language", async () => {
    await expect(render(read, "fr")).resolves.toContain(
      "Relevée le 25 nov. 2026"
    );
  });
});

describe("the readings chart's lines", () => {
  it("are never lavender or yellow, and three of four are dashed", () => {
    const lines = Object.values(readingLines);

    expect(lines.map(({ color }) => color)).not.toContain("var(--chart-2)");
    expect(lines.map(({ color }) => color)).not.toContain("var(--chart-3)");
    expect(lines.filter(({ dash }) => dash !== "none")).toHaveLength(3);
  });
});
