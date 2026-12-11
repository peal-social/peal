import { describe, expect, it } from "@effect/vitest";
import { Option } from "effect";
import {
  catalogSectionsOf,
  connectPlatformOf,
  featureSentenceOf,
  knownPlatforms,
  platformNameOf,
} from "#channels/connect-view.ts";
import { categoryOf, channelCategories, featuresOf } from "#channels/platform-features.ts";
import { createTranslator } from "#i18n/translator.ts";
import { navigationOf } from "#shell/navigation.ts";
import { pageLabelOf } from "#shell/workspace-commands.ts";

const en = createTranslator("en");
const fr = createTranslator("fr");

describe(catalogSectionsOf, () => {
  it("puts every platform once under its kind, in the kinds' order", () => {
    const sections = catalogSectionsOf(en, "");

    expect(sections.map(({ category }) => category)).toStrictEqual([...channelCategories]);
    expect(sections.flatMap(({ platforms }) => platforms).toSorted()).toStrictEqual(
      knownPlatforms.map(({ id }) => id).toSorted(),
    );

    for (const { category, platforms } of sections) {
      for (const platform of platforms) {
        expect(categoryOf(platform)).toBe(category);
      }
    }
  });

  it("keeps only the matching platforms and leaves out a kind with none", () => {
    const sections = catalogSectionsOf(en, "  MASTO ");

    expect(sections).toStrictEqual([{ category: "social", platforms: ["mastodon"] }]);
  });

  it("matches the platform's id as well as its name", () => {
    expect(catalogSectionsOf(en, "devto").flatMap(({ platforms }) => platforms)).toStrictEqual([
      "devto",
    ]);
  });

  it("finds a kind of channel's platforms by its name, accents and case aside", () => {
    const sections = catalogSectionsOf(fr, "  RESEAUX ");

    expect(sections.map(({ category }) => category)).toStrictEqual(["social"]);
    expect(catalogSectionsOf(en, "CHÂTS").map(({ category }) => category)).toStrictEqual(["chat"]);
  });

  it("answers no section for a search that matches nothing", () => {
    expect(catalogSectionsOf(fr, "zzz-nothing")).toStrictEqual([]);
  });
});

describe(connectPlatformOf, () => {
  it("reads the platform an address names, WordPress.com spelt with a hyphen", () => {
    expect(connectPlatformOf("mastodon")).toStrictEqual(Option.some("mastodon"));
    expect(connectPlatformOf("wordpress-com")).toStrictEqual(Option.some("wordpressCom"));
    expect(connectPlatformOf("unknown-network")).toStrictEqual(Option.none());
  });
});

describe(featureSentenceOf, () => {
  it("names each thing Peal does on the platform, from the Channels list's labels, in one sentence", () => {
    for (const [tr, locale] of [
      [en, "en"],
      [fr, "fr"],
    ] as const) {
      const features = featuresOf("facebook");
      const sentence = featureSentenceOf(tr, locale, "facebook");
      const [first, ...rest] = features.map((feature) =>
        tr.t("ChannelsPage.list.feature", { feature }),
      );

      expect(rest.length).toBeGreaterThan(0);
      expect(sentence.startsWith(first ?? "")).toBe(true);

      for (const label of rest) {
        expect(sentence).toContain(label.toLocaleLowerCase(locale));
      }
    }
  });

  it("is the one label alone for a platform with one feature", () => {
    const single = knownPlatforms.find(({ id }) => featuresOf(id).length === 1);

    expect(single).toBeDefined();

    if (single !== undefined) {
      const [only] = featuresOf(single.id);

      expect(featureSentenceOf(en, "en", single.id)).toBe(
        en.t("ChannelsPage.list.feature", { feature: only ?? "posts" }),
      );
    }
  });
});

describe(platformNameOf, () => {
  it("names WordPress.com for the breadcrumb, not its id", () => {
    expect(platformNameOf(en, "wordpressCom")).toBe("WordPress.com");
  });

  it("puts a platform's page under the catalogue, by the catalogue's own name", () => {
    const { breadcrumb } = navigationOf({
      pathname: "/ws_1/channels/new/mastodon",
      permissions: [],
      workspace: "ws_1",
    });

    for (const tr of [en, fr]) {
      expect(breadcrumb.trail.map((crumb) => pageLabelOf(tr, crumb))).toStrictEqual([
        pageLabelOf(tr, "channels"),
        tr.t("ChannelsPage.catalogue.title"),
      ]);
    }
  });
});
