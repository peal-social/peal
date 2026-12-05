import type { Target } from "../Post/Target.ts";
import type { KnownSocialAccount } from "../Rules/Known.context.ts";
import type { PlatformName } from "../Rules/PlatformName.ts";

/**
 * Platforms whose terms or duplicate-content rules disallow automated
 * evergreen reposts of identical content.
 */
export const excludedRecyclingPlatforms: ReadonlyArray<PlatformName> = ["youtube", "tiktok"];

const excludedSet = new Set<string>(excludedRecyclingPlatforms);

/** Whether a platform is excluded from automated evergreen recycling. */
export const isRecyclingExcluded = (platform: PlatformName): boolean => excludedSet.has(platform);

/**
 * Excluded platforms among a post's non-dropped targets, deduplicated and
 * sorted for deterministic rejections.
 */
export const excludedPlatformsOf = (
  targets: ReadonlyArray<Target>,
  socialAccounts: ReadonlyArray<KnownSocialAccount>,
): ReadonlyArray<PlatformName> => {
  const byId = new Map(socialAccounts.map((each) => [each.socialAccountId, each.platform]));
  const found = new Set<PlatformName>();
  for (const target of targets) {
    if (target.status._tag === "Cancelled" && target.status.dropped === true) continue;
    const platform = byId.get(target.socialAccountId);
    if (platform !== undefined && isRecyclingExcluded(platform)) found.add(platform);
  }
  return [...found].toSorted();
};
