import { describe, expect, it } from "@effect/vitest";
import { Predicate } from "effect";

import { loadMessages } from "#i18n/messages.ts";
import { routing } from "#i18n/routing.ts";

interface Catalogue {
  readonly [key: string]: string | Catalogue;
}

// Every message as a [dotted key, text] pair.
const entries = (catalogue: Catalogue, prefix = ""): [string, string][] =>
  Object.entries(catalogue).flatMap(([key, value]): [string, string][] =>
    Predicate.isString(value)
      ? [[`${prefix}${key}`, value]]
      : entries(value, `${prefix}${key}.`)
  );

describe("message catalogues", () => {
  it.each(routing.locales)(
    "%s has every English key and no other",
    async (locale) => {
      const english = entries(await loadMessages(routing.defaultLocale));
      const translated = entries(await loadMessages(locale));

      expect(translated.map(([key]) => key).toSorted()).toStrictEqual(
        english.map(([key]) => key).toSorted()
      );
    }
  );

  it.each(routing.locales)(
    "%s gives example addresses on reserved domains only",
    async (locale) => {
      // example.com, .org, .net and the .example and .test names belong
      // to nobody (RFC 2606): any other domain is someone's.
      // A Mastodon handle is shown on Mastodon's own first instance,
      // which is where people know the form from: not an email address.
      const reserved =
        /@(?:(?:[\w-]+\.)*(?:example\.(?:com|org|net)|example|test)|mastodon\.social)$/u;

      const elsewhere = entries(await loadMessages(locale)).flatMap(
        ([key, text]) =>
          (text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu) ?? [])
            .map((address) => address.replace(/\.$/u, ""))
            .filter((address) => !reserved.test(address))
            .map((address) => `${key}: ${address}`)
      );

      expect(elsewhere).toStrictEqual([]);
    }
  );

  it.each(routing.locales)("%s has no empty message", async (locale) => {
    const empty = entries(await loadMessages(locale)).filter(
      ([, text]) => text.trim() === ""
    );

    expect(empty).toStrictEqual([]);
  });
});
