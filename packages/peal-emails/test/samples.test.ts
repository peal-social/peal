import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, expectTypeOf, it } from "vitest";

import {
  accountSamples,
  digestSample,
  identity,
  noticeSamples,
  noticeUrl,
  reasonSamples,
  welcomeSample,
  workspaceName,
} from "../previews/_support/samples.ts";
import {
  emailAssets,
  renderNoticeEmail,
  renderWeeklyDigest,
  renderAccountEmail,
  renderWelcomeEmail,
} from "../src/index.ts";
import type {
  AccountEmail,
  Letterhead,
  Locale,
  NoticeEvent,
  RenderedEmail,
} from "../src/index.ts";
import { accountEmail, letterhead, weeklyDigest } from "./support.ts";

interface Sample {
  /** The most its HTML may weigh, in kB. */
  readonly kilobytes: number;
  readonly name: string;
  readonly render: (on?: Letterhead) => Promise<RenderedEmail>;
  readonly url: string;
}

// What an email weighs at most: far from where Gmail clips it.
const messageKilobytes = 20;

const samplesIn = (locale: Locale): readonly Sample[] => [
  ...Object.entries(accountSamples(locale)).map(([name, email]) => ({
    kilobytes: messageKilobytes,
    name,
    render: async (on = letterhead) => await renderAccountEmail(email, on),
    url: email.url,
  })),
  ...[
    ...Object.entries(noticeSamples),
    ...reasonSamples.map((event) => [event._tag, event] as const),
  ].map(([name, event]) => ({
    kilobytes: messageKilobytes,
    name,
    render: async (on = letterhead) =>
      await renderNoticeEmail(
        { event, locale, url: noticeUrl, workspaceName },
        on
      ),
    url: noticeUrl,
  })),
  {
    kilobytes: messageKilobytes,
    name: "welcome",
    render: async (on = letterhead) =>
      await renderWelcomeEmail(welcomeSample(locale), on),
    url: welcomeSample(locale).url,
  },
  {
    kilobytes: 40,
    name: "weeklyDigest",
    render: async (on = letterhead) =>
      await renderWeeklyDigest(digestSample(locale), on),
    url: digestSample(locale).calendarUrl,
  },
];

const placeholder = /\{\w+\}/u;

// What React escapes in text.
const entities = new Map([
  ["&", "&amp;"],
  ['"', "&quot;"],
  ["'", "&#x27;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);

const escaped = (words: string): string =>
  words.replaceAll(/["&'<>]/gu, (character) => entities.get(character) ?? "");

const picturesOf = (html: string): readonly string[] =>
  html.match(/<img [^>]*>/gu) ?? [];

const attributeOf = (tag: string, name: string): string | undefined =>
  new RegExp(` ${name}="(?<value>[^"]*)"`, "u").exec(tag)?.groups?.["value"];

const sourcesOf = (html: string): readonly (string | undefined)[] =>
  picturesOf(html).map((picture) => attributeOf(picture, "src"));

const assetsIn = `${letterhead.assetsUrl}/`;

const stated: Letterhead = { ...letterhead, identity: `${identity} <&> Co` };

describe.each(["en", "fr"] as const)("every email, in %s", (locale) => {
  it.each(samplesIn(locale))(
    "$name is whole: no placeholder left, its link in both parts, light",
    async ({ kilobytes, render, url }) => {
      const { html, subject, text } = await render();

      for (const part of [html, subject, text]) {
        expect(part).not.toMatch(placeholder);
        expect(part).not.toContain("undefined");
      }

      expect(subject.trim()).not.toBe("");
      expect(text).toContain(url);
      expect(html).toContain(`href="${url.replaceAll("&", "&amp;")}"`);
      expect(html).toMatch(new RegExp(`<html [^>]*lang="${locale}"`, "u"));
      expect(Buffer.byteLength(html)).toBeLessThan(kilobytes * 1024);
    }
  );

  it.each(samplesIn(locale))(
    "$name shows pictures of the server's alone, at addresses that say nothing of the reader",
    async ({ render }) => {
      const { html } = await render();

      for (const picture of picturesOf(html)) {
        expect(attributeOf(picture, "alt")).toBe("");
        expect(attributeOf(picture, "width")).toMatch(/^\d+$/u);
        expect(attributeOf(picture, "height")).toMatch(/^\d+$/u);
      }

      const names = sourcesOf(html).map((source) =>
        source?.startsWith(assetsIn) === true
          ? source.slice(assetsIn.length)
          : source
      );

      expect(
        names.filter((name) => name === undefined || !emailAssets.has(name))
      ).toStrictEqual([]);
      expect(names.length).toBeGreaterThanOrEqual(3);
      expect(html).not.toMatch(/background-image|url\(|data:|srcset/u);
    }
  );

  it.each(samplesIn(locale))(
    "$name states who sends, last, where the server does",
    async ({ render }) => {
      const plain = await render();
      const signed = await render(stated);
      const line = stated.identity ?? "";

      expect(signed.subject).toBe(plain.subject);
      expect(signed.text).toBe(`${plain.text}\n\n${line}`);
      expect(signed.html.split(escaped(line))).toHaveLength(2);
      // After the card, whose last picture closes it.
      expect(signed.html.indexOf(escaped(line))).toBeGreaterThan(
        signed.html.indexOf("footer.png")
      );
      expect(`${plain.html}${plain.text}`).not.toContain(identity);
    }
  );

  // The tests that read emails from Mailpit, the server's and the
  // end-to-end run's, take the first address of the text.
  it.each(Object.entries(accountSamples(locale)))(
    "%s has its link as the first address of its text",
    async (_, email) => {
      const { text } = await accountEmail(email);

      expect(/https?:\/\/\S+/u.exec(text)?.[0]).toBe(email.url);
    }
  );

  it("the welcome has its link as the first address of its text", async () => {
    const { text } = await renderWelcomeEmail(welcomeSample(locale), stated);

    expect(/https?:\/\/\S+/u.exec(text)?.[0]).toBe(welcomeSample(locale).url);
  });

  it("is escaped by React once, and no more", async () => {
    const { html } = await weeklyDigest(digestSample(locale));

    expect(html).toContain("Studio &lt;Nord&gt; &amp; Co");
    expect(html).not.toContain("&amp;lt;");
    expect(html).not.toContain("<b>soon</b>");
  });
});

interface Tagged {
  readonly _tag: string;
}

type TagOf<Samples extends Readonly<Record<string, Tagged>>> =
  Samples[keyof Samples]["_tag"];

describe("the samples", () => {
  it("hold every account email and every notice", () => {
    expectTypeOf<
      Exclude<AccountEmail["_tag"], TagOf<ReturnType<typeof accountSamples>>>
    >().toBeNever();
    expectTypeOf<
      Exclude<NoticeEvent["_tag"], TagOf<typeof noticeSamples>>
    >().toBeNever();
  });

  it("eagerly imports react-dom/server in src/render.tsx so missing peer deps fail at load time", () => {
    const renderSource = readFileSync(
      path.join(import.meta.dirname, "../src/render.tsx"),
      "utf-8"
    );

    expect(renderSource).toContain('import "react-dom/server";');
  });
});
