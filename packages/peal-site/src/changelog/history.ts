// The release history, read from Git: each app tag (versions.ts) is a
// release. Its highlights are the changelog entries (entry.ts) added in
// English between the tag before it and its commit; under them, the
// changes of the squash-merged pull requests on main's first-parent line
// in that span (changes.ts), but those labelled `no-changelog` when the
// caller names them. The first release, with no tag before it, has every
// entry there is as its highlights and, in place of changes, the summary
// written by hand in first-release.md. Git is read only here, through its
// command line, and never over the network: a clone without tags, a
// shallow one or no repository at all gives an empty history.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { changesOf } from "./changes.ts";
import type { Change } from "./changes.ts";
import { englishEntriesFolder, entryFrontMatter, entryName } from "./entry.ts";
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

/** The first release's summary, as written in first-release.md. */
export const firstReleaseSummary = (): string =>
  readFileSync(new URL("first-release.md", import.meta.url), "utf-8").trim();

const git = (folder: string, args: readonly string[]): string =>
  execFileSync("git", ["-C", folder, ...args], {
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

const lines = (text: string): readonly string[] =>
  text.split("\n").filter((line) => line !== "");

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

/** The subjects of main's commits after `from` up to `to`, newest first. */
const subjects = (
  folder: string,
  from: string,
  to: string
): readonly string[] =>
  lines(
    git(folder, ["log", "--first-parent", "--format=%s", `${from}..${to}`])
  );

/**
 * The English entries' files `to` adds since `from`, or every one it has
 * without `from`, from the repository's root.
 */
const addedEntries = (
  folder: string,
  from: string | undefined,
  to: string
): readonly string[] =>
  from === undefined
    ? lines(
        git(folder, [
          "ls-tree",
          "--full-tree",
          "--name-only",
          to,
          `${englishEntriesFolder}/`,
        ])
      )
    : lines(
        git(folder, [
          "diff",
          "--name-only",
          "--diff-filter=A",
          from,
          to,
          "--",
          `:(top)${englishEntriesFolder}/`,
        ])
      );

/** The highlights of the entries `to` adds since `from`, newest first. */
const highlightsOf = (
  folder: string,
  from: string | undefined,
  to: string
): readonly Highlight[] =>
  addedEntries(folder, from, to)
    .filter((file) => path.posix.dirname(file) === englishEntriesFolder)
    .toSorted()
    .toReversed()
    .flatMap((file) => {
      const name = entryName(path.posix.basename(file));

      const front =
        name === undefined
          ? undefined
          : entryFrontMatter(git(folder, ["show", `${to}:${file}`]));

      return name === undefined || front === undefined
        ? []
        : [
            {
              post: front.post,
              slug: name.slug,
              summary: front.summary,
              title: front.title,
            },
          ];
    });

const releaseOf = (
  folder: string,
  tagged: Tagged,
  before: Tagged | undefined,
  options: Options
): Release => {
  const release = {
    commit: tagged.commit,
    date: tagged.version.date,
    highlights: highlightsOf(folder, before?.commit, tagged.commit),
    tag: tagged.tag,
  };

  if (before === undefined) {
    return { ...release, changes: [], summary: firstReleaseSummary() };
  }

  return {
    ...release,
    changes: changesOf(subjects(folder, before.commit, tagged.commit)).filter(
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
    .map((tagged, index) => releaseOf(folder, tagged, tags[index - 1], options))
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

/** The releases the repository's tags name, or none without Git or tags. */
export const historyFromGit = (
  folder: string,
  options: Options = noOptions
): History => {
  try {
    return historyOf(folder, appTags(folder), options);
  } catch {
    return emptyHistory;
  }
};

export interface Upcoming {
  readonly history: History;
  /** The release of the commit: its own tag's, or the one it is to take. */
  readonly release: Release;
  /** Whether a tag names it already, as when the commit is released again. */
  readonly tagged: boolean;
}

/**
 * The history once `commit` ships on `date`. A commit an app tag names
 * keeps that tag (its earliest), and the history stays as it is; any other
 * takes the next version of the day, after every tag there is, and holds
 * what came since the newest release. A commit older than that release,
 * such as a roll-back to one never released, holds nothing.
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
      return { history, release, tagged: true };
    }
  }

  const version = nextVersion(
    tags.map((tagged) => tagged.version),
    date
  );

  const newest = tags.at(-1);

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
    release: releaseOf(folder, pending, newest, options),
    tagged: false,
  };
};

/**
 * The subjects of main's commits since the newest release, newest first,
 * whatever their type: what an entry is drafted from before a release.
 */
export const mergedSinceLastRelease = (
  folder: string,
  commit: string
): readonly string[] => {
  const newest = appTags(folder).at(-1);

  return lines(
    git(folder, [
      "log",
      "--first-parent",
      "--format=%s",
      newest === undefined ? commit : `${newest.commit}..${commit}`,
    ])
  );
};
