// The release history, read from Git: each app tag (versions.ts) is a
// release. Its highlights are the changelog entries (entry.ts) its commit
// holds in English that no earlier release shipped, by slug, whatever the
// branch: a release after a roll-back or a hotfix never repeats one. Under
// them come the changes of the squash-merged pull requests on its
// first-parent line that no earlier release's commit holds (changes.ts),
// but those labelled `no-changelog` when the caller names them. The first
// release, with no tag before it, has every entry there is as its
// highlights and, in place of changes, the summary written by hand
// (first-release.ts). Git is read only here, through its command line, and
// never over the network: a clone without tags or a shallow one gives an
// empty history, and so does a folder outside a repository or a machine
// without Git; any other failure is thrown.
import { execFileSync } from "node:child_process";
import path from "node:path";

import { changesOf } from "./changes.ts";
import type { Change } from "./changes.ts";
import { englishEntriesFolder, entryFrontMatter, entryName } from "./entry.ts";
import { firstReleaseSummary } from "./first-release.ts";
import {
  compareVersions,
  nextVersion,
  tagOf,
  versionOfTag,
} from "./versions.ts";
import type { Version } from "./versions.ts";

/** An entry a release ships, as its notes and Peal's accounts show it. */
export interface Highlight {
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  /** The text for social networks, without the link. */
  readonly post?: string | undefined;
}

export interface Release {
  /** `v2026.11.16`. */
  readonly tag: string;
  /** The day it shipped, `YYYY-MM-DD`. */
  readonly date: string;
  /** The commit it deployed, in full. */
  readonly commit: string;
  /** Newest first. */
  readonly highlights: readonly Highlight[];
  readonly changes: readonly Change[];
  /** The first release's summary, in Markdown, in place of changes. */
  readonly summary?: string;
}

export interface History {
  /** The GitHub repository the changes link to, `owner/name`. */
  readonly repository: string;
  /** Newest first. */
  readonly releases: readonly Release[];
}

export const repository = "peal-social/peal";

export const emptyHistory: History = { releases: [], repository };

/** What a history leaves out: the pull requests labelled `no-changelog`. */
export interface Options {
  readonly excluded: ReadonlySet<number>;
}

const noOptions: Options = { excluded: new Set() };

const git = (folder: string, args: readonly string[]): string =>
  execFileSync("git", ["-C", folder, ...args], {
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

const lines = (text: string): readonly string[] =>
  text.split("\n").filter((line) => line !== "");

/** Whether `folder` is in a repository Git can read. */
const inRepository = (folder: string): boolean => {
  try {
    git(folder, ["rev-parse", "--git-dir"]);

    return true;
  } catch {
    return false;
  }
};

interface Tagged {
  readonly tag: string;
  readonly version: Version;
  readonly commit: string;
}

/** The app's tags, older first, with the commit each points at. */
const appTags = (folder: string): readonly Tagged[] =>
  lines(
    git(folder, [
      "for-each-ref",
      "refs/tags",
      "--format=%(refname:short)%00%(objectname)%00%(*objectname)",
    ])
  )
    .flatMap((line) => {
      const [tag = "", object = "", peeled = ""] = line.split("\0");
      const version = versionOfTag(tag);

      // An annotated tag points at itself; its peeled object is the commit.
      return version === undefined
        ? []
        : [{ commit: peeled === "" ? object : peeled, tag, version }];
    })
    .toSorted((left, right) => compareVersions(left.version, right.version));

/**
 * The subjects of the commits on `to`'s first-parent line that none of
 * `earlier` holds, newest first.
 */
const subjects = (
  folder: string,
  to: string,
  earlier: readonly string[]
): readonly string[] =>
  lines(
    git(folder, [
      "log",
      "--first-parent",
      "--format=%s",
      to,
      "--not",
      ...earlier,
      "--",
    ])
  );

/** The English entries' files a commit holds, from the repository's root. */
const entryFiles = (folder: string, commit: string): readonly string[] =>
  lines(
    git(folder, [
      "ls-tree",
      "--full-tree",
      "--name-only",
      commit,
      `${englishEntriesFolder}/`,
    ])
  ).filter((file) => path.posix.dirname(file) === englishEntriesFolder);

const slugOf = (file: string): string | undefined =>
  entryName(path.posix.basename(file))?.slug;

/** The highlights of a commit's entries not in `shipped`, newest first. */
const highlightsOf = (
  folder: string,
  commit: string,
  shipped: ReadonlySet<string>
): readonly Highlight[] =>
  entryFiles(folder, commit)
    .toSorted()
    .toReversed()
    .flatMap((file) => {
      const slug = slugOf(file);

      if (slug === undefined || shipped.has(slug)) {
        return [];
      }

      const front = entryFrontMatter(
        git(folder, ["show", `${commit}:${file}`])
      );

      return front === undefined
        ? []
        : [
            {
              post: front.post,
              slug,
              summary: front.summary,
              title: front.title,
            },
          ];
    });

/** Every slug the commits' trees hold. */
const slugsIn = (
  folder: string,
  commits: readonly string[]
): ReadonlySet<string> =>
  new Set(
    commits.flatMap((commit) =>
      entryFiles(folder, commit).flatMap((file) => {
        const slug = slugOf(file);

        return slug === undefined ? [] : [slug];
      })
    )
  );

/** A release, after the ones `earlier` names (by their commits). */
const releaseOf = (
  folder: string,
  tagged: Tagged,
  earlier: readonly Tagged[],
  options: Options
): Release => {
  const commits = earlier.map((found) => found.commit);

  const release = {
    commit: tagged.commit,
    date: tagged.version.date,
    highlights: highlightsOf(folder, tagged.commit, slugsIn(folder, commits)),
    tag: tagged.tag,
  };

  if (earlier.length === 0) {
    return { ...release, changes: [], summary: firstReleaseSummary };
  }

  return {
    ...release,
    changes: changesOf(subjects(folder, tagged.commit, commits)).filter(
      (change) => !options.excluded.has(change.pull)
    ),
  };
};

const historyOf = (
  folder: string,
  tags: readonly Tagged[],
  options: Options
): History => ({
  releases: tags
    .map((tagged, index) =>
      releaseOf(folder, tagged, tags.slice(0, index), options)
    )
    .toReversed(),
  repository,
});

/** The full hash of a commit the repository holds, or undefined. */
export const commitOf = (folder: string, ref: string): string | undefined => {
  try {
    return git(folder, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${ref}^{commit}`,
    ]).trim();
  } catch {
    return undefined;
  }
};

/** The releases the repository's tags name, or none outside a repository. */
export const historyFromGit = (
  folder: string,
  options: Options = noOptions
): History =>
  inRepository(folder)
    ? historyOf(folder, appTags(folder), options)
    : emptyHistory;

/** Whether `ancestor` is `commit` or comes before it. */
const isAncestor = (
  folder: string,
  ancestor: string,
  commit: string
): boolean => {
  try {
    git(folder, ["merge-base", "--is-ancestor", ancestor, commit]);

    return true;
  } catch {
    return false;
  }
};

/** Whether a release shipping on `date` would sort after every app tag. */
export const canShipOn = (folder: string, date: string): boolean => {
  const tags = appTags(folder);
  const newest = tags.at(-1);

  return (
    newest === undefined ||
    compareVersions(
      nextVersion(
        tags.map((tagged) => tagged.version),
        date
      ),
      newest.version
    ) > 0
  );
};

export type Upcoming =
  /** The commit's own tag, as when it is released again. */
  | {
      readonly kind: "tagged";
      readonly history: History;
      readonly release: Release;
    }
  /** The release it takes. */
  | {
      readonly kind: "new";
      readonly history: History;
      readonly release: Release;
    }
  /**
   * No release: the commit comes before the newest release, as a roll-back
   * to a commit never released does, so it brings nothing new.
   */
  | {
      readonly kind: "behind";
      readonly history: History;
      readonly newest: string;
    };

/**
 * What shipping `commit` on `date` is. A commit an app tag names keeps that
 * tag (its earliest), and the history stays as it is. A commit the newest
 * release holds (a roll-back) takes none. Any other takes the next version
 * of the day, after every tag there is.
 */
export const upcoming = (
  folder: string,
  commit: string,
  date: string,
  options: Options = noOptions
): Upcoming => {
  const tags = appTags(folder);
  const own = tags.find((tagged) => tagged.commit === commit);

  if (own !== undefined) {
    const history = historyOf(folder, tags, options);
    const release = history.releases.find((found) => found.tag === own.tag);

    if (release !== undefined) {
      return { history, kind: "tagged", release };
    }
  }

  const newest = tags.at(-1);

  if (newest !== undefined && isAncestor(folder, commit, newest.commit)) {
    return {
      history: historyOf(folder, tags, options),
      kind: "behind",
      newest: newest.tag,
    };
  }

  const version = nextVersion(
    tags.map((tagged) => tagged.version),
    date
  );

  // A clock behind the newest release would name one that sorts before it.
  if (newest !== undefined && compareVersions(version, newest.version) <= 0) {
    throw new Error(
      `${date} is before the newest release, ${newest.tag}: check the clock`
    );
  }

  const pending: Tagged = { commit, tag: tagOf(version), version };
  const history = historyOf(folder, [...tags, pending], options);

  return {
    history,
    kind: "new",
    release: releaseOf(folder, pending, tags, options),
  };
};

/**
 * The subjects of main's commits no release holds, newest first, whatever
 * their type: what an entry is drafted from before a release.
 */
export const mergedSinceLastRelease = (
  folder: string,
  commit: string
): readonly string[] =>
  subjects(
    folder,
    commit,
    appTags(folder).map((tagged) => tagged.commit)
  );
