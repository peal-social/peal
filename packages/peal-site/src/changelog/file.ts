// What the site's Changelog page knows of the releases: each one's tag, day
// and commit, and the entries it shipped, by slug. release.yml writes it,
// the release it deploys in it, as packages/peal-site/changelog.json
// (ignored by Git) into the commit the images build the site from, since
// they build without the repository's Git. Its `version` says how it is
// written; without the file, the site reads Git instead (load.ts), and a
// file it cannot read stops the build.
import { existsSync, readFileSync } from "node:fs";

import { Option, Schema } from "effect";

import type { History } from "./history.ts";
import { isDate, versionOfTag } from "./versions.ts";

const ShippedReleaseSchema = Schema.Struct({
  commit: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)),
  date: Schema.String.check(Schema.makeFilter(isDate)),
  highlights: Schema.Array(Schema.NonEmptyString),
  tag: Schema.String.check(
    Schema.makeFilter((tag: string) => versionOfTag(tag) !== undefined)
  ),
});

export type ShippedRelease = typeof ShippedReleaseSchema.Type;

export const ReleaseFileSchema = Schema.Struct({
  releases: Schema.Array(ShippedReleaseSchema),
  repository: Schema.String.check(Schema.isPattern(/^[\w.-]+\/[\w.-]+$/u)),
  version: Schema.Literal(1),
});

export type ReleaseFile = typeof ReleaseFileSchema.Type;

/** The releases as the page reads them: newest first. */
export interface Shipped {
  readonly repository: string;
  readonly releases: readonly ShippedRelease[];
}

const decodeFile = Schema.decodeUnknownOption(
  Schema.fromJsonString(ReleaseFileSchema)
);

/** What the page reads of a history. */
export const shippedOf = (history: History): Shipped => ({
  releases: history.releases.map(({ commit, date, highlights, tag }) => ({
    commit,
    date,
    highlights: highlights.map(({ slug }) => slug),
    tag,
  })),
  repository: history.repository,
});

/** The file's text for a history. */
export const releaseFile = (history: History): string =>
  `${JSON.stringify({ ...shippedOf(history), version: 1 } satisfies ReleaseFile, null, 2)}\n`;

/**
 * The releases a file holds, or undefined when there is no file. A file
 * that cannot be read stops the build: release.yml wrote it, so the page
 * would otherwise lose every release without a word.
 */
export const shippedFromFile = (path: string): Shipped | undefined => {
  if (!existsSync(path)) {
    return undefined;
  }

  return Option.match(decodeFile(readFileSync(path, "utf-8")), {
    onNone: () => {
      throw new Error(
        `${path} is not a release file of version 1: write it again with scripts/changelog.ts history`
      );
    },
    onSome: ({ releases, repository }) => ({ releases, repository }),
  });
};
