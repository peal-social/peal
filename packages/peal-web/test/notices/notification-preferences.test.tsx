import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";

import { PreferencesFields } from "#components/notices/notification-preferences-form.tsx";
import { loadMessages } from "#i18n/messages.ts";

const preferences = {
  email: {
    automations: true,
    comments: true,
    feedStopped: true,
    postFailed: true,
    postPublished: false,
    postReview: true,
    postUnconfirmed: true,
    recyclingEnded: true,
    socialAccountReconnect: true,
    webhookFailing: true,
    weeklyDigest: false,
  },
  everyPost: false,
};

const render = async (locale: "en" | "fr") => {
  const messages = await loadMessages(locale);

  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <PreferencesFields
        preferences={preferences}
        saving={false}
        onChange={() => {
          // Nothing changes while rendering to markup.
        }}
      />
    </NextIntlClientProvider>
  );
};

// Each choice by its label's text, and whether its switch is on. ui-sdk's
// switch is a button with the switch role, which carries the id the label
// names and the checked state.
const choices = (html: string) => {
  const switches = new Map(
    [...html.matchAll(/<button (?<attrs>[^>]*role="switch"[^>]*)>/gu)].map(
      ({ groups }) => {
        const attrs = groups?.["attrs"] ?? "";

        return [
          /\bid="(?<id>[^"]+)"/u.exec(attrs)?.groups?.["id"],
          attrs.includes('aria-checked="true"'),
        ];
      }
    )
  );

  return new Map(
    [
      ...html.matchAll(
        /<label for="(?<id>[^"]+)"[^>]*>(?<text>[^<]+)<\/label>/gu
      ),
    ].map(({ groups }) => [
      groups?.["text"],
      {
        checked: switches.get(groups?.["id"]) === true,
        labelled: switches.has(groups?.["id"]),
      },
    ])
  );
};

describe(PreferencesFields, () => {
  it("labels each choice, under a heading, in the reader's language", async () => {
    const english = await render("en");
    const french = await render("fr");

    expect(english).toContain("<h2");
    expect(english).toContain("Email me when");
    expect(french).toContain("M’envoyer un e-mail quand");

    expect(choices(english)).toStrictEqual(
      new Map([
        ["A post did not go out", { checked: true, labelled: true }],
        [
          "A post may have gone out, and needs checking on the platform",
          { checked: true, labelled: true },
        ],
        [
          "A post waits for my approval, or a post I follow is commented on, approved or sent back",
          { checked: true, labelled: true },
        ],
        ["A post stops repeating", { checked: true, labelled: true }],
        ["A feed stops making posts", { checked: true, labelled: true }],
        [
          "A follow-up or comment reply rule stops by itself, or follow-ups do not go out",
          { checked: true, labelled: true },
        ],
        [
          "A channel must be reconnected, now or soon, or its direct messages were turned off",
          { checked: true, labelled: true },
        ],
        [
          "People comment on published posts",
          { checked: true, labelled: true },
        ],
        [
          "Deliveries to a webhook endpoint fail for good, at most once a day for each endpoint",
          { checked: true, labelled: true },
        ],
        ["A post went out", { checked: false, labelled: true }],
        [
          "A week starts: what went out last week and what is planned, each Monday",
          { checked: false, labelled: true },
        ],
        [
          "Every post of my workspaces, not only the ones I wrote",
          { checked: false, labelled: true },
        ],
      ])
    );
  });

  it("says what the weekly digest holds, and when it comes", async () => {
    const english = await render("en");
    const french = await render("fr");

    expect(english).toContain(
      "Counts and the start of each post’s text, for the workspaces whose posts you may read, with days in UTC."
    );
    expect(
      choices(french).get(
        "Une semaine commence : ce qui est parti la semaine passée et ce qui est prévu, chaque lundi"
      )
    ).toStrictEqual({ checked: false, labelled: true });
  });

  it("asks apart whether to hear about other members' posts", async () => {
    const english = await render("en");
    const french = await render("fr");

    expect(english).toContain("Tell me about");
    expect(english).toContain("You always hear about your own posts.");
    expect(french).toContain("Me prévenir pour");
    expect(
      choices(french).get(
        "Toutes les publications de mes espaces de travail, pas seulement les miennes"
      )
    ).toStrictEqual({ checked: false, labelled: true });
  });
});
