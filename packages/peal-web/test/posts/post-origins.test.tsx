import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PostOrigins } from "#components/posts/post-origins.tsx";
import { loadMessages } from "#i18n/messages.ts";

type Origins = ComponentProps<typeof PostOrigins>["post"];

const unknown: Origins = {
  authorId: null,
  origin: { createdVia: null, scheduledBy: null, scheduledVia: null },
};

const render = async (
  locale: "en" | "fr",
  post: Origins,
  viewerId: string | null = null
) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
    >
      <PostOrigins post={post} viewerId={viewerId} />
    </NextIntlClientProvider>
  );

describe(PostOrigins, () => {
  it("shows nothing for a post with no origin known", async () => {
    await expect(render("en", unknown)).resolves.toBe("");
  });

  it("tells a post made in the web app by the reader, and scheduled by someone else", async () => {
    const html = await render(
      "en",
      {
        authorId: "member-1",
        origin: {
          createdVia: { _tag: "Web" },
          scheduledBy: "member-2",
          scheduledVia: { _tag: "Web" },
        },
      },
      "member-1"
    );

    expect(html).toContain("<p>Created in the web app by you</p>");
    expect(html).toContain("<p>Scheduled in the web app</p>");
  });

  it("tells an API key and an application without their ids", async () => {
    const html = await render("en", {
      authorId: "member-1",
      origin: {
        createdVia: { _tag: "ApiKey", keyId: "key-synthetic-1" },
        scheduledBy: "member-1",
        scheduledVia: { _tag: "Application", clientId: "client-synthetic-1" },
      },
    });

    expect(html).toContain("<p>Created with an API key</p>");
    expect(html).toContain("<p>Scheduled by an application</p>");
    expect(html).not.toContain("synthetic");
  });

  it("speaks French", async () => {
    const html = await render("fr", {
      authorId: null,
      origin: {
        createdVia: { _tag: "ApiKey", keyId: "k" },
        scheduledBy: null,
        scheduledVia: null,
      },
    });

    expect(html).toContain("Création avec une clé d’API");
  });
});
