/** `independent` covers the Bluesky accounts on servers Bluesky does not run, `platforms` the rest. */
export type TokenHealthServers = "all" | "independent" | "platforms";

/** Where people sign in to every account on a server Bluesky runs. */
export const BLUESKY_ENTRYWAY_ORIGIN = "https://bsky.social";
export const BLUESKY_HOSTED_PDS_SUFFIX = ".host.bsky.network";

/**
 * Whether a stored server address belongs to someone other than Bluesky. Anyone can run such a
 * server, so how fast it answers and what it returns are up to them.
 */
export const isIndependentBlueskyServer = (serviceUrl: string | null | undefined): boolean =>
  serviceUrl !== null &&
  serviceUrl !== undefined &&
  serviceUrl !== BLUESKY_ENTRYWAY_ORIGIN &&
  !(serviceUrl.startsWith("https://") && serviceUrl.endsWith(BLUESKY_HOSTED_PDS_SUFFIX));
