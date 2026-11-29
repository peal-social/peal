// The releases the site's Changelog page links its entries to: the file
// release.yml writes, which holds the release it deploys; without it, Git's
// tags; without them (a shallow clone, CI's, or a build without the
// repository's Git), none, and the page links no entry to a release.
import path from "node:path";
import { fileURLToPath } from "node:url";

import { shippedFromFile, shippedOf } from "./file.ts";
import type { Shipped } from "./file.ts";
import { historyFromGit } from "./history.ts";

/** packages/peal-site. */
export const siteFolder = fileURLToPath(new URL("../..", import.meta.url));

export const releaseFilePath = path.join(siteFolder, "changelog.json");

export const loadShipped = (): Shipped =>
  shippedFromFile(releaseFilePath) ?? shippedOf(historyFromGit(siteFolder));
