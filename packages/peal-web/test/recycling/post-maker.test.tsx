import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PostMakerView } from "#components/recycling/post-maker-view.tsx";
import { loadMessages } from "#i18n/messages.ts";

// Synthetic ids only.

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

describe("the rule that made a post", () => {
  it("names a recycling rule's repeat, and a feed's item, with their link", async () => {
    await expect(
      render(
        "en",
        <PostMakerView
          link={<span>See the rule</span>}
          maker={{ _tag: "Recycling", occurrence: 3, ruleId: "r-1" }}
        />
      )
    ).resolves.toContain("Repeat 3 of another post, made by a rule.");
    await expect(
      render(
        "fr",
        <PostMakerView
          link={<span>Voir le flux</span>}
          maker={{ _tag: "Feed", feedId: "f-1" }}
        />
      )
    ).resolves.toContain("Faite à partir d’un élément d’un flux.");
  });

  it("says nothing of a post a member wrote", async () => {
    await expect(
      render("en", <PostMakerView link={null} maker={{ _tag: "None" }} />)
    ).resolves.toBe("");
  });
});
