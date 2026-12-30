import { getSortedChangelogEntries } from "./site-content.ts";

const [latestRelease] = await getSortedChangelogEntries();

/** Changelog links stay hidden until the first release has an entry. */
export const hasReleases = latestRelease !== undefined;

export const latestVersion = latestRelease?.data.version;
