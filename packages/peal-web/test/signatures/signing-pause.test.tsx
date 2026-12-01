import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { renderToStaticMarkup } from "react-dom/server";

import { SignaturePause } from "#components/posts/signature-pause.tsx";
import { loadMessages } from "#i18n/messages.ts";
import { pausesToCheck, textsChanged } from "#signatures/signing-pause.ts";

const accountId = SocialAccountId.make("00000000-0000-7000-8000-000000000001");

// A part, with a text of its own on the account when `own` is given.
const part = (text: string, own?: string) =>
  own === undefined
    ? { delaySeconds: 0, media: [], text }
    : {
        delaySeconds: 0,
        media: [],
        overrides: [{ socialAccountId: accountId, text: own }],
        text,
      };

const sent = { parts: [part("Hello", "On this channel")] };

const savedAs = (text: string, own: string) => ({
  parts: [part(text, own)],
});

const unsigned = savedAs("Hello", "On this channel");

describe(textsChanged, () => {
  it("is false when what was saved is what was shown", () => {
    expect(textsChanged(sent, unsigned)).toBeFalsy();
  });

  it("sees a signature under the common text or under an account's own", () => {
    expect(
      textsChanged(sent, savedAs("Hello\n\nThe studio", "On this channel"))
    ).toBeTruthy();
    expect(
      textsChanged(sent, savedAs("Hello", "On this channel\n\nThe studio"))
    ).toBeTruthy();
  });

  it("sees a text of its own a signature gave an account", () => {
    expect(textsChanged({ parts: [part("Hello")] }, unsigned)).toBeTruthy();
  });

  it("sees a signature under a thread's last part", () => {
    const thread = { parts: [part("First"), part("Last")] };

    expect(
      textsChanged(thread, {
        parts: [part("First"), part("Last\n\nThe studio")],
      })
    ).toBeTruthy();
    expect(textsChanged(thread, thread)).toBeFalsy();
  });
});

describe(pausesToCheck, () => {
  it("stops a schedule whose save created the post and the model signed a text", () => {
    expect(pausesToCheck({ created: true, signed: true })).toBeTruthy();
  });

  it("goes on when the signatures changed nothing, or none was asked", () => {
    expect(pausesToCheck({ created: true, signed: false })).toBeFalsy();
  });

  it("goes on for a post that existed: the second Schedule, or a draft", () => {
    expect(pausesToCheck({ created: false, signed: false })).toBeFalsy();
  });
});

const render = async (
  locale: "en" | "fr",
  props: Parameters<typeof SignaturePause>[0]
) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="UTC"
    >
      <SignaturePause {...props} />
    </NextIntlClientProvider>
  );

describe(SignaturePause, () => {
  it("keeps an empty status region on the page until there is news", async () => {
    const html = await render("en", { shown: false, willWait: false });

    expect(html).toContain("<output");
    expect(html).not.toContain("signature");
  });

  it("says nothing is scheduled yet, and names the button to choose again", async () => {
    const [english, french, waiting] = await Promise.all([
      render("en", { shown: true, willWait: false }),
      render("fr", { shown: true, willWait: false }),
      render("en", { shown: true, willWait: true }),
    ]);

    expect(english).toContain(
      "Nothing is scheduled yet: check the text and the character counts, then choose Schedule again."
    );
    expect(french).toContain("puis choisissez de nouveau Programmer.");
    expect(waiting).toContain("then choose Ask for approval again.");
  });
});
