import { describe, expect, it } from "@effect/vitest";
import { Cause, DateTime, Exit, Option } from "effect";
import { NextIntlClientProvider } from "next-intl";
import { FeedAddressRefused } from "peal-domain-publishing/Feeds/FeedAddressRefused.rejection";
import { FeedTemplateInvalid } from "peal-domain-publishing/Feeds/FeedTemplateInvalid.rejection";
import { FeedReadsLimited } from "peal-domain-publishing/Feeds/Follows.aggregate";
import { renderToStaticMarkup } from "react-dom/server";

import { FeedFieldsView, FeedItemView } from "#components/feeds/feed-views.tsx";
import type { Feed } from "#feeds/atoms.ts";
import { feedErrorOf } from "#feeds/feed-error.ts";
import { loadMessages } from "#i18n/messages.ts";

// Feeds in the web app: how a feed and its form read, in both languages,
// and how a refusal is explained.

const at = (iso: string) => DateTime.makeUnsafe(iso);

const feed: Feed = {
  channelIds: [],
  id: "0190f3a0-0000-7000-8000-0000000fe001",
  lastFailure: "serverError",
  mode: "queue",
  nextCheckAt: at("2026-06-16T08:04:00Z"),
  queueId: null,
  status: "active",
  stopReason: null,
  template: "{title}\n\n{link}",
  title: "A synthetic blog",
  url: "https://blog.example/feed.xml",
};

const render = async (locale: "en" | "fr", node: React.ReactNode) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      {node}
    </NextIntlClientProvider>
  );

describe("a feed", () => {
  it("says where it is and why its reads fail, in both languages", async () => {
    const english = await render(
      "en",
      <FeedItemView feed={feed} actions={null} items={null} />
    );

    const french = await render(
      "fr",
      <FeedItemView
        feed={{ ...feed, status: "stopped", stopReason: "gone" }}
        actions={null}
        items={null}
      />
    );

    expect(english).toContain("A synthetic blog");
    expect(english).toContain("Posts on a queue");
    expect(english).toContain("The last read failed: its site failed.");
    expect(french).toContain("Arrêté : son site indique qu’il n’existe plus.");
    expect(french).not.toContain("Peal réessaie plus tard");
  });

  it("names the placeholders its template takes, and warns about a queue", async () => {
    const fields = (
      <FeedFieldsView
        channels={[]}
        disabled={false}
        draft={{
          channelIds: [],
          mode: "draft",
          queueId: "",
          template: "{title}",
          url: "",
        }}
        mayQueue={false}
        queues={[]}
        onChange={() => {
          // Nothing changes while rendering to markup.
        }}
      />
    );

    await expect(render("en", fields)).resolves.toContain(
      "{title}, {link} and {summary} are replaced"
    );
    await expect(render("fr", fields)).resolves.toContain(
      "{title}, {link} et {summary} sont remplacés"
    );
    await expect(render("en", fields)).resolves.toContain(
      "Putting posts on a queue takes a role that schedules posts."
    );
  });
});

const refusal = (
  error: FeedAddressRefused | FeedTemplateInvalid | FeedReadsLimited
) => feedErrorOf(Exit.failCause(Cause.fail(error)));

describe("a refused feed", () => {
  it("is explained from the model's refusal", () => {
    expect(
      refusal(new FeedAddressRefused({ reason: "notPublic" }))
    ).toStrictEqual(Option.some({ key: "address", reason: "notPublic" }));
    expect(
      refusal(
        new FeedTemplateInvalid({
          placeholder: "author",
          reason: "unknownPlaceholder",
        })
      )
    ).toStrictEqual(
      Option.some({
        key: "template",
        placeholder: "author",
        reason: "unknownPlaceholder",
      })
    );
    expect(
      refusal(new FeedReadsLimited({ retryAfterSeconds: 90 }))
    ).toStrictEqual(Option.some({ key: "readsLimited", minutes: 2 }));
  });
});
