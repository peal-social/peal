import { RegistryProvider } from "@effect/atom-react";
import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";

import type { Connectable } from "#channels/connect-api.ts";
import { ConnectForm } from "#components/channels/connect-forms.tsx";
import { loadMessages } from "#i18n/messages.ts";

const workspaceId = "5b1c5f7e-3d2a-4c1b-9e8f-7a6b5c4d3e2f";

const render = async (
  locale: "en" | "fr",
  connectable: Connectable,
  account: string | null = null
) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      <RegistryProvider>
        <ConnectForm
          account={account}
          connectable={connectable}
          platform={connectable.platform}
          workspaceId={workspaceId}
          onConnected={() => {
            // The page goes back to the channels.
          }}
        />
      </RegistryProvider>
    </NextIntlClientProvider>
  );

describe(ConnectForm, () => {
  it("asks Bluesky's handle and an app password, typed unseen", async () => {
    const html = await render("en", {
      platform: "bluesky",
      server: false,
      signIn: "secret",
    });

    expect(html).toContain("App password");
    expect(html).toContain("you.bsky.social");
    expect(html).toContain('type="password"');
    expect(html).toContain(">Connect Bluesky<");
    expect(html).toContain("Never your account’s own password");
  });

  it("says it in French", async () => {
    const html = await render("fr", {
      platform: "bluesky",
      server: false,
      signIn: "secret",
    });

    expect(html).toContain("Mot de passe d’application");
    expect(html).toContain(">Connecter Bluesky<");
  });

  it("asks a Mastodon instance first, as the server names one", async () => {
    const html = await render("en", {
      platform: "mastodon",
      server: true,
      signIn: "page",
    });

    expect(html).toContain('id="mastodon-instance"');
    expect(html).toContain("Connect Mastodon");
  });

  it("offers a button where the sign-in needs nothing typed", async () => {
    const html = await render("en", {
      platform: "x",
      server: false,
      signIn: "page",
    });

    expect(html).toContain(">Connect X<");
    expect(html).not.toContain("<input");
  });

  it("gives Meta's platforms their own words", async () => {
    const html = await render("en", {
      platform: "facebook",
      server: false,
      signIn: "page",
    });

    expect(html).toContain("Connect Facebook Pages");
  });
});
