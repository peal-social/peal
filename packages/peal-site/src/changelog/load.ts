// The releases the site's Changelog page links its entries to: the file
// release.yml writes into packages/peal-site, which holds the release it
// deploys; without it, Git's tags; without them (a shallow clone, CI's, or
// the images' build, which has no Git), none, and the page links no entry
// to a release. The folder is given, never found from this module's own
// address: Astro's build runs its modules from dist/, while `astro build`
// itself runs in packages/peal-site, the images' build included.
import path from "node:path";

import { shippedFromFile, shippedOf } from "./file.ts";
import type { Shipped } from "./file.ts";
import { historyFromGit } from "./history.ts";

/** The file release.yml writes, in the site's folder. */
export const releaseFileName = "changelog.json";

/** What the page knows of the releases, for the site in `siteFolder`. */
export const loadShipped = (siteFolder: string): Shipped =>
  shippedFromFile(path.join(siteFolder, releaseFileName)) ??
  shippedOf(historyFromGit(siteFolder));

/** The same, for the site the build runs in. */
export const loadBuildShipped = (): Shipped => loadShipped(process.cwd());
