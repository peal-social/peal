import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";

import { DataDeletionStatusView } from "#components/channels/data-deletion-status.tsx";
import { loadMessages } from "#i18n/messages.ts";

const inMessages = async (locale: "en" | "fr", element: React.ReactElement) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      {element}
    </NextIntlClientProvider>
  );

describe(DataDeletionStatusView, () => {
  it("tells a request carried out, without a date before it runs in a browser", async () => {
    const html = await inMessages(
      "en",
      <DataDeletionStatusView
        lookup={{
          _tag: "found",
          app: "facebook",
          channelsDeleted: 2,
          completedAt: Date.UTC(2026, 10, 9),
          confirmationCode: "0123456789abcdef0123456789abcdef",
        }}
      />
    );

    expect(html).toContain(
      "Confirmation code: 0123456789abcdef0123456789abcdef"
    );
    expect(html).toContain(
      "Done: Peal deleted the accounts it had connected through Facebook"
    );
  });

  it("says when no request has the code, or the status is out of reach", async () => {
    await expect(
      inMessages("fr", <DataDeletionStatusView lookup={{ _tag: "notFound" }} />)
    ).resolves.toContain("Aucune demande n’a ce code de confirmation.");
    await expect(
      inMessages(
        "en",
        <DataDeletionStatusView lookup={{ _tag: "unavailable" }} />
      )
    ).resolves.toContain("The status could not be read.");
  });
});
