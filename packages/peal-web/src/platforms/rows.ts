import { platformRules } from "peal-domain-publishing/Rules/PostText";
import type { TextLimit } from "peal-domain-publishing/Rules/PostText";
import { isSocial } from "peal-domain-social-accounts/Platform";
import type { SocialPlatform } from "peal-domain-social-accounts/Platform";

/** One platform as PealAPI's Platforms page lists it. */
export interface PlatformRow {
  readonly platform: SocialPlatform;
  /** The workspace's channels on it, connected or not. */
  readonly channels: number;
  /** The platform's own limit on a post's text, the first one checked. */
  readonly textLimit: TextLimit | null;
  /** Images and videos a post takes, or null when media is accepted without a platform-wide count cap. */
  readonly maxMedia: number | null;
  /** The parts a post may have after its first, or null for none. */
  readonly followUps: "comment" | "thread" | null;
  /** Whether Peal reads each post's counts there. */
  readonly analytics: boolean;
  /**
   * Whether Peal can delete a post from it once it is live; null while the
   * server does not say what its platforms' adapters can do.
   */
  readonly unpublish: boolean | null;
}

/**
 * The rows of the Platforms page, in the order given (the server's
 * connect routes list the platforms it signs in to), from the rules the
 * publishing model checks a post against on each (its `platformRules`)
 * and the workspace's channels. `counted`: the platforms whose counts are
 * read.
 */
export const platformRowsOf = (
  platforms: readonly string[],
  channels: readonly { readonly platform: string }[],
  counted: ReadonlySet<string>,
): readonly PlatformRow[] =>
  platforms.flatMap((platform) => {
    if (!isSocial(platform)) {
      return [];
    }

    const rules = platformRules[platform];

    return {
      analytics: counted.has(platform),
      channels: channels.filter((channel) => channel.platform === platform).length,
      followUps: rules.followUps?.kind ?? null,
      maxMedia:
        rules.maxMedia ??
        (rules.media !== undefined && Object.keys(rules.media.formats).length > 0 ? null : 0),
      platform,
      textLimit: rules.textLimits[0] ?? null,
      unpublish: null,
    } satisfies PlatformRow;
  });

/**
 * Whether a row matches what is typed in the search: its name, its id, or
 * a capability's name, whatever the case.
 */
export const rowMatches = (
  row: PlatformRow,
  query: string,
  words: { readonly name: string; readonly capabilities: readonly string[] },
): boolean => {
  const needle = query.trim().toLocaleLowerCase();

  return (
    needle === "" ||
    [row.platform, words.name, ...words.capabilities].some((word) =>
      word.toLocaleLowerCase().includes(needle),
    )
  );
};
