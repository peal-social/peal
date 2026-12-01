import {
  keepsLinksAsWritten,
  linksToShorten,
} from "peal-domain-publishing/Rules/ShortLinks";
import type { ShortAddresses } from "peal-domain-publishing/Rules/ShortLinks";

/** A platform, by the publishing model's name. */
type Platform = string;

/** What the composer says under a post that asks for short links. */
export interface ShortenedCount {
  /** The distinct links that go out shortened on some channel. */
  readonly links: number;
  /**
   * Whether a channel is chosen whose platform keeps links as written
   * (Pinterest, Instagram, TikTok).
   */
  readonly keptAsWritten: boolean;
}

// A platform that shortens, for a post with no channel chosen yet.
const anyShortening: Platform = "mastodon";

/**
 * How many distinct links of the post's texts go out shortened, as the
 * server decides it (the publishing model's `linksToShorten`, which it sends with),
 * on the platforms chosen.
 */
export const shortenedCount = (
  texts: readonly string[],
  platforms: readonly Platform[],
  addresses: ShortAddresses
): ShortenedCount => {
  const shortening = platforms.filter(
    (platform) => !keepsLinksAsWritten(platform)
  );

  const on = platforms.length === 0 ? [anyShortening] : shortening;

  const links = new Set(
    on.flatMap((platform) =>
      texts.flatMap((text) =>
        linksToShorten(text, platform, addresses).map(({ address }) => address)
      )
    )
  );

  return {
    keptAsWritten: platforms.some(keepsLinksAsWritten),
    links: links.size,
  };
};
