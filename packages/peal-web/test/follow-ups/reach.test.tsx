import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { RuleReachView } from "#components/follow-ups/follow-up-views.tsx";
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

describe("where a rule acts", () => {
  const reached = [
    { comment: true, platform: "x", repost: false, socialAccountId: "a-x" },
    {
      comment: false,
      platform: "linkedin",
      repost: false,
      socialAccountId: "a-li",
    },
  ];

  it("names each account's platform and what goes out there", async () => {
    const html = await render(
      "en",
      <RuleReachView
        reached={reached}
        rule={{ comment: "Thanks", repost: true }}
      />
    );

    expect(html).toContain("X: comment yes, repost not yet");
    expect(html).toContain(
      "LinkedIn: comment forbidden by the platform’s rules"
    );
  });

  it("says nothing before any account is reached", async () => {
    await expect(
      render(
        "fr",
        <RuleReachView reached={[]} rule={{ comment: null, repost: true }} />
      )
    ).resolves.toBe("");
  });
});
