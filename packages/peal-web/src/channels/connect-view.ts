import { Option, Schema } from "effect";
import { Html } from "effect/ui/html";
import { Platform as ChannelPlatformSchema } from "peal-domain-social-accounts/Platform";
import type { Platform as ChannelPlatform } from "peal-domain-social-accounts/Platform";
import { platformMark } from "peal-ui/effect/brand-mark";
import { uiButton, uiEmptyState, uiSearchField } from "peal-ui/effect/primitives";
import {
  uiCatalogCard,
  uiCatalogPage,
  uiCatalogSection,
} from "peal-ui/effect/workspace/catalog-page";
import { categoryOf, channelCategories, featuresOf } from "#channels/platform-features.ts";
import type { ChannelCategory } from "#channels/platform-features.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

type Translator = ReturnType<typeof createTranslator>;

/** Every platform the catalogue offers, in its order, with its own name. */
export const knownPlatforms: readonly {
  readonly id: ChannelPlatform;
  readonly name: string;
}[] = [
  { id: "bluesky", name: "Bluesky" },
  { id: "facebook", name: "Facebook" },
  { id: "googleBusiness", name: "Google Business Profile" },
  { id: "instagram", name: "Instagram" },
  { id: "linkedin", name: "LinkedIn" },
  { id: "mastodon", name: "Mastodon" },
  { id: "pinterest", name: "Pinterest" },
  { id: "snapchat", name: "Snapchat" },
  { id: "threads", name: "Threads" },
  { id: "tiktok", name: "TikTok" },
  { id: "whatsapp", name: "WhatsApp" },
  { id: "x", name: "X" },
  { id: "youtube", name: "YouTube" },
  { id: "wordpress", name: "WordPress" },
  { id: "wordpressCom", name: "WordPress.com" },
  { id: "devto", name: "DEV" },
  { id: "hashnode", name: "Hashnode" },
  { id: "slack", name: "Slack" },
  { id: "discord", name: "Discord" },
  { id: "telegram", name: "Telegram" },
];

const decodePlatform = Schema.decodeUnknownOption(ChannelPlatformSchema);

/**
 * The platform a Connect page's address names (`wordpress-com` spells
 * WordPress.com), if Peal knows it.
 */
export const connectPlatformOf = (raw: string): Option.Option<ChannelPlatform> =>
  decodePlatform(raw === "wordpress-com" ? "wordpressCom" : raw);

/** A platform's name, in the locale's words. */
export const platformNameOf = (tr: Translator, platform: ChannelPlatform): string =>
  tr.t("ChannelsPage.platform", { platform });

/**
 * What Peal does on a platform, as one sentence from the Channels list's
 * feature labels: "Posts, analytics, and comments".
 */
export const featureSentenceOf = (
  tr: Translator,
  locale: "en" | "fr",
  platform: ChannelPlatform,
): string => {
  const labels = featuresOf(platform).map((feature, index) => {
    const label = tr.t("ChannelsPage.list.feature", { feature });

    return index === 0 ? label : label.toLocaleLowerCase(locale);
  });

  return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(labels);
};

/** A catalogue section: a category and its platforms that match the search. */
export interface CatalogSection {
  readonly category: ChannelCategory;
  readonly platforms: readonly ChannelPlatform[];
}

// Lower case without accents, so "reseau" finds "Réseau social".
const foldedOf = (text: string): string =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * The catalogue's sections for a search: each category in its order with
 * the platforms whose name (in either spelling), id or kind of channel
 * holds the search, accents and case aside, leaving out a category with
 * none.
 */
export const catalogSectionsOf = (tr: Translator, query: string): readonly CatalogSection[] => {
  const q = foldedOf(query.trim());

  return channelCategories.flatMap((category) => {
    const kinds = [
      tr.t("ChannelsPage.catalogue.section", { category }),
      tr.t("ChannelsPage.list.category", { category }),
    ].map(foldedOf);
    const platforms = knownPlatforms
      .filter(
        (platform) =>
          categoryOf(platform.id) === category &&
          (q === "" ||
            kinds.some((kind) => kind.includes(q)) ||
            [platform.name, platform.id, platformNameOf(tr, platform.id)].some((text) =>
              foldedOf(text).includes(q),
            )),
      )
      .map((platform) => platform.id);

    return platforms.length === 0 ? [] : [{ category, platforms }];
  });
};

/** The catalogue's search input, which takes focus back after Clear search. */
export const CatalogSearchInput = Html.ref("CatalogSearchInput", "input");

/**
 * The Connect a channel catalogue (`/:ws/channels/new`; DESIGN.md, Catalogue
 * pages): its title, the search field, and one section per kind of channel
 * with a card per platform, each a link to the platform's Connect page. A
 * search that matches nothing shows a list empty state in the page's live
 * region, with Clear search.
 */
export const catalogView = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly query: string;
    readonly onQuery: (value: string) => Msg;
    /** Clear search: empties the search and gives it focus back (`CatalogSearchInput`). */
    readonly onClear: Msg;
    readonly workspaceId: string;
  },
) => {
  const tr = createTranslator(options.locale);
  const sections = catalogSectionsOf(tr, options.query);

  return uiCatalogPage(
    h,
    {
      description: tr.t("ChannelsPage.catalogue.description"),
      search: uiSearchField(h, {
        ariaLabel: tr.t("ChannelsPage.catalogue.search"),
        name: "new-channel-search",
        onUpdate: options.onQuery,
        placeholder: tr.t("ChannelsPage.catalogue.searchPlaceholder"),
        ref: CatalogSearchInput,
        size: "catalog",
        value: options.query,
      }),
      ...(sections.length === 0
        ? {
            status: uiEmptyState(h, {
              action: uiButton(h, { onPress: options.onClear, variant: "ghost" }).children(
                tr.t("ChannelsPage.catalogue.clearSearch"),
              ),
              description: tr.t("ChannelsPage.catalogue.noMatchHint"),
              headingLevel: 3,
              title: tr.t("ChannelsPage.catalogue.noMatchTitle"),
              variant: "list",
            }),
          }
        : {}),
      title: tr.t("ChannelsPage.catalogue.title"),
    },
    ...sections.map(({ category, platforms }) =>
      uiCatalogSection(
        h,
        {
          id: `catalog-section-${category}`,
          title: tr.t("ChannelsPage.catalogue.section", { category }),
        },
        ...platforms.map((platform) => {
          const name = platformNameOf(tr, platform);

          return uiCatalogCard(h, {
            ariaLabel: tr.t("ChannelsPage.catalogue.connect", { platform: name }),
            description: featureSentenceOf(tr, options.locale, platform),
            href: localizePath(`/${options.workspaceId}/channels/new/${platform}`, options.locale),
            icon: platformMark(h, platform, "size-5 shrink-0"),
            key: platform,
            name,
          });
        }),
      ),
    ),
  );
};
