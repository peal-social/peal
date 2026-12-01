import { RegistryProvider } from "@effect/atom-react";
import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";

import type { Channel } from "#channels/accounts.ts";
import { ChannelRow } from "#components/channels/channel-row.tsx";
import { RenameChannelFields } from "#components/channels/rename-channel.tsx";
import type { LinkComponent } from "#components/shell/sidebar-view.tsx";
import { loadMessages } from "#i18n/messages.ts";

const channel: Channel = {
  avatarUrl: null,
  login: null,
  displayName: "Peal Example",
  handle: "@peal_example@social.example",
  id: "00000000-0000-7000-8000-000000000001",
  label: null,
  platform: "mastodon",
  status: "reconnectNeeded",
};

const off: Channel = {
  ...channel,
  status: "disabled",
};

// The app's link, as a plain anchor: a view under test runs without Next.
const link: LinkComponent = ({ children, href, ...props }) => (
  <a href={href} {...props}>
    {children}
  </a>
);

const render = async (
  locale: "en" | "fr",
  props: Partial<Parameters<typeof ChannelRow>[0]> = {}
) => {
  const messages = await loadMessages(locale);

  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <RegistryProvider>
        <ChannelRow
          channel={channel}
          workspaceId="5b1c5f7e-3d2a-4c1b-9e8f-7a6b5c4d3e2f"
          canConnect
          canDisconnect
          link={link}
          {...props}
        />
      </RegistryProvider>
    </NextIntlClientProvider>
  );
};

// An Instagram channel through the way in given, in English.
const instagram = async (
  login: "facebookLogin" | "instagramLogin" | "unifiedLogin"
) =>
  await render("en", {
    channel: {
      ...channel,
      login,
      handle: "@studio_example",
      platform: "instagram",
    },
  });

describe(ChannelRow, () => {
  it("says the channel needs reconnecting, and offers to", async () => {
    const html = await render("en");

    expect(html).toContain("Reconnect needed");
    expect(html).toContain("Mastodon · @peal_example@social.example");
    expect(html).toContain(">Reconnect<");
    expect(html).toContain(">Disconnect<");
  });

  it("reconnects through the platform's form, naming the channel", async () => {
    const html = await render("en");

    expect(html).toContain(
      'href="/5b1c5f7e-3d2a-4c1b-9e8f-7a6b5c4d3e2f/channels/new/mastodon?account=00000000-0000-7000-8000-000000000001"'
    );
  });

  it("reconnects a website with a new application password, in a dialog on its row", async () => {
    const html = await render("en", {
      channel: { ...channel, handle: "blog.example", platform: "wordpress" },
    });

    expect(html).toContain(">Reconnect<");
    expect(html).toContain(">Disconnect<");
  });

  it("says by when a token Peal cannot renew must be connected again", async () => {
    const html = await render("en", {
      channel: {
        ...channel,
        status: "active",
        tokenExpiresAt: Date.UTC(2027, 0, 19, 10),
        tokenRenews: false,
      },
    });

    expect(html).toContain("Must be reconnected by January 19, 2027");
  });

  it("says nothing of a token Peal renews by itself", async () => {
    const html = await render("en", {
      channel: {
        ...channel,
        status: "active",
        tokenExpiresAt: Date.UTC(2027, 0, 19, 10),
        tokenRenews: true,
      },
    });

    expect(html).not.toContain("Must be reconnected by");
  });

  it("names the account in each button, for rows read out of order", async () => {
    const [english, french] = await Promise.all([render("en"), render("fr")]);

    expect(english).toContain(
      'aria-label="Reconnect @peal_example@social.example on Mastodon"'
    );
    expect(english).toContain(
      'aria-label="Disconnect @peal_example@social.example"'
    );
    expect(french).toContain(
      'aria-label="Reconnecter @peal_example@social.example sur Mastodon"'
    );
    expect(french).toContain(
      'aria-label="Déconnecter @peal_example@social.example"'
    );
  });

  it("wears no state while it posts", async () => {
    const html = await render("fr", {
      channel: { ...channel, status: "active" },
    });

    expect(html).not.toContain("Connecté");
    expect(html).not.toContain("À reconnecter");
  });

  it("says a channel waits for room in the plan, and offers no power switch", async () => {
    const [english, french] = await Promise.all([
      render("en", { channel: { ...channel, status: "pending" } }),
      render("fr", { channel: { ...channel, status: "pending" } }),
    ]);

    expect(english).toContain("Waiting for room");
    expect(english).toContain(
      "it waits for room in the billing account’s plan"
    );
    expect(english).not.toContain(">Turn off<");
    expect(french).toContain("En attente de place");
  });

  it("offers nothing a member may not do", async () => {
    const html = await render("en", {
      canConnect: false,
      canDisconnect: false,
    });

    expect(html).not.toContain(">Reconnect<");
    expect(html).not.toContain(">Disconnect<");
  });

  it("puts the workspace's name first, and keeps the platform's beside it", async () => {
    const html = await render("en", {
      channel: { ...channel, label: "Client A", status: "active" },
    });

    expect(html).toContain(">Client A<");
    expect(html).toContain(
      "Mastodon · Peal Example · @peal_example@social.example"
    );
    expect(html).toContain(
      'aria-label="Rename Client A (@peal_example@social.example)"'
    );
    expect(html).toContain(
      'aria-label="Turn off Client A (@peal_example@social.example)"'
    );
  });

  it("offers to rename and to turn off a channel that is on", async () => {
    const [english, french] = await Promise.all([
      render("en", { channel: { ...channel, status: "active" } }),
      render("fr", { channel: { ...channel, status: "active" } }),
    ]);

    expect(english).toContain(">Rename<");
    expect(english).toContain(">Turn off<");
    expect(english).not.toContain(">Turn on<");
    expect(french).toContain(">Renommer<");
    expect(french).toContain(">Désactiver<");
  });

  it("says how to turn a channel back on, and offers to", async () => {
    const html = await render("en", { channel: off });

    expect(html).toContain("Turned off");
    expect(html).toContain(
      "Nothing goes out on this channel while it is off. Choose Turn on to post on it again."
    );
    expect(html).toContain(">Turn on<");
    expect(html).not.toContain(">Turn off<");
    expect(html).not.toContain("reconnecting once");
  });

  it("says it in French", async () => {
    const html = await render("fr", { channel: off });

    expect(html).toContain("Choisissez Réactiver pour y publier à nouveau.");
    expect(html).toContain(">Réactiver<");
  });

  it("tells a member who may not turn it on who can", async () => {
    const html = await render("en", {
      canConnect: false,
      canDisconnect: false,
      channel: off,
    });

    expect(html).toContain(
      "An owner or an admin of the workspace can turn it back on."
    );
    expect(html).not.toContain(">Turn on<");
    expect(html).not.toContain(">Rename<");
  });

  it("says which way in an Instagram channel came through", async () => {
    await expect(instagram("instagramLogin")).resolves.toContain(
      "Instagram (Instagram Login) · @studio_example"
    );
    await expect(instagram("facebookLogin")).resolves.toContain(
      "Instagram (through a Facebook Page) · @studio_example"
    );
    await expect(instagram("unifiedLogin")).resolves.toContain(
      "Instagram (through a business portfolio) · @studio_example"
    );
  });
});

const fields = async (locale: "en" | "fr", value: string) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      <RenameChannelFields
        id="name"
        value={value}
        disabled={false}
        onChange={() => {
          // The dialog keeps what is typed.
        }}
      />
    </NextIntlClientProvider>
  );

describe(RenameChannelFields, () => {
  it("says the name stays in Peal, in both languages", async () => {
    const [english, french] = await Promise.all([
      fields("en", "Client A"),
      fields("fr", "Client A"),
    ]);

    expect(english).toContain('value="Client A"');
    expect(english).toContain(
      "Shown in Peal only, beside the account’s handle, and sent to no platform."
    );
    expect(english).toContain('aria-describedby="name-hint"');
    expect(english).not.toContain("longer than");
    expect(french).toContain(
      "Affiché dans Peal seulement, à côté de l’identifiant du compte, et envoyé à aucune plateforme."
    );
  });

  it("says when a name is too long", async () => {
    const html = await fields("en", "a".repeat(61));

    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("This name is longer than 60 characters.");
  });
});
