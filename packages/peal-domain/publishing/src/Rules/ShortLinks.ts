import { xLinksIn } from "./XLinks.ts";

// From packages/peal-server/src/publishing/domain/short-links.ts on main:
// which links of a part's text go out shortened, on which platform. The
// server replaces them at send time with the short links model's
// addresses; the composer counts them with the same rule.

/** What a server's short addresses look like: its base (ending in `/`), then a code. */
export interface ShortAddresses {
  readonly base: string;
  readonly codeLength: number;
}

/**
 * The platforms whose posts take their links as written: Pinterest, whose
 * help page "Blocked links and websites" refuses shorteners; Instagram and
 * TikTok, whose captions make no link clickable, so a short address would
 * only be less readable and count no click.
 */
const linksAsWritten: ReadonlySet<string> = new Set(["pinterest", "instagram", "tiktok"]);

/** Whether a platform's posts take their links as written. */
export const keepsLinksAsWritten = (platform: string): boolean => linksAsWritten.has(platform);

/**
 * The hosts of each platform's own pages: a link to one is left as written
 * on that platform, which shows it natively (a post quoted, a video played).
 */
const ownHosts = new Map<string, ReadonlyArray<string>>([
  ["bluesky", ["bsky.app"]],
  ["facebook", ["facebook.com", "fb.com", "fb.me", "fb.watch"]],
  ["instagram", ["instagram.com"]],
  ["linkedin", ["linkedin.com", "lnkd.in"]],
  ["pinterest", ["pinterest.com", "pin.it"]],
  ["slack", ["slack.com"]],
  ["threads", ["threads.net", "threads.com"]],
  ["tiktok", ["tiktok.com"]],
  ["x", ["x.com", "twitter.com"]],
  ["youtube", ["youtube.com", "youtu.be"]],
]);

const isOwnLink = (address: string, platform: string): boolean => {
  const host = URL.parse(address)?.hostname.toLowerCase();
  return (
    host !== undefined &&
    (ownHosts.get(platform) ?? []).some((own) => host === own || host.endsWith(`.${own}`))
  );
};

const hasScheme = (address: string) => /^https?:\/\//iu.test(address);

/** The longest address the short links model keeps. */
const maxDestinationLength = 2048;

// What the short links model takes as a destination (its `destinationOf`,
// kept equal): an absolute http or https address, naming no user or
// password, on another host than the short links' own, of 2,048 visible
// ASCII characters at most once written as a redirect writes it.
const isShortenable = (address: string, base: string): boolean => {
  const parsed = URL.parse(address);
  const own = URL.parse(base);
  return (
    parsed !== null &&
    (parsed.protocol === "https:" || parsed.protocol === "http:") &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.host !== own?.host &&
    parsed.href.length <= maxDestinationLength &&
    /^[!-~]+$/u.test(parsed.href)
  );
};

/** Where a link stands in a text, in UTF-16 offsets. */
export interface LinkPlace {
  readonly start: number;
  readonly end: number;
}

/** A distinct address to shorten, and every place the text holds it. */
export interface LinkToShorten {
  readonly address: string;
  readonly places: ReadonlyArray<LinkPlace>;
}

/**
 * The links of `text` that go out shortened on `platform`: written with
 * `http://` or `https://`, that the short links model takes, longer than a
 * short address, not to the platform's own pages, on a platform that does
 * not keep links as written. One entry per distinct address, in the order
 * they first appear.
 */
export const linksToShorten = (
  text: string,
  platform: string,
  addresses: ShortAddresses,
): ReadonlyArray<LinkToShorten> => {
  if (keepsLinksAsWritten(platform)) return [];
  const shortLength = addresses.base.length + addresses.codeLength;
  const found = new Map<string, Array<LinkPlace>>();
  for (const { start, end } of xLinksIn(text)) {
    const address = text.slice(start, end);
    if (
      hasScheme(address) &&
      address.length > shortLength &&
      !isOwnLink(address, platform) &&
      isShortenable(address, addresses.base)
    ) {
      found.set(address, [...(found.get(address) ?? []), { start, end }]);
    }
  }
  return Array.from(found, ([address, places]) => ({ address, places }));
};

/**
 * The text with each link's places holding its short address instead,
 * replaced from the end backwards so earlier offsets stay true. A short
 * address longer than its link is left out: the text sent is never longer
 * than the text written, so no check made on it changes.
 */
export const withShortLinks = (
  text: string,
  shortened: ReadonlyArray<LinkToShorten & { readonly shortUrl: string }>,
): string =>
  shortened
    .filter(({ address, shortUrl }) => shortUrl.length <= address.length)
    .flatMap(({ places, shortUrl }) => places.map((place) => ({ ...place, shortUrl })))
    .toSorted((one, other) => other.start - one.start)
    .reduce(
      (sent, { start, end, shortUrl }) => `${sent.slice(0, start)}${shortUrl}${sent.slice(end)}`,
      text,
    );
